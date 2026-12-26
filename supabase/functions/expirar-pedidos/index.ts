// Cancela pedidos pagos pelo app que a loja não aceitou em 8 minutos e devolve o dinheiro.
// Chamada a cada minuto pelo banco (expirar_pedidos_sem_aceite). Não recebe nada de fora:
// só mexe em pedidos que já passaram do prazo, então pode ser chamada sem login.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

async function estornar(p: Record<string, any>): Promise<boolean> {
  const { data: mp } = await admin.from('lojas_mp').select('access_token').eq('loja_id', p.loja_id).maybeSingle();
  if (!mp?.access_token) return false;
  const auth = { Authorization: 'Bearer ' + mp.access_token };
  let pagamentoId = p.mp_pagamento_id;
  if (!pagamentoId) {
    const b = await (await fetch('https://api.mercadopago.com/v1/payments/search?external_reference=' + p.id + '&status=approved', { headers: auth })).json();
    pagamentoId = b?.results?.[0]?.id ? String(b.results[0].id) : null;
  }
  if (!pagamentoId) return false;
  const r = await fetch('https://api.mercadopago.com/v1/payments/' + pagamentoId + '/refunds', {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json', 'X-Idempotency-Key': 'estorno-' + pagamentoId },
    body: '{}',
  });
  if (r.ok) return true;
  const pg = await (await fetch('https://api.mercadopago.com/v1/payments/' + pagamentoId, { headers: auth })).json();
  return pg?.status === 'refunded';
}

Deno.serve(async () => {
  try {
    const limite = new Date(Date.now() - 8 * 60 * 1000).toISOString();
    const { data: pedidos, error } = await admin.from('pedidos').select('*')
      .eq('status', 'pendente').eq('pago_online', true).lt('recebido_em', limite).limit(20);
    if (error) return json({ erro: error.message }, 500);
    let feitos = 0;
    for (const p of pedidos || []) {
      const ok = await estornar(p);
      const { error: e2 } = await admin.from('pedidos').update({
        status: 'cancelado',
        cancelado_por: 'sistema',
        motivo_cancelamento: 'A loja não aceitou o pedido a tempo',
        estorno_status: ok ? 'feito' : 'falhou',
      }).eq('id', p.id).eq('status', 'pendente');
      if (!e2) feitos++;
      if (!ok) console.error('expirar-pedidos: estorno falhou', p.id);
    }
    return json({ ok: true, cancelados: feitos });
  } catch (e) {
    return json({ erro: (e as Error).message }, 500);
  }
});
