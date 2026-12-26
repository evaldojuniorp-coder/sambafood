// Pix de acerto da loja com o SambaFood (comissão pendente dos pedidos pagos na entrega).
// O Pix cai na conta Mercado Pago do SambaFood (MP_ACCESS_TOKEN_APP).
//   { acao: 'gerar', lojaId }     -> lojista logado: gera (ou reaproveita) o Pix do valor pendente
//   { acao: 'conferir', lojaId }  -> lojista logado: confere se o Pix já foi pago
//   POST do Mercado Pago (?loja=...) -> webhook: confirma o pagamento e dá baixa no saldo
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

// Confere um pagamento no Mercado Pago e, se aprovado, dá baixa
async function darBaixa(mpId: string) {
  const r = await fetch('https://api.mercadopago.com/v1/payments/' + mpId, { headers: { Authorization: 'Bearer ' + TOKEN_APP } });
  if (!r.ok) return false;
  const pg = await r.json();
  const ref = String(pg.external_reference || '');
  if (pg.status !== 'approved' || ref.indexOf('acerto:') !== 0) return false;
  const lojaId = ref.split(':')[1];
  const { error } = await admin.rpc('registrar_acerto_pix', { p_loja: lojaId, p_valor: Number(pg.transaction_amount), p_mp_id: String(pg.id) });
  return !error;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = new URL(req.url);
    let body: any = {};
    try { body = await req.json(); } catch (_e) { body = {}; }

    // Webhook do Mercado Pago
    if (!body.acao) {
      const mpId = String(body?.data?.id || url.searchParams.get('data.id') || url.searchParams.get('id') || '');
      if (mpId) await darBaixa(mpId);
      return json({ ok: true });
    }

    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ erro: 'Não autenticado' }, 401);

    const { data: loja } = await admin.from('lojas')
      .select('id, nome, dono_id, saldo_carteira, acerto_pix_copia_cola, acerto_pix_qr, acerto_pix_valor, acerto_pix_expira, acerto_pix_mp_id')
      .eq('id', body.lojaId).single();
    if (!loja || loja.dono_id !== user.id) return json({ erro: 'Loja não encontrada' }, 404);
    const divida = Math.max(0, -Number(loja.saldo_carteira || 0));

    if (body.acao === 'conferir') {
      if (loja.acerto_pix_mp_id) await darBaixa(loja.acerto_pix_mp_id);
      const { data: l2 } = await admin.from('lojas').select('saldo_carteira, bloqueada_acerto').eq('id', loja.id).single();
      return json({ pago: Number(l2?.saldo_carteira || 0) > -0.01, bloqueada: !!l2?.bloqueada_acerto });
    }

    if (body.acao !== 'gerar') return json({ erro: 'Ação inválida' }, 400);
    const valor = Number(divida.toFixed(2));
    if (valor < 1) return json({ erro: 'Não há valor pendente para pagar.' }, 400);

    // Reaproveita o Pix ainda válido do mesmo valor
    if (loja.acerto_pix_copia_cola && loja.acerto_pix_expira && new Date(loja.acerto_pix_expira) > new Date(Date.now() + 60000)
        && Math.abs(Number(loja.acerto_pix_valor) - valor) < 0.01) {
      return json({ copia_cola: loja.acerto_pix_copia_cola, qr_base64: loja.acerto_pix_qr, valor, expira_em: loja.acerto_pix_expira });
    }

    const expira = new Date(Date.now() + 24 * 3600 * 1000);
    const r = await fetch('https://api.mercadopago.com/v1/payments', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + TOKEN_APP, 'Content-Type': 'application/json', 'X-Idempotency-Key': 'acerto-' + loja.id + '-' + Date.now() },
      body: JSON.stringify({
        transaction_amount: valor,
        description: 'Acerto SambaFood - ' + loja.nome,
        payment_method_id: 'pix',
        payer: { email: user.email },
        external_reference: 'acerto:' + loja.id + ':' + Date.now(),
        notification_url: URL_SB + '/functions/v1/acerto-pix?loja=' + loja.id,
        date_of_expiration: dataMP(expira),
      }),
    });
    const pg = await r.json();
    if (!r.ok) return json({ erro: 'Mercado Pago recusou', detalhe: pg }, 400);
    const td = pg?.point_of_interaction?.transaction_data || {};
    await admin.from('lojas').update({
      acerto_pix_copia_cola: td.qr_code || null,
      acerto_pix_qr: td.qr_code_base64 || null,
      acerto_pix_valor: valor,
      acerto_pix_expira: pg.date_of_expiration || expira.toISOString(),
      acerto_pix_mp_id: String(pg.id),
    }).eq('id', loja.id);
    return json({ copia_cola: td.qr_code, qr_base64: td.qr_code_base64, valor, expira_em: pg.date_of_expiration || expira.toISOString() });
  } catch (e) {
    return json({ erro: String((e as Error).message || e) }, 500);
  }
});
