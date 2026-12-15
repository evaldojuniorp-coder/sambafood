// Cria o pagamento no Mercado Pago com split (comissão do SambaFood vai pra conta do app).
// Pix: devolve o QR Code (copia e cola). Cartão: devolve o link do Checkout (init_point).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const URL_SB = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    // Quem está pedindo (usuário logado no app)
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ erro: 'Não autenticado' }, 401);

    const { pedidoId } = await req.json();
    const { data: pedido } = await admin
      .from('pedidos')
      .select('id, cliente_id, loja_id, status, metodo_pagamento, total_cliente, comissao_app, taxa_conveniencia, desconto_cupom, cupom_pago_por, valor_entrega, lojas(nome)')
      .eq('id', pedidoId).single();
    if (!pedido || pedido.cliente_id !== user.id) return json({ erro: 'Pedido não encontrado' }, 404);
    if (pedido.status !== 'aguardando_pagamento') return json({ erro: 'Pedido não está aguardando pagamento' }, 400);

    const { data: mp } = await admin.from('lojas_mp').select('access_token').eq('loja_id', pedido.loja_id).single();
    if (!mp?.access_token) return json({ erro: 'Loja sem Mercado Pago conectado' }, 400);

    const total = Number(pedido.total_cliente);
    // Regra do SambaFood:
    // - Comissão (config_app: taxa_pix_entrega / taxa_cartao_online) só sobre os produtos.
    // - No cartão o cliente paga R$ 1 de conveniência, que é do app.
    // - Cupom do SambaFood sai da parte do app; cupom criado pela loja sai da parte da loja.
    // - Entrega é da loja. O MP cobra a taxa dele do lojista sobre o total:
    //   a parte da taxa sobre a ENTREGA fica com o lojista; a parte sobre o resto
    //   o app devolve (descontando da nossa taxa).
    //   Se config_app.repassar_taxa_mp = true (padrão desde a v6), a taxa do MP fica toda com o lojista.
    const { data: cfg } = await admin.from('config_app').select('taxa_mp_pix_percent, taxa_mp_cartao_percent, repassar_taxa_mp').eq('id', 1).single();
    const percMP = pedido.metodo_pagamento === 'pix_online'
      ? Number(cfg?.taxa_mp_pix_percent ?? 0.99)
      : Number(cfg?.taxa_mp_cartao_percent ?? 4.98);
    const baseSemEntrega = Math.max(0, total - Number(pedido.valor_entrega || 0));
    const taxaMP = cfg?.repassar_taxa_mp === false ? Number(((baseSemEntrega * percMP) / 100).toFixed(2)) : 0;
    const cupomApp = pedido.cupom_pago_por === 'loja' ? 0 : Number(pedido.desconto_cupom || 0);
    // Se o resultado for negativo, fica 0 (o MP não aceita taxa negativa); a diferença vai pra carteira.
    const taxaApp = Math.max(0, Number((Number(pedido.comissao_app) + Number(pedido.taxa_conveniencia || 0) - cupomApp - taxaMP).toFixed(2)));
    const notificacao = `${URL_SB}/functions/v1/mp-webhook?pedido=${pedido.id}`;
    const nomeLoja = (pedido as any).lojas?.nome || 'SambaFood';
    const headers = {
      Authorization: `Bearer ${mp.access_token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': `${pedido.id}-${pedido.metodo_pagamento}`,
    };

    if (pedido.metodo_pagamento === 'pix_online') {
      const r = await fetch('https://api.mercadopago.com/v1/payments', {
        method: 'POST', headers,
        body: JSON.stringify({
          transaction_amount: total,
          description: `Pedido ${nomeLoja} #${pedido.id.slice(0, 6).toUpperCase()}`,
          payment_method_id: 'pix',
          payer: { email: user.email },
          application_fee: taxaApp,
          external_reference: pedido.id,
          notification_url: notificacao,
        }),
      });
      const pg = await r.json();
      if (!r.ok) return json({ erro: 'Mercado Pago recusou', detalhe: pg }, 400);
      return json(pg);
    }

    if (pedido.metodo_pagamento === 'cartao_online') {
      const r = await fetch('https://api.mercadopago.com/checkout/preferences', {
        method: 'POST', headers,
        body: JSON.stringify({
          items: [{ title: `Pedido ${nomeLoja}`, quantity: 1, unit_price: total, currency_id: 'BRL' }],
          payer: { email: user.email },
          marketplace_fee: taxaApp,
          external_reference: pedido.id,
          notification_url: notificacao,
          payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'bank_transfer' }] },
          back_urls: { success: 'sambafood://cliente', failure: 'sambafood://cliente', pending: 'sambafood://cliente' },
        }),
      });
      const pref = await r.json();
      if (!r.ok) return json({ erro: 'Mercado Pago recusou', detalhe: pref }, 400);
      return json({ init_point: pref.init_point, id: pref.id });
    }

    return json({ erro: 'Método inválido' }, 400);
  } catch (e) {
    return json({ erro: (e as Error).message }, 500);
  }
});
