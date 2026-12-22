// Envia notificações para a versão web (PWA) do SambaFood.
// Chamado só pelo banco (função enviar_push_web), com o segredo "gancho" no cabeçalho.
// As chaves VAPID e o segredo ficam no Supabase Vault (lidos pela RPC web_push_config).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { enviarUm } from './webpush.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
let cfg: { publica: string; privada: string; gancho: string; contato: string } | null = null;

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  if (!cfg) {
    const { data, error } = await admin.rpc('web_push_config');
    if (error || !data) return new Response('sem configuração', { status: 500 });
    cfg = data;
  }
  if (!cfg || req.headers.get('x-gancho') !== cfg.gancho) return new Response('proibido', { status: 403 });

  const { usuario, papel, titulo, corpo, url, tag } = await req.json();
  if (!usuario) return new Response('faltou usuario', { status: 400 });
  let q = admin.from('push_web').select('id, endpoint, p256dh, auth').eq('usuario_id', usuario);
  if (papel) q = q.eq('papel', papel);
  const { data: subs } = await q;

  let enviados = 0;
  const falhas: string[] = [];
  for (const s of subs || []) {
    try {
      const st = await enviarUm(s, { titulo, corpo, url, tag }, { publica: cfg.publica, privada: cfg.privada, contato: cfg.contato });
      if (st === 404 || st === 410) await admin.from('push_web').delete().eq('id', s.id); // inscrição expirou
      else if (st < 300) enviados++;
      else { falhas.push(`${st} ${new URL(s.endpoint).host}`); console.log('push web', st, new URL(s.endpoint).host); }
    } catch (e) {
      falhas.push(String(e)); console.log('push web erro', String(e));
    }
  }
  return Response.json({ enviados, falhas });
});
