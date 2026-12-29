// Pix da mensalidade do plano (Parceiro). O Pix cai na conta Mercado Pago do SambaFood (MP_ACCESS_TOKEN_APP),
// a mesma usada pela acerto-pix. A mensalidade vence no dia 10; a partir do dia 11 o banco soma multa de 2%
// e juros de 1% ao mês proporcional aos dias (v40: _mensalidade_resumo / registrar_mensalidade_pix).
//   { acao: 'gerar', lojaId }     -> lojista logado: gera o Pix do total de hoje (reaproveita só se for o mesmo valor e não venceu)
//   { acao: 'conferir', lojaId }  -> lojista logado: confere se o Pix já foi pago
//   POST do Mercado Pago (?loja=...) -> webhook: confirma o pagamento e dá baixa na mensalidade
// Deploy: verify_jwt DESLIGADO (o Mercado Pago chama sem login; o lojista é conferido aqui pelo token).
// Sem template strings de propósito (o código é colado pelo painel do Supabase).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const URL_SB = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const TOKEN_APP = Deno.env.get('MP_ACCESS_TOKEN_APP')!;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function dataMP(d: Date) {
  const br = new Date(d.getTime() - 3 * 3600 * 1000);
  return br.toISOString().replace('Z', '-03:00');
}

// O valor muda quando vira o dia comercial (05:00 de Brasília = 08:00 UTC): o Pix vale até a próxima virada,
// com pelo menos 1 hora de prazo.
function proximaVirada() {
  const agora = new Date();
  const v = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate(), 8, 0, 0));
  while (v.getTime() - agora.getTime() < 3600 * 1000) v.setUTCDate(v.getUTCDate() + 1);
  return v;
}

async function resumo(lojaId: string) {
  const { data, error } = await admin.rpc('_mensalidade_resumo', { p_loja: lojaId });
  if (error) throw new Error(error.message);
  return data || {};
}

// Confere um pagamento no Mercado Pago e, se aprovado, dá baixa na mensalidade
async function darBaixa(mpId: string) {
  const r = await fetch('https://api.mercadopago.com/v1/payments/' + mpId, { headers: { Authorization: 'Bearer ' + TOKEN_APP } });
  if (!r.ok) return false;
  const pg = await r.json();
  const ref = String(pg.external_reference || '');
  if (pg.status !== 'approved' || ref.indexOf('mensalidade:') !== 0) return false;
  const partes = ref.split(':'); // mensalidade:<loja>:<AAAA-MM-DD>:<ts>
  const lojaId = partes[1];
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(partes[2] || '') ? partes[2] : null;
  const { error } = await admin.rpc('registrar_mensalidade_pix', {
    p_loja: lojaId, p_valor: Number(pg.transaction_amount), p_mp_id: String(pg.id), p_dia: dia,
  });
  return !error;
}

async function cancelarNoMP(mpId: string) {
  try {
    await fetch('https://api.mercadopago.com/v1/payments/' + mpId, {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + TOKEN_APP, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled' }),
    });
  } catch (_e) { /* se não der, o Pix antigo só expira; se for pago, vira crédito no banco */ }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = new URL(req.url);
    let body: any = {};
    try { body = await req.json(); } catch (_e) { body = {}; }

    // Webhook do Mercado Pago
    if (!body.acao) {
      const tipo = String(body?.type || url.searchParams.get('type') || url.searchParams.get('topic') || 'payment');
      const mpId = String(body?.data?.id || url.searchParams.get('data.id') || url.searchParams.get('id') || '');
      if (mpId && tipo === 'payment') await darBaixa(mpId);
      return json({ ok: true });
    }

    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ erro: 'Não autenticado' }, 401);

    const { data: loja } = await admin.from('lojas').select('id, nome, dono_id').eq('id', body.lojaId).single();
    if (!loja || loja.dono_id !== user.id) return json({ erro: 'Loja não encontrada' }, 404);
    const { data: pixAtual } = await admin.from('mensalidade_pix').select('*').eq('loja_id', loja.id).maybeSingle();

    if (body.acao === 'conferir') {
      if (pixAtual && pixAtual.mp_pagamento_id) await darBaixa(pixAtual.mp_pagamento_id);
      const res = await resumo(loja.id);
      const { data: l2 } = await admin.from('lojas').select('bloqueada_acerto').eq('id', loja.id).single();
      return json({ pago: Number(res.total || 0) < 0.01, bloqueada: !!(l2 && l2.bloqueada_acerto), resumo: res });
    }

    if (body.acao !== 'gerar') return json({ erro: 'Ação inválida' }, 400);
    const res = await resumo(loja.id);
    const valor = Number(Number(res.total || 0).toFixed(2));
    if (valor < 1) return json({ erro: 'Não há mensalidade em aberto.' }, 400);

    // Reaproveita só o Pix do mesmo valor, ainda válido por mais de 1 minuto
    if (pixAtual && pixAtual.copia_cola && new Date(pixAtual.expira_em) > new Date(Date.now() + 60000)
        && Math.abs(Number(pixAtual.valor) - valor) < 0.01) {
      return json({ copia_cola: pixAtual.copia_cola, qr_base64: pixAtual.qr_base64, valor: valor, expira_em: pixAtual.expira_em, resumo: res });
    }
    // Pix antigo com outro valor (ou vencido): cancela no Mercado Pago antes de gerar o novo
    if (pixAtual && pixAtual.mp_pagamento_id) await cancelarNoMP(pixAtual.mp_pagamento_id);

    const expira = proximaVirada();
    const r = await fetch('https://api.mercadopago.com/v1/payments', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + TOKEN_APP, 'Content-Type': 'application/json', 'X-Idempotency-Key': 'mensalidade-' + loja.id + '-' + Date.now() },
      body: JSON.stringify({
        transaction_amount: valor,
        description: 'Mensalidade SambaFood - ' + loja.nome,
        payment_method_id: 'pix',
        payer: { email: user.email },
        external_reference: 'mensalidade:' + loja.id + ':' + String(res.dia) + ':' + Date.now(),
        notification_url: URL_SB + '/functions/v1/mensalidade-pix?loja=' + loja.id,
        date_of_expiration: dataMP(expira),
      }),
    });
    const pg = await r.json();
    if (!r.ok) return json({ erro: 'Mercado Pago recusou', detalhe: pg }, 400);
    const td = (pg && pg.point_of_interaction && pg.point_of_interaction.transaction_data) || {};
    const expiraEm = pg.date_of_expiration || expira.toISOString();
    await admin.from('mensalidade_pix').upsert({
      loja_id: loja.id,
      copia_cola: td.qr_code || null,
      qr_base64: td.qr_code_base64 || null,
      valor: valor,
      dia_base: res.dia,
      expira_em: expiraEm,
      mp_pagamento_id: String(pg.id),
      criado_em: new Date().toISOString(),
    });
    return json({ copia_cola: td.qr_code, qr_base64: td.qr_code_base64, valor: valor, expira_em: expiraEm, resumo: res });
  } catch (e) {
    return json({ erro: String((e as Error).message || e) }, 500);
  }
});
