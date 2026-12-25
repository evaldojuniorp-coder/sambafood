// Resolve uma ocorrência da "Ajuda no pedido".
// loja  -> acao 'aceitar' (estorno_total | estorno_parcial | reenvio), só enquanto está com a loja
// admin -> acao 'decidir' (estorno_total | estorno_parcial | reenvio | negada), em qualquer status não resolvido
//          ou depois que o cliente discordou (em_analise)
// Pago no app: estorno no Mercado Pago (sai da conta da loja). Pago na entrega: cupom de crédito.
// body: { id, acao, tipo, valor, texto }
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ erro: 'Entre na sua conta de novo.' }, 401);

    const { id, acao, tipo, valor, texto } = await req.json();
    const { data: r } = await admin.from('reclamacoes').select('*').eq('id', id).single();
    if (!r) return json({ erro: 'Ocorrência não encontrada' }, 404);
    const { data: p } = await admin.from('pedidos')
      .select('id, loja_id, status, total_cliente, pago_online, mp_pagamento_id, metodo_pagamento').eq('id', r.pedido_id).single();
    if (!p) return json({ erro: 'Pedido não encontrado' }, 404);
    const { data: loja } = await admin.from('lojas').select('dono_id').eq('id', p.loja_id).single();
    const { data: perfil } = await admin.from('perfis').select('tipo').eq('id', user.id).single();
    const ehAdmin = perfil?.tipo === 'admin';
    const ehLoja = loja?.dono_id === user.id;

    let por = '';
    if (acao === 'aceitar' && ehLoja && ['aberta', 'com_loja'].includes(r.status)) por = 'loja';
    if (acao === 'decidir' && ehAdmin && r.status !== 'resolvida') por = 'admin';
    if (!por) return json({ erro: 'Esta ocorrência não pode ser resolvida agora.' }, 400);

    const tipos = por === 'loja' ? ['estorno_total', 'estorno_parcial', 'reenvio'] : ['estorno_total', 'estorno_parcial', 'reenvio', 'negada'];
    if (!tipos.includes(tipo)) return json({ erro: 'Escolha uma solução.' }, 400);

    const total = Number(p.total_cliente || 0);
    let v = 0;
    if (tipo === 'estorno_total') v = total;
    if (tipo === 'estorno_parcial') {
      v = Math.round(Number(String(valor || '0').replace(',', '.')) * 100) / 100;
      if (!(v > 0) || v >= total) return json({ erro: 'O valor parcial precisa ser maior que zero e menor que o total do pedido.' }, 400);
    }
    if (tipo === 'negada' && String(texto || '').trim().length < 5) return json({ erro: 'Explique a decisão para o cliente.' }, 400);

    let dinheiro: string | null = null;
    if (v > 0 && p.pago_online) {
      const { data: mp } = await admin.from('lojas_mp').select('access_token').eq('loja_id', p.loja_id).single();
      if (!mp?.access_token) return json({ erro: 'A loja está sem Mercado Pago conectado; não deu para estornar.' }, 400);
      const auth = { Authorization: 'Bearer ' + mp.access_token };
      let pagamentoId = p.mp_pagamento_id;
      if (!pagamentoId) {
        const b = await (await fetch('https://api.mercadopago.com/v1/payments/search?external_reference=' + p.id + '&status=approved', { headers: auth })).json();
        pagamentoId = b?.results?.[0]?.id ? String(b.results[0].id) : null;
      }
      if (!pagamentoId) return json({ erro: 'Não achei o pagamento deste pedido no Mercado Pago.' }, 400);
      const corpo = tipo === 'estorno_total' ? '{}' : JSON.stringify({ amount: v });
      const resp = await fetch('https://api.mercadopago.com/v1/payments/' + pagamentoId + '/refunds', {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json', 'X-Idempotency-Key': 'ocorrencia-' + r.id },
        body: corpo,
      });
      if (!resp.ok) {
        const pg = await (await fetch('https://api.mercadopago.com/v1/payments/' + pagamentoId, { headers: auth })).json();
        const jaDevolvido = Number(pg?.transaction_amount_refunded || 0);
        if (!(jaDevolvido >= v || pg?.status === 'refunded')) {
          return json({ erro: 'O Mercado Pago não deixou estornar agora. Tente de novo em alguns minutos.' }, 400);
        }
      }
      dinheiro = 'estorno_mp';
    } else if (v > 0) {
      dinheiro = 'cupom';
    }

    const { data: cupom, error } = await admin.rpc('_aplicar_resolucao', {
      p_id: r.id, p_por: por, p_tipo: tipo, p_valor: v, p_texto: String(texto || '').slice(0, 500), p_dinheiro: dinheiro,
    });
    if (error) return json({ erro: error.message }, 400);
    return json({ ok: true, dinheiro, valor: v, cupom });
  } catch (e) {
    return json({ erro: (e as Error).message }, 500);
  }
});
