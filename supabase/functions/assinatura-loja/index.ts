// Mensalidade do lojista (assinatura recorrente no Mercado Pago, na conta do SambaFood).
//
// Ações (body):
//   { acao: 'assinar', email_mp? }  -> lojista logado. Cria a assinatura do plano atual e devolve o link (init_point).
//   { acao: 'reenquadrar' }         -> chamado pelo cron no dia 1 (header x-cron-segredo).
//                                      Vê o faturamento do mês anterior, troca o plano e o valor da assinatura.
//
// Secrets: MP_ACCESS_TOKEN_APP (access token da SUA conta Mercado Pago, a do SambaFood), CRON_SEGREDO.
// Deploy: supabase functions deploy assinatura-loja
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const TOKEN_APP = Deno.env.get('MP_ACCESS_TOKEN_APP')!;
const VOLTA = 'https://evaldojuniorp-coder.github.io/sambafood/';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-segredo',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const mpHeaders = { Authorization: `Bearer ${TOKEN_APP}`, 'Content-Type': 'application/json' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));

    // ---------- Reenquadrar (cron) ----------
    if (body.acao === 'reenquadrar') {
      if (req.headers.get('x-cron-segredo') !== Deno.env.get('CRON_SEGREDO')) return json({ erro: 'proibido' }, 403);
      const { data: planos } = await admin.from('planos').select('*');
      const { data: lojas } = await admin.from('lojas').select('id, plano_id, mp_assinatura_id').eq('ativa', true);
      const mudancas = [];
      for (const l of lojas || []) {
        const { data: fat } = await admin.rpc('faturamento_mes_anterior', { p_loja: l.id });
        const { data: novoPlano } = await admin.rpc('plano_por_faturamento', { p_valor: fat ?? 0 });
        if (!novoPlano || novoPlano === l.plano_id) continue;
        const plano = (planos || []).find((p) => p.id === novoPlano);
        if (l.mp_assinatura_id && plano) {
          await fetch(`https://api.mercadopago.com/preapproval/${l.mp_assinatura_id}`, {
            method: 'PUT', headers: mpHeaders,
            body: JSON.stringify({
              reason: `SambaFood - Plano ${plano.nome} (divulgação digital)`,
              auto_recurring: { transaction_amount: Number(plano.preco), currency_id: 'BRL' },
            }),
          });
        }
        await admin.from('lojas').update({ plano_id: novoPlano }).eq('id', l.id);
        mudancas.push({ loja: l.id, de: l.plano_id, para: novoPlano, faturamento: fat });
      }
      return json({ ok: true, mudancas });
    }

    // ---------- Assinar (lojista) ----------
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ erro: 'Não autenticado' }, 401);

    if (body.acao !== 'assinar') return json({ erro: 'Ação inválida' }, 400);

    const { data: loja } = await admin.from('lojas')
      .select('id, nome, plano_id, teste_ate, mensalidade_status, planos(nome, preco)')
      .eq('dono_id', user.id).single();
    if (!loja) return json({ erro: 'Loja não encontrada' }, 404);
    const plano = (loja as any).planos;
    if (!plano) return json({ erro: 'Plano não encontrado' }, 400);

    // Se ainda está no teste grátis, a 1ª cobrança é no fim do teste
    const hoje = new Date();
    const fimTeste = loja.teste_ate ? new Date(`${loja.teste_ate}T12:00:00-03:00`) : null;
    const inicio = fimTeste && fimTeste > hoje ? fimTeste : new Date(hoje.getTime() + 60_000);

    const r = await fetch('https://api.mercadopago.com/preapproval', {
      method: 'POST', headers: mpHeaders,
      body: JSON.stringify({
        reason: `SambaFood - Plano ${plano.nome} (divulgação digital)`,
        external_reference: loja.id,
        payer_email: (body.email_mp || user.email || '').trim(),
        back_url: VOLTA,
        status: 'pending',
        auto_recurring: {
          frequency: 1,
          frequency_type: 'months',
          start_date: inicio.toISOString(),
          transaction_amount: Number(plano.preco),
          currency_id: 'BRL',
        },
      }),
    });
    const ass = await r.json();
    if (!r.ok || !ass.init_point) return json({ erro: 'Mercado Pago recusou', detalhe: ass }, 400);

    await admin.from('lojas').update({ mp_assinatura_id: ass.id }).eq('id', loja.id);
    return json({ init_point: ass.init_point, id: ass.id });
  } catch (e) {
    return json({ erro: (e as Error).message }, 500);
  }
});
