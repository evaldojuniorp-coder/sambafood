// Avisos do Mercado Pago sobre as mensalidades dos lojistas.
// Configure no painel do Mercado Pago (Suas integrações > sua aplicação > Webhooks):
//   URL: https://jpitwlosmrvkgdlveawt.supabase.co/functions/v1/mp-assinatura-webhook
//   Eventos: "Planos e assinaturas" (assinaturas e pagamentos recorrentes)
// Deploy: supabase functions deploy mp-assinatura-webhook --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const TOKEN_APP = Deno.env.get('MP_ACCESS_TOKEN_APP')!;
const mp = (caminho: string) =>
  fetch(`https://api.mercadopago.com${caminho}`, { headers: { Authorization: `Bearer ${TOKEN_APP}` } }).then((r) => r.json());

function maisUmMes(): string {
  const d = new Date(Date.now() - 3 * 3600 * 1000); // Brasília
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    const corpo = await req.json().catch(() => ({}));
    const id = corpo?.data?.id ?? url.searchParams.get('data.id') ?? url.searchParams.get('id');
    const tipo = String(corpo?.type ?? url.searchParams.get('type') ?? url.searchParams.get('topic') ?? '');
    if (!id) return new Response('ignorado', { status: 200 });

    // Assinatura criada / autorizada / pausada / cancelada
    if (tipo.includes('preapproval') && !tipo.includes('authorized_payment')) {
      const a = await mp(`/preapproval/${id}`);
      const lojaId = a?.external_reference;
      if (!lojaId) return new Response('sem loja', { status: 200 });
      const dados: Record<string, unknown> = { mp_assinatura_id: a.id };
      if (a.status === 'authorized') {
        const { data: l } = await admin.from('lojas').select('mensalidade_status').eq('id', lojaId).single();
        // Continua em "teste" até a 1ª cobrança; depois de paga vira "ativa"
        if (l?.mensalidade_status === 'cancelada' || l?.mensalidade_status === 'atrasada') dados.mensalidade_status = 'ativa';
      } else if (a.status === 'paused' || a.status === 'cancelled') {
        dados.mensalidade_status = 'cancelada';
      }
      await admin.from('lojas').update(dados).eq('id', lojaId);
      return new Response('ok', { status: 200 });
    }

    // Cobrança mensal
    if (tipo.includes('authorized_payment')) {
      const p = await mp(`/authorized_payments/${id}`);
      const a = p?.preapproval_id ? await mp(`/preapproval/${p.preapproval_id}`) : null;
      const lojaId = a?.external_reference;
      if (!lojaId) return new Response('sem loja', { status: 200 });
      const pago = p?.payment?.status === 'approved' || p?.status === 'processed';
      const recusado = p?.payment?.status === 'rejected' || p?.status === 'recycling';
      if (pago) {
        await admin.from('lojas').update({ mensalidade_status: 'ativa', mensalidade_paga_ate: maisUmMes() }).eq('id', lojaId);
      } else if (recusado) {
        await admin.from('lojas').update({ mensalidade_status: 'atrasada' }).eq('id', lojaId);
      }
      return new Response('ok', { status: 200 });
    }

    return new Response('ignorado', { status: 200 });
  } catch (e) {
    return new Response('erro: ' + (e as Error).message, { status: 200 });
  }
});
