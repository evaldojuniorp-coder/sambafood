// Cartões salvos do cliente no Mercado Pago (v35), na conta MP da loja.
// Body: { lojaId, acao: 'listar' }              -> { cartoes: [{ id, bandeira, final, validade }] }
//       { lojaId, acao: 'remover', cartaoId }   -> { ok: true, cartoes }
// O cartão fica no Mercado Pago; o banco guarda só o id do cliente MP (mp_clientes).
// Deploy: verify_jwt = false (a função confere o login do usuário sozinha).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const MP = 'https://api.mercadopago.com';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function cartoes(token: string, customerId: string) {
  const r = await fetch(`${MP}/v1/customers/${customerId}/cards`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) return [];
  const lista = await r.json().catch(() => []);
  const agora = new Date();
  return (Array.isArray(lista) ? lista : [])
    .filter((c: any) => !c.expiration_year || new Date(Number(c.expiration_year), Number(c.expiration_month || 12), 1) > agora)
    .map((c: any) => ({
      id: String(c.id),
      bandeira: c.payment_method?.name || c.payment_method?.id || 'Cartão',
      final: c.last_four_digits,
      validade: c.expiration_month && c.expiration_year ? `${String(c.expiration_month).padStart(2, '0')}/${String(c.expiration_year).slice(-2)}` : '',
      payment_method_id: c.payment_method?.id,
      issuer_id: c.issuer?.id ?? null,
      cvv_tamanho: c.security_code?.length ?? 3,
    }));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ erro: 'Não autenticado' }, 401);

    const { lojaId, acao, cartaoId } = await req.json().catch(() => ({}));
    if (!lojaId) return json({ erro: 'Loja não informada' }, 400);

    const { data: mc } = await admin.from('mp_clientes').select('mp_customer_id').eq('cliente_id', user.id).eq('loja_id', lojaId).maybeSingle();
    if (!mc?.mp_customer_id) return json({ cartoes: [] });
    const { data: mp } = await admin.from('lojas_mp').select('access_token').eq('loja_id', lojaId).maybeSingle();
    if (!mp?.access_token) return json({ cartoes: [] });

    const lista = await cartoes(mp.access_token, mc.mp_customer_id);
    if (!acao || acao === 'listar') return json({ cartoes: lista });

    if (acao === 'remover') {
      if (!cartaoId || !lista.some((c) => c.id === String(cartaoId))) return json({ erro: 'Cartão não encontrado' }, 404);
      const r = await fetch(`${MP}/v1/customers/${mc.mp_customer_id}/cards/${encodeURIComponent(String(cartaoId))}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${mp.access_token}` },
      });
      if (!r.ok) return json({ erro: 'O Mercado Pago não removeu o cartão. Tente de novo.' }, 400);
      return json({ ok: true, cartoes: lista.filter((c) => c.id !== String(cartaoId)) });
    }
    return json({ erro: 'Ação inválida' }, 400);
  } catch (e) {
    return json({ erro: (e as Error).message }, 500);
  }
});
