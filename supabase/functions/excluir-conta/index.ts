// Exclui a conta de quem está logado (exigência do Google Play e da LGPD).
// body: { confirmacao: 'EXCLUIR' }
// Apaga: login, perfil (nome, telefone, endereço), token de aviso, mensagens escritas nos chats.
// Lojista: loja desativada e sem dono, Mercado Pago desconectado, mensalidade cancelada.
// Fica (sem dados pessoais): valores, produtos e datas dos pedidos antigos.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const EM_ANDAMENTO = ['aguardando_pagamento', 'pendente', 'preparo', 'saiu_entrega'];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ erro: 'Entre na sua conta de novo.' }, 401);
    const { confirmacao } = await req.json().catch(() => ({}));
    if (String(confirmacao || '').trim().toUpperCase() !== 'EXCLUIR') return json({ erro: 'Digite EXCLUIR para confirmar.' }, 400);
    const uid = user.id;

    const { data: perfil } = await admin.from('perfis').select('tipo').eq('id', uid).maybeSingle();
    if (perfil?.tipo === 'admin') return json({ erro: 'A conta de administrador não pode ser excluída pelo app.' }, 400);

    // Pedido em andamento como cliente?
    const { count: comoCliente } = await admin.from('pedidos').select('id', { count: 'exact', head: true })
      .eq('cliente_id', uid).in('status', EM_ANDAMENTO);
    if ((comoCliente || 0) > 0) return json({ erro: 'Você tem pedido em andamento. Espere a entrega ou cancele o pedido e tente de novo.' }, 400);

    // Lojista
    const { data: lojas } = await admin.from('lojas').select('id, saldo_carteira, mp_assinatura_id').eq('dono_id', uid);
    for (const l of lojas || []) {
      const { count } = await admin.from('pedidos').select('id', { count: 'exact', head: true })
        .eq('loja_id', l.id).in('status', EM_ANDAMENTO);
      if ((count || 0) > 0) return json({ erro: 'Sua loja tem pedido em andamento. Conclua ou cancele os pedidos e tente de novo.' }, 400);
      if (Math.abs(Number(l.saldo_carteira || 0)) >= 0.01) {
        return json({ erro: 'Sua loja tem saldo a acertar com o SambaFood. Fale com o suporte (sambafood.app@gmail.com) para zerar e excluir.' }, 400);
      }
    }
    for (const l of lojas || []) {
      if (l.mp_assinatura_id && Deno.env.get('MP_ACCESS_TOKEN_APP')) {
        await fetch(`https://api.mercadopago.com/preapproval/${l.mp_assinatura_id}`, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${Deno.env.get('MP_ACCESS_TOKEN_APP')}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'cancelled' }),
        }).catch(() => null);
      }
      await admin.from('lojas_mp').delete().eq('loja_id', l.id);
      await admin.from('cupons').update({ ativo: false }).eq('loja_id', l.id);
      await admin.from('lojas').update({
        ativa: false, aberta: false, dono_id: null, chave_pix: null, whatsapp: null, push_token: null,
        mp_conectado: false, mp_access_token: null, mp_user_id: null, mp_assinatura_id: null, mensalidade_status: 'cancelada',
      }).eq('id', l.id);
    }

    // Pedidos antigos ficam sem dados pessoais
    await admin.from('pedidos').update({
      endereco_entrega: 'Removido (conta excluída)', cliente_lat: null, cliente_lng: null, comentario_nota: null,
      pix_copia_cola: null, pix_qr_base64: null,
    }).eq('cliente_id', uid);
    await admin.from('mensagens_pedido').delete().eq('autor_id', uid);
    await admin.from('mensagens_reclamacao').delete().eq('autor_id', uid);
    await admin.from('push_clientes').delete().eq('usuario_id', uid);

    // Apaga o login; o perfil vai junto e os pedidos ficam sem cliente
    const { error } = await admin.auth.admin.deleteUser(uid);
    if (error) return json({ erro: 'Não deu para excluir agora. Tente de novo ou escreva para sambafood.app@gmail.com.' }, 500);
    return json({ ok: true });
  } catch (e) {
    return json({ erro: (e as Error).message }, 500);
  }
});
