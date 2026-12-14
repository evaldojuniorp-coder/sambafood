// Webhook do Mercado Pago: confirma o pedido só depois que o pagamento é APROVADO.
// Deploy: supabase functions deploy mp-webhook --no-verify-jwt
// Em criar-pagamento-split, envie para o Mercado Pago:
//   external_reference: pedidoId
//   notification_url: `https://jpitwlosmrvkgdlveawt.supabase.co/functions/v1/mp-webhook?pedido=${pedidoId}`
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    const pedidoId = url.searchParams.get('pedido');
    const corpo = await req.json().catch(() => ({}));
    const pagamentoId = corpo?.data?.id ?? url.searchParams.get('data.id') ?? url.searchParams.get('id');
    const tipo = corpo?.type ?? url.searchParams.get('type') ?? url.searchParams.get('topic');

    if (!pedidoId || !pagamentoId || (tipo && tipo !== 'payment')) return new Response('ignorado', { status: 200 });

    // Pega o token do lojista (o pagamento com split é criado na conta dele)
    const { data: pedido } = await supabase
      .from('pedidos').select('id, status, lojas(mp_access_token)').eq('id', pedidoId).single();
    const token = (pedido as any)?.lojas?.mp_access_token;
    if (!pedido || !token) return new Response('pedido ou token não encontrado', { status: 200 });

    // Confere o pagamento direto no Mercado Pago (nunca confia só no aviso)
    const resp = await fetch(`https://api.mercadopago.com/v1/payments/${pagamentoId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const pgto = await resp.json();
    if (String(pgto.external_reference) !== String(pedidoId)) return new Response('referência diferente', { status: 200 });

    if (pgto.status === 'approved' && pedido.status === 'aguardando_pagamento') {
      await supabase.from('pedidos').update({ status: 'pendente', pago_online: true }).eq('id', pedidoId);
    } else if (['rejected', 'cancelled', 'refunded'].includes(pgto.status) && pedido.status === 'aguardando_pagamento') {
      await supabase.from('pedidos').update({ status: 'cancelado' }).eq('id', pedidoId);
    }
    return new Response('ok', { status: 200 });
  } catch (e) {
    return new Response('erro: ' + (e as Error).message, { status: 200 });
  }
});
