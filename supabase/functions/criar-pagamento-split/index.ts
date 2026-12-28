// Cria o pagamento do pedido no Mercado Pago, na conta do lojista, com split (v19, planos Bairro/Parceiro):
// a parte do SambaFood (comissão do plano + R$ 1 do cartão - cupom do SambaFood + abatimento de dívida)
// vai para a conta do app como application_fee. O resto é do lojista.
//
// Ações (body):
//   { pedidoId }                              -> Pix: devolve o QR Code (copia e cola)
//   { pedidoId, acao: 'iniciar_cartao' }      -> devolve chave pública da loja, valor e e-mail (para o formulário no app)
//   { pedidoId, acao: 'pagar_cartao', cartao } -> cobra o cartão com o token gerado pelo formulário do Mercado Pago
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const URL_SB = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// Lojas conectadas antes da v7 não têm a chave pública salva: renova o token e pega.
async function credenciaisLoja(lojaId: string) {
  const { data: mp } = await admin.from('lojas_mp').select('access_token, refresh_token, public_key').eq('loja_id', lojaId).single();
  if (!mp?.access_token) return null;
  if (mp.public_key || !mp.refresh_token) return mp;
  const r = await fetch('https://api.mercadopago.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: Deno.env.get('MP_CLIENT_ID'),
      client_secret: Deno.env.get('MP_CLIENT_SECRET'),
      grant_type: 'refresh_token',
      refresh_token: mp.refresh_token,
    }),
  });
  const tk = await r.json();
  if (!r.ok || !tk.access_token) return mp;
  const novo = { access_token: tk.access_token, refresh_token: tk.refresh_token ?? mp.refresh_token, public_key: tk.public_key ?? null };
  await admin.from('lojas_mp').update({ ...novo, atualizado_em: new Date().toISOString() }).eq('loja_id', lojaId);
  return novo;
}

// Data no formato que o Mercado Pago aceita, no horário de Brasília (ex.: 2026-12-16T17:10:00.000-03:00)
function dataMP(d: Date) {
  const br = new Date(d.getTime() - 3 * 3600 * 1000);
  return br.toISOString().replace('Z', '-03:00');
}

