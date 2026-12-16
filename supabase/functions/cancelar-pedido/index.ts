// Cancela um pedido e, se foi pago pelo app, devolve o dinheiro ao cliente (estorno no Mercado Pago).
// Quem pode:
//   cliente  -> enquanto a loja não aceitou (aguardando_pagamento ou pendente)
//   loja     -> recusar (pendente) ou cancelar em preparo, com motivo
//   admin    -> qualquer pedido ainda não entregue
// body: { pedidoId, motivo }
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

    const { pedidoId, motivo } = await req.json();
    const { data: p } = await admin
      .from('pedidos')
      .select('id, cliente_id, loja_id, status, pago_online, mp_pagamento_id, lojas(dono_id)')
      .eq('id', pedidoId).single();
    if (!p) return json({ erro: 'Pedido não encontrado' }, 404);

    const { data: perfil } = await admin.from('perfis').select('tipo').eq('id', user.id).single();
    const ehAdmin = perfil?.tipo === 'admin';
    const ehLoja = (p as any).lojas?.dono_id === user.id;
    const ehCliente = p.cliente_id === user.id;

    let quem = '';
    if (ehAdmin && !['entregue', 'cancelado'].includes(p.status)) quem = 'admin';
    else if (ehLoja && ['pendente', 'preparo'].includes(p.status)) quem = 'loja';
    else if (ehCliente && ['aguardando_pagamento', 'pendente'].includes(p.status)) quem = 'cliente';
    if (!quem) {
      if (ehCliente && ['preparo', 'saiu_entrega'].includes(p.status)) {
        return json({ erro: 'A loja já está preparando seu pedido. Fale com a loja pelo chat do pedido.' }, 400);
      }
      if (p.status === 'cancelado') return json({ erro: 'Este pedido já foi cancelado.' }, 400);
      return json({ erro: 'Este pedido não pode mais ser cancelado.' }, 400);
    }

    const textoMotivo = String(motivo || '').trim().slice(0, 200) ||
      (quem === 'cliente' ? 'Cancelado pelo cliente' : quem === 'loja' ? 'Recusado pela loja' : 'Cancelado pelo SambaFood');

    // Pago pelo app: devolve primeiro. Se o estorno falhar, o pedido NÃO é cancelado.
    let estorno: string | null = null;
    if (p.pago_online) {
      const { data: mp } = await admin.from('lojas_mp').select('access_token').eq('loja_id', p.loja_id).single();
      if (!mp?.access_token) return json({ erro: 'Não deu para devolver o pagamento: a loja está sem Mercado Pago conectado. Fale com o suporte.' }, 400);
      const auth = { Authorization: `Bearer ${mp.access_token}` };

      let pagamentoId = p.mp_pagamento_id;
      if (!pagamentoId) {
        const busca = await fetch(`https://api.mercadopago.com/v1/payments/search?external_reference=${p.id}&status=approved`, { headers: auth });
        const b = await busca.json();
        pagamentoId = b?.results?.[0]?.id ? String(b.results[0].id) : null;
      }
      if (!pagamentoId) return json({ erro: 'Não achei o pagamento deste pedido no Mercado Pago. Fale com o suporte.' }, 400);

      const r = await fetch(`https://api.mercadopago.com/v1/payments/${pagamentoId}/refunds`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json', 'X-Idempotency-Key': `estorno-${pagamentoId}` },
        body: '{}',
      });
      if (!r.ok) {
        // Já estornado antes? Então segue.
        const pg = await (await fetch(`https://api.mercadopago.com/v1/payments/${pagamentoId}`, { headers: auth })).json();
        if (pg?.status !== 'refunded') {
          return json({ erro: 'O Mercado Pago não deixou devolver o pagamento agora. Tente de novo em alguns minutos ou fale com o suporte.' }, 400);
        }
      }
      estorno = 'feito';
    }

    const { error } = await admin.from('pedidos').update({
      status: 'cancelado',
      cancelado_por: quem,
      motivo_cancelamento: textoMotivo,
      estorno_status: estorno,
    }).eq('id', p.id).neq('status', 'cancelado');
    if (error) return json({ erro: error.message }, 400);

    return json({ ok: true, estorno: estorno === 'feito' });
  } catch (e) {
    return json({ erro: (e as Error).message }, 500);
  }
});
