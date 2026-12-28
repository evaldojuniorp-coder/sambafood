// Dados fiscais da loja (v36).
// body: { acao: 'consultar', cnpj }                       -> dados da Receita (BrasilAPI; ReceitaWS de reserva)
//       { acao: 'salvar', lojaId, tipo: 'cpf'|'cnpj', documento, nome?, confirmo? }
// Lojista: só grava se a loja ainda não tem dados (depois só o admin corrige). Admin: pode corrigir.
// CNPJ: só aceita situação ATIVA na Receita -> Verificado (razão social e situação salvas).
// CPF: nome completo; se a loja tem Mercado Pago conectado, compara com o documento do titular (GET /users/me):
//      bateu -> Verificado; não bateu -> não salva. Sem Mercado Pago (ou MP fora do ar) -> Não verificado.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const so = (s: unknown) => String(s ?? '').replace(/\D/g, '');

function cpfValido(v: string) {
  if (v.length !== 11 || /^(\d)\1{10}$/.test(v)) return false;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(v[i]) * (n + 1 - i);
    const d = (s * 10) % 11;
    return d === 10 ? 0 : d;
  };
  return dv(9) === Number(v[9]) && dv(10) === Number(v[10]);
}
function cnpjValido(v: string) {
  if (v.length !== 14 || /^(\d)\1{13}$/.test(v)) return false;
  const dv = (n: number) => {
    const w = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(v[i]) * w[i];
    return s % 11 < 2 ? 0 : 11 - (s % 11);
  };
  return dv(12) === Number(v[12]) && dv(13) === Number(v[13]);
}

async function buscar(url: string) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    return { status: r.status, corpo: await r.json().catch(() => null) };
  } finally { clearTimeout(t); }
}

// { razao_social, situacao, endereco } | { naoEncontrado: true } | null (fontes fora do ar)
async function consultarCnpj(cnpj: string) {
  try {
    const { status, corpo: d } = await buscar(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
    if (status === 200 && d?.razao_social) {
      const end = [
        [d.descricao_tipo_de_logradouro, d.logradouro].filter(Boolean).join(' '),
        d.numero, d.complemento, d.bairro, d.municipio && `${d.municipio}/${d.uf}`, d.cep,
      ].filter((x) => x && String(x).trim()).join(', ');
      return { razao_social: d.razao_social, situacao: String(d.descricao_situacao_cadastral || '').toUpperCase(), endereco: end };
    }
    if (status === 404) return { naoEncontrado: true };
  } catch (_) { /* tenta a reserva */ }
  try {
    const { status, corpo: d } = await buscar(`https://receitaws.com.br/v1/cnpj/${cnpj}`);
    if (status === 200 && d?.status === 'OK') {
      const end = [d.logradouro, d.numero, d.complemento, d.bairro, d.municipio && `${d.municipio}/${d.uf}`, d.cep]
        .filter((x) => x && String(x).trim()).join(', ');
      return { razao_social: d.nome, situacao: String(d.situacao || '').toUpperCase(), endereco: end };
    }
    if (status === 200 && d?.status === 'ERROR') return { naoEncontrado: true };
  } catch (_) { /* fora do ar */ }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ erro: 'Entre na sua conta de novo.' }, 401);
    const body = await req.json();
    const { data: perfil } = await admin.from('perfis').select('tipo').eq('id', user.id).maybeSingle();
    const ehAdmin = perfil?.tipo === 'admin';

    if (body.acao === 'consultar') {
      const cnpj = so(body.cnpj);
      if (!cnpjValido(cnpj)) return json({ erro: 'Número inválido' }, 400);
      const d = await consultarCnpj(cnpj);
      if (!d) return json({ erro: 'A consulta à Receita não respondeu agora. Tente de novo em alguns minutos.' }, 502);
      if ('naoEncontrado' in d) return json({ erro: 'CNPJ não encontrado na Receita.' }, 404);
      return json(d);
    }

    if (body.acao !== 'salvar') return json({ erro: 'Ação inválida' }, 400);
    const { data: loja } = await admin.from('lojas').select('id, dono_id, mp_conectado').eq('id', body.lojaId).maybeSingle();
    if (!loja || (loja.dono_id !== user.id && !ehAdmin)) return json({ erro: 'Loja não encontrada' }, 404);

    const doc = so(body.documento);
    const tipo = body.tipo === 'cnpj' ? 'cnpj' : 'cpf';
    if (tipo === 'cpf' ? !cpfValido(doc) : !cnpjValido(doc)) return json({ erro: 'Número inválido' }, 400);

    let nome = '', situacao: string | null = null, verificado = false, via: string | null = null, aviso = '';
    if (tipo === 'cnpj') {
      if (!body.confirmo) return json({ erro: 'Marque "Esses dados são da minha empresa".' }, 400);
      const d = await consultarCnpj(doc);
      if (!d) return json({ erro: 'A consulta à Receita não respondeu agora. Tente de novo em alguns minutos.' }, 502);
      if ('naoEncontrado' in d) return json({ erro: 'CNPJ não encontrado na Receita.' }, 404);
      if (d.situacao !== 'ATIVA') return json({ erro: `Este CNPJ está com situação ${d.situacao || 'desconhecida'} na Receita. Só aceitamos CNPJ ATIVO.` }, 400);
      nome = d.razao_social; situacao = d.situacao; verificado = true; via = 'receita';
    } else {
      nome = String(body.nome || '').trim().replace(/\s+/g, ' ');
      if (nome.split(' ').length < 2) return json({ erro: 'Informe o nome completo, igual ao documento.' }, 400);
      const { data: mp } = loja.mp_conectado
        ? await admin.from('lojas_mp').select('access_token').eq('loja_id', loja.id).maybeSingle()
        : { data: null };
      if (mp?.access_token) {
        try {
          const r = await fetch('https://api.mercadopago.com/users/me', { headers: { Authorization: `Bearer ${mp.access_token}` } });
          const me = r.ok ? await r.json() : null;
          const docMp = so(me?.identification?.number);
          if (docMp) {
            if (docMp !== doc) {
              return json({ erro: 'Este CPF não é o mesmo do titular da conta Mercado Pago conectada à loja. Confira o número (ou use o CNPJ, se a conta for da empresa).' }, 400);
            }
            verificado = true; via = 'mercado_pago';
          } else aviso = 'Não deu para conferir com o Mercado Pago agora; ficou como Não verificado.';
        } catch (_) { aviso = 'Não deu para conferir com o Mercado Pago agora; ficou como Não verificado.'; }
      }
    }

    const { data: f, error } = await admin.rpc('fiscal_gravar', {
      p_loja: loja.id, p_doc: doc, p_nome: nome, p_situacao: situacao,
      p_verificado: verificado, p_verificado_por: via, p_admin: ehAdmin,
    });
    if (error) return json({ erro: error.message }, 400);
    return json({ ok: true, verificado, nome, situacao, aviso, dados: f });
  } catch (e) {
    console.error('dados-fiscais', e);
    return json({ erro: 'Não foi possível salvar agora.' }, 500);
  }
});
