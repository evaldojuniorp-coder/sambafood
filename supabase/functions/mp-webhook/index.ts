// Webhook do Mercado Pago: confirma o pedido só depois que o pagamento é APROVADO
// e o valor pago é igual ao total calculado pelo banco.
// Pagamento que chega depois do pedido cancelado (ex.: Pix pago fora do prazo) é devolvido sozinho.
// Deploy: supabase functions deploy mp-webhook --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

async function estornar(token: string, pagamentoId: string) {
  const r = await fetch(`https://api.mercadopago.com/v1/payments/${pagamentoId}/refunds`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Idempotency-Key': `estorno-${pagamentoId}` },
    body: '{}',
  });
  return r.ok;
}

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    const pedidoId = url.searchParams.get('pedido');
    const corpo = await req.json().catch(() => ({}));
    const pagamentoId = corpo?.data?.id ?? url.searchParams.get('data.id') ?? url.searchParams.get('id');
    const tipo = corpo?.type ?? url.searchParams.get('type') ?? url.searchParams.get('topic');

    if (!pedidoId || !pagamentoId || (tipo && tipo !== 'payment')) return new Response('ignorado', { status: 200 });

    // Pega o token do lojista (o pagamento é criado na conta dele)
    const { data: pedido } = await supabase
      .from('pedidos').select('id, status, loja_id, total_cliente, estorno_status').eq('id', pedidoId).single();
    const { data: mp } = pedido
      ? await supabase.from('lojas_mp').select('access_token').eq('loja_id', pedido.loja_id).single()
      : { data: null };
    const token = mp?.access_token;
    if (!pedido || !token) return new Response('pedido ou token não encontrado', { status: 200 });

    // Confere o pagamento direto no Mercado Pago (nunca confia só no aviso)
    const resp = await fetch(`https://api.mercadopago.com/v1/payments/${pagamentoId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const pgto = await resp.json();
    if (String(pgto.external_reference) !== String(pedidoId)) return new Response('referência diferente', { status: 200 });

    // Antifraude da indicação (v34): resumo do cartão (hash de 6 primeiros + 4 últimos dígitos), nunca o número
    if (pgto.status === 'approved' && pgto?.card?.first_six_digits && pgto?.card?.last_four_digits) {
      await supabase.rpc('registrar_cartao_pagamento', { p_pedido: pedidoId, p_seis: String(pgto.card.first_six_digits), p_quatro: String(pgto.card.last_four_digits) });
    }

    const valorCerto = Math.abs(Number(pgto.transaction_amount) - Number(pedido.total_cliente)) < 0.01;

    if (pgto.status === 'approved' && pedido.status === 'aguardando_pagamento') {
      if (valorCerto) {
        await supabase.from('pedidos').update({ status: 'pendente', pago_online: true, mp_pagamento_id: String(pgto.id) }).eq('id', pedidoId);
      } else {
        const ok = await estornar(token, String(pgto.id));
        await supabase.from('pedidos').update({
          status: 'cancelado', cancelado_por: 'sistema', motivo_cancelamento: 'Valor pago diferente do pedido',
          mp_pagamento_id: String(pgto.id), estorno_status: ok ? 'feito' : 'falhou',
        }).eq('id', pedidoId);
      }
    } else if (pgto.status === 'approved' && pedido.status === 'cancelado' && pedido.estorno_status !== 'feito') {
      // Pagou depois de cancelado: devolve
      const ok = await estornar(token, String(pgto.id));
      await supabase.from('pedidos').update({ mp_pagamento_id: String(pgto.id), estorno_status: ok ? 'feito' : 'falhou' }).eq('id', pedidoId);
    } else if (['rejected', 'cancelled'].includes(pgto.status) && pedido.status === 'aguardando_pagamento') {
      await supabase.from('pedidos').update({ status: 'cancelado', cancelado_por: 'sistema', motivo_cancelamento: 'Pagamento não aprovado' }).eq('id', pedidoId);
    }
    return new Response('ok', { status: 200 });
  } catch (e) {
    return new Response('erro: ' + (e as Error).message, { status: 200 });
  }
});
