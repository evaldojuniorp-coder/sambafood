// Volta do login do Mercado Pago: troca o "code" pelo token do lojista e guarda em lojas_mp.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const URL_SB = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const pagina = (titulo: string, msg: string) =>
  new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${titulo}</title></head>` +
    `<body style="font-family:sans-serif;text-align:center;padding:40px"><h2>${titulo}</h2><p>${msg}</p></body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const estado = url.searchParams.get('state');
  if (!code || !estado) return pagina('Erro', 'Link inválido. Tente conectar de novo pelo app.');

  const { data: est } = await admin.from('mp_oauth_estados').select('loja_id, criado_em').eq('estado', estado).single();
  if (!est || Date.now() - new Date(est.criado_em).getTime() > 3600_000) {
    return pagina('Link expirado', 'Volte ao SambaFood e toque em Conectar Mercado Pago de novo.');
  }

  const r = await fetch('https://api.mercadopago.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: Deno.env.get('MP_CLIENT_ID'),
      client_secret: Deno.env.get('MP_CLIENT_SECRET'),
      grant_type: 'authorization_code',
      code,
      redirect_uri: `${URL_SB}/functions/v1/mp-oauth`,
    }),
  });
  const tk = await r.json();
  if (!r.ok || !tk.access_token) return pagina('Não foi possível conectar', tk.message || 'Tente de novo.');

  await admin.from('lojas_mp').upsert({
    loja_id: est.loja_id,
    access_token: tk.access_token,
    refresh_token: tk.refresh_token,
    public_key: tk.public_key ?? null,
    mp_user_id: String(tk.user_id ?? ''),
    atualizado_em: new Date().toISOString(),
  });
  await admin.from('lojas').update({ mp_conectado: true, mp_user_id: String(tk.user_id ?? '') }).eq('id', est.loja_id);
  await admin.from('mp_oauth_estados').delete().eq('estado', estado);

  return pagina('Mercado Pago conectado! ✅', 'Pode voltar ao SambaFood. As vendas online já caem direto na sua conta.');
});
