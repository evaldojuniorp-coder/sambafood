// Grupos de opções por produto (Tamanho, Sabores, Massa, Borda...). Mesma conta do criar_pedido no banco.
// grupo: { id, nome, min, max, tipo_preco: 'soma'|'maior'|'media', eh_tamanho, segue_tamanho, ordem, opcoes: [...] }
// opção: { id, nome, preco, ativo, ordem, pedacos, max_sabores, precos_por_tamanho: { [idTamanho]: preço } }

const porOrdem = (a, b) => (a.ordem || 0) - (b.ordem || 0) || String(a.criado_em || '').localeCompare(String(b.criado_em || ''));

// Monta { produto_id: [grupos com opções ativas, em ordem] } a partir do select produto_grupos(*, grupo_opcoes(*))
export function mapaGrupos(linhas, soAtivas = true) {
  const mapa = {};
  (linhas || []).forEach((g) => {
    const opcoes = (g.grupo_opcoes || []).filter((o) => !soAtivas || o.ativo).sort(porOrdem);
    const { grupo_opcoes, ...resto } = g;
    if (soAtivas && opcoes.length === 0) return; // grupo sem opção ativa não aparece (o banco também ignora)
    (mapa[g.produto_id] = mapa[g.produto_id] || []).push({ ...resto, opcoes });
  });
  Object.values(mapa).forEach((l) => l.sort(porOrdem));
  return mapa;
}

export function precoOpcao(o, idTamanho) {
  const p = idTamanho && o.precos_por_tamanho ? o.precos_por_tamanho[idTamanho] : undefined;
  return Number(p !== undefined && p !== null && p !== '' ? p : o.preco) || 0;
}

// Tamanho escolhido (opção do grupo eh_tamanho)
export function tamanhoEscolhido(grupos, sel) {
  const gt = (grupos || []).find((g) => g.eh_tamanho);
  if (!gt) return null;
  const id = (sel[gt.id] || [])[0];
  return gt.opcoes.find((o) => o.id === id) || null;
}

export function maxDoGrupo(g, tam) {
  if (g.segue_tamanho && tam) return Math.min(g.max, Number(tam.max_sabores) || 1);
  return g.max;
}

function somaGrupo(g, escolhidas, idTam) {
  const ps = escolhidas.map((o) => precoOpcao(o, idTam));
  if (ps.length === 0) return 0;
  if (g.tipo_preco === 'maior') return Math.max(...ps);
  if (g.tipo_preco === 'media') return Math.round((ps.reduce((a, b) => a + b, 0) / ps.length) * 100) / 100;
  return ps.reduce((a, b) => a + b, 0);
}

// sel: { grupo_id: [opcao_id, ...] } -> { preco (só das opções), lista (para pedido_itens.adicionais), erro }
export function calcularOpcoes(grupos, sel) {
  const tam = tamanhoEscolhido(grupos, sel);
  let preco = 0;
  let erro = null;
  const lista = [];
  (grupos || []).forEach((g) => {
    const escolhidas = g.opcoes.filter((o) => (sel[g.id] || []).includes(o.id));
    const max = maxDoGrupo(g, tam);
    if (!erro && (escolhidas.length < g.min || escolhidas.length > max)) {
      erro = g.min === max ? `Escolha ${g.min} em "${g.nome}"` : `Escolha de ${g.min} a ${max} em "${g.nome}"`;
    }
    preco += somaGrupo(g, escolhidas, tam?.id);
    escolhidas.forEach((o) => lista.push({ id: o.id, nome: o.nome, preco: precoOpcao(o, tam?.id), qtd: 1, grupo: g.nome, grupo_id: g.id, pedacos: o.pedacos || null }));
  });
  return { preco, lista, erro };
}

// Menor preço possível ("a partir de"): para cada tamanho, as opções mais baratas dos grupos obrigatórios
export function precoAPartirDe(prod, grupos) {
  const base = Number(prod.preco) || 0;
  if (!grupos || grupos.length === 0) return base;
  const gt = grupos.find((g) => g.eh_tamanho);
  const tamanhos = gt && gt.opcoes.length ? gt.opcoes : [null];
  let menor = Infinity;
  tamanhos.forEach((t) => {
    let v = base;
    grupos.forEach((g) => {
      if (g === gt) { v += t ? precoOpcao(t) : 0; return; }
      if (g.min < 1 || g.opcoes.length === 0) return;
      const ps = g.opcoes.map((o) => precoOpcao(o, t?.id)).sort((a, b) => a - b);
      v += g.tipo_preco === 'soma' ? ps.slice(0, g.min).reduce((a, b) => a + b, 0) : ps[0];
    });
    menor = Math.min(menor, v);
  });
  return menor === Infinity ? base : menor;
}

export function temOpcoes(grupos) {
  return (grupos || []).some((g) => g.opcoes.length > 0);
}

// Fração da pizza: 2 sabores -> "1/2"
export function fracao(n) {
  return n > 1 ? `1/${n}` : '';
}

// Grupos que o "Modelo pizza" cria (ponto de partida: tudo pode ser editado depois)
export const MODELO_PIZZA = {
  tamanhos: [
    { nome: 'Pequena', pedacos: 4, max_sabores: 1, preco: 0 },
    { nome: 'Média', pedacos: 6, max_sabores: 2, preco: 0 },
    { nome: 'Grande', pedacos: 8, max_sabores: 2, preco: 0 },
  ],
  massas: [{ nome: 'Tradicional', preco: 0 }, { nome: 'Fina', preco: 0 }],
  bordas: [{ nome: 'Sem borda', preco: 0 }, { nome: 'Catupiry', preco: 8 }, { nome: 'Cheddar', preco: 8 }],
  sabores: [
    { nome: 'Mussarela', precos: [35, 45, 55] },
    { nome: 'Calabresa', precos: [35, 45, 55] },
    { nome: 'Portuguesa', precos: [40, 50, 60] },
  ],
};