// Parte do SambaFood no split. Mesma regra do processar_financeiro_pedido (banco):
// comissão + conveniência - cupom do app - (taxa do MP, só se repassar_taxa_mp = false) + abatimento de dívida.
// O MP não aceita taxa negativa: se der negativo, fica 0 e a diferença vai para a carteira da loja (no banco).
async function parteDoApp(p: any, total: number) {
  const { data: cfg } = await admin.from('config_app').select('taxa_mp_pix_percent, taxa_mp_cartao_percent, repassar_taxa_mp').eq('id', 1).single();
  const percMP = p.metodo_pagamento === 'pix_online' ? Number(cfg?.taxa_mp_pix_percent ?? 0.99) : Number(cfg?.taxa_mp_cartao_percent ?? 4.98);
  const taxaMP = cfg?.repassar_taxa_mp === false
    ? Number(((Math.max(0, total - Number(p.valor_entrega || 0)) * percMP) / 100).toFixed(2)) : 0;
  const cupomApp = p.cupom_pago_por === 'loja' ? 0 : Number(p.desconto_cupom || 0);
  const base = Math.max(0, Number(p.comissao_app || 0) + Number(p.taxa_conveniencia || 0) - cupomApp - taxaMP);
  const fee = Number((base + Number(p.abatimento_divida || 0)).toFixed(2));
  return Math.min(Math.max(0, fee), total);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ erro: 'Não autenticado' }, 401);

    const { pedidoId, acao, cartao } = await req.json();
    const { data: pedido } = await admin
      .from('pedidos')
      .select('id, cliente_id, loja_id, status, metodo_pagamento, total_cliente, comissao_app, taxa_conveniencia, desconto_cupom, cupom_pago_por, valor_entrega, abatimento_divida, pix_copia_cola, pix_qr_base64, pix_expira_em, lojas(nome)')
      .eq('id', pedidoId).single();
    if (!pedido || pedido.cliente_id !== user.id) return json({ erro: 'Pedido não encontrado' }, 404);
    if (pedido.status !== 'aguardando_pagamento') return json({ erro: 'Pedido não está aguardando pagamento' }, 400);

    const mp = await credenciaisLoja(pedido.loja_id);
    if (!mp?.access_token) return json({ erro: 'Loja sem Mercado Pago conectado' }, 400);

    const total = Number(pedido.total_cliente);
    const taxaApp = await parteDoApp(pedido, total);
    const nomeLoja = (pedido as any).lojas?.nome || 'SambaFood';
    const descricao = `Pedido ${nomeLoja} #${pedido.id.slice(0, 6).toUpperCase()}`;
    const notificacao = `${URL_SB}/functions/v1/mp-webhook?pedido=${pedido.id}`;
    const headers = (chave: string) => ({
      Authorization: `Bearer ${mp.access_token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': chave,
    });

    // ---------- PIX ----------
    // O código fica salvo no pedido: o cliente pode fechar o app e pagar depois (vale 30 min).
    if (pedido.metodo_pagamento === 'pix_online' && !acao) {
      if (pedido.pix_copia_cola && pedido.pix_expira_em && new Date(pedido.pix_expira_em) > new Date()) {
        return json({ point_of_interaction: { transaction_data: { qr_code: pedido.pix_copia_cola, qr_code_base64: pedido.pix_qr_base64 } }, expira_em: pedido.pix_expira_em });
      }
      const expira = new Date(Date.now() + 30 * 60 * 1000);
      const r = await fetch('https://api.mercadopago.com/v1/payments', {
        method: 'POST', headers: headers(`${pedido.id}-pix`),
        body: JSON.stringify({
          transaction_amount: total,
          description: descricao,
          payment_method_id: 'pix',
          payer: { email: user.email },
          application_fee: taxaApp > 0 ? taxaApp : undefined,
          external_reference: pedido.id,
          notification_url: notificacao,
          date_of_expiration: dataMP(expira),
        }),
      });
      const pg = await r.json();
      if (!r.ok) return json({ erro: 'Mercado Pago recusou', detalhe: pg }, 400);
      const td = pg?.point_of_interaction?.transaction_data || {};
      await admin.from('pedidos').update({
        mp_pagamento_id: String(pg.id),
        pix_copia_cola: td.qr_code || null,
        pix_qr_base64: td.qr_code_base64 || null,
        pix_expira_em: pg.date_of_expiration || expira.toISOString(),
      }).eq('id', pedido.id);
      return json({ ...pg, expira_em: pg.date_of_expiration || expira.toISOString() });
    }

    if (pedido.metodo_pagamento !== 'cartao_online') return json({ erro: 'Método inválido' }, 400);

    // ---------- CARTÃO: dados para o formulário no app ----------
    if (acao === 'iniciar_cartao') {
      if (!mp.public_key) return json({ erro: 'A loja precisa reconectar o Mercado Pago para aceitar cartão no app.' }, 400);
      return json({ public_key: mp.public_key, valor: total, email: user.email });
    }

    // ---------- CARTÃO: cobra com o token ----------
    if (acao === 'pagar_cartao') {
      if (!cartao?.token || !cartao?.payment_method_id) return json({ erro: 'Dados do cartão incompletos' }, 400);
      const r = await fetch('https://api.mercadopago.com/v1/payments', {
        method: 'POST', headers: headers(`${pedido.id}-cartao-${cartao.token}`),
        body: JSON.stringify({
          transaction_amount: total,
          token: cartao.token,
          description: descricao,
          installments: Number(cartao.installments || 1),
          payment_method_id: cartao.payment_method_id,
          issuer_id: cartao.issuer_id ? Number(cartao.issuer_id) : undefined,
          payer: {
            email: cartao.payer?.email || user.email,
            identification: cartao.payer?.identification,
          },
          application_fee: taxaApp > 0 ? taxaApp : undefined,
          external_reference: pedido.id,
          notification_url: notificacao,
          statement_descriptor: 'SAMBAFOOD',
        }),
      });
      const pg = await r.json();
      if (!r.ok) return json({ status: 'rejected', status_detail: pg?.message || 'erro', detalhe: pg });

      // Atualiza já (o webhook confirma de novo depois), conferindo o valor cobrado
      await admin.from('pedidos').update({ mp_pagamento_id: String(pg.id) }).eq('id', pedido.id);
      // Antifraude da indicação (v34): guarda só um resumo (hash) de 6 primeiros + 4 últimos dígitos
      if (pg?.card?.first_six_digits && pg?.card?.last_four_digits) {
        await admin.rpc('registrar_cartao_pagamento', { p_pedido: pedido.id, p_seis: String(pg.card.first_six_digits), p_quatro: String(pg.card.last_four_digits) });
      }
      if (pg.status === 'approved' && Math.abs(Number(pg.transaction_amount) - total) < 0.01) {
        await admin.from('pedidos').update({ status: 'pendente', pago_online: true }).eq('id', pedido.id).eq('status', 'aguardando_pagamento');
      }
      return json({ status: pg.status, status_detail: pg.status_detail, id: pg.id });
    }

    return json({ erro: 'Ação inválida' }, 400);
  } catch (e) {
    return json({ erro: (e as Error).message }, 500);
  }
});
