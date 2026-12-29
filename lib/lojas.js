// Colunas da loja que o app pode ler.
// Ficam de fora (protegidas no banco): endereço de aviso do celular,
// chaves antigas do Mercado Pago e o saldo. O saldo vem de saldos_lojas().
export const COLUNAS_LOJA = [
  'id', 'dono_id', 'nome', 'categoria', 'categorias', 'logo_url', 'chave_pix', 'ativa', 'aberta',
  'latitude', 'longitude', 'tipo_frete', 'frete_fixo_valor', 'frete_gratis_acima',
  'frete_base_valor', 'frete_base_km', 'frete_adicional_km', 'raio_maximo_km', 'faixas_entrega', 'areas_bloqueadas',
  'criado_em', 'mp_conectado', 'horario_auto', 'horario_abre', 'horario_fecha', 'horarios', 'pausada_ate',
  'aceita_retirada', 'aceita_entrega', 'entrega_bloqueada',
  'formas_entrega', 'bandeiras_cartao', 'vales_aceitos',
  'tempo_preparo_min', 'tempo_extra_min', 'nota_media', 'nota_qtd', 'aceite_automatico',
  'plano_id', 'plano_proximo', 'plano_trocado_em', 'mensalidade_status', 'teste_ate', 'mensalidade_paga_ate', 'mp_assinatura_id',
].join(', ');

// A loja aparece para o cliente? Precisa estar ativa. Se o admin ligou
// "só lojas com Mercado Pago", precisa ter conectado. E precisa ter ao menos
// uma forma de pagamento (online, ou na entrega se não estiver bloqueada).
// Mensalidade em dia? Teste grátis válido, ativa, ou atrasada há no máximo 5 dias.
// Loja antiga sem as colunas novas (antes do v7) continua aparecendo.
export const DIAS_TOLERANCIA = 5;
// Chave do admin (config_app.cobrar_mensalidade). Desligada = tudo de graça.
let cobrancaLigada = false;
export function definirCobranca(ligada) { cobrancaLigada = !!ligada; }
export function mensalidadeEmDia(l, ligada = cobrancaLigada) {
  if (!l) return false;
  if (!ligada) return true;
  if (!l.mensalidade_status) return true;
  const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10); // Brasília
  if (l.mensalidade_status === 'ativa') return !l.mensalidade_paga_ate || l.mensalidade_paga_ate >= hoje || dentroTolerancia(l.mensalidade_paga_ate, hoje);
  if (l.mensalidade_status === 'teste') return !l.teste_ate || l.teste_ate >= hoje;
  if (l.mensalidade_status === 'atrasada') return !!l.mensalidade_paga_ate && dentroTolerancia(l.mensalidade_paga_ate, hoje);
  return false;
}
function dentroTolerancia(pagaAte, hoje) {
  const limite = new Date(`${pagaAte}T12:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() + DIAS_TOLERANCIA);
  return limite.toISOString().slice(0, 10) >= hoje;
}

// Entrega ligada? Loja antiga sem a coluna (antes do v18) faz entrega.
export const fazEntrega = (l) => !!l && l.aceita_entrega !== false;
// Loja que só atende retirada no local (entrega desligada)
export const soRetirada = (l) => !!l && l.aceita_entrega === false && !!l.aceita_retirada;

export function lojaVisivel(l, exigirMp) {
  if (!l || !l.ativa) return false;
  if (!fazEntrega(l) && !l.aceita_retirada) return false;
  if (!mensalidadeEmDia(l)) return false;
  if (exigirMp && !l.mp_conectado) return false;
  return !!l.mp_conectado || !l.entrega_bloqueada;
}

// Adicionais de um item como texto: "2x Carne, Bacon" (itens antigos não têm qtd = 1)
// Opções de grupo (pizza) saem agrupadas: "Tamanho: Grande (8 pedaços) • Sabores (meio a meio): 1/2 Calabresa, 1/2 Mussarela"
export function textoAdicionais(adds) {
  const grupos = [];
  const soltos = [];
  (adds || []).forEach((a) => {
    if (!a.grupo) return soltos.push(Number(a.qtd) > 1 ? `${a.qtd}x ${a.nome}` : a.nome);
    let g = grupos.find((x) => x.nome === a.grupo);
    if (!g) grupos.push((g = { nome: a.grupo, itens: [] }));
    g.itens.push(a);
  });
  const partes = grupos.map((g) => {
    const n = g.itens.length;
    const sabores = /sabor/i.test(g.nome) && n > 1;
    const rot = sabores ? `${g.nome} (${n === 2 ? 'meio a meio' : `${n} sabores`})` : g.nome;
    const itens = g.itens.map((a) => `${sabores ? `1/${n} ` : ''}${a.nome}${a.pedacos ? ` (${a.pedacos} pedaços)` : ''}`);
    return `${rot}: ${itens.join(', ')}`;
  });
  if (soltos.length) partes.push(soltos.join(', '));
  return partes.join(' • ');
}

// Setor do produto padronizado ("  bebidas " e "Bebidas" ficam juntos)
export function setorProduto(prod) {
  const t = String(prod?.categoria || '').trim().replace(/\s+/g, ' ');
  if (!t || t.toLowerCase() === 'geral') return 'Outros';
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}

// Sugestões de setor para o lojista
export const SETORES_SUGERIDOS = ['Lanches', 'Pizzas', 'Porções', 'Acompanhamentos', 'Combos', 'Pratos', 'Bebidas', 'Sobremesas', 'Doces'];

// Link que o motoboy recebe no WhatsApp (abre o app, ou funciona no navegador)
export const LINK_ENTREGADOR = 'https://evaldojuniorp-coder.github.io/sambafood/entregador.html';

// Categorias da loja (tela inicial do cliente), lista fixa no estilo iFood.
// A loja escolhe até 3. Na tela inicial só aparece categoria que tem loja na região.
export const CATEGORIAS_LOJA = ['Lanches', 'Pizza', 'Brasileira', 'Marmita', 'Japonesa', 'Açaí', 'Doces e bolos', 'Sorvetes', 'Saudável', 'Padaria', 'Árabe', 'Italiana', 'Chinesa', 'Carnes', 'Pastel', 'Salgados', 'Bebidas', 'Mercado', 'Farmácia', 'Pet'];
export const MAX_CATEGORIAS = 3;
// Ícone de cada categoria (nome do MaterialCommunityIcons, de @expo/vector-icons)
const ICONES_CATEGORIA = [
  [/pizz/, 'pizza'], [/a[çc]a[íi]/, 'fruit-grapes'], [/hamb|burg|lanche|sandu|hot ?dog|cachorro/, 'hamburger'],
  [/japon|sushi|temaki/, 'fish'], [/italian|massa/, 'pasta'], [/brasil/, 'pot-steam'], [/marmit|prato|comida caseira|caseira|refei|almo[çc]o|self/, 'food-variant'],
  [/doce|bolo|confeit|brigad|sobremesa/, 'cupcake'], [/sorvet|gelad/, 'ice-cream'], [/padar|p[ãa]o|caf[ée]/, 'baguette'],
  [/bebida|adega|cerve|drink|bar\b/, 'glass-mug-variant'], [/mercad|merceari|hortifr|feira/, 'cart'],
  [/saud|fit|salada|natural/, 'leaf'], [/past[ée]l|salgad|coxinha|petisc|por[çc]/, 'food-croissant'],
  [/churras|espet|carne/, 'food-steak'], [/frango|galeto/, 'food-drumstick'], [/peixe|frutos do mar/, 'fish'],
  [/chin[eê]s|yakisoba/, 'noodles'], [/mexic|taco/, 'taco'], [/[áa]rabe|esfi/, 'food'], [/farm[áa]c/, 'pill'],
  [/pet/, 'paw'],
];
// Categorias da loja (até 3). Lojas antigas sem a lista usam o campo 'categoria'.
export function categoriasDaLoja(l) {
  const lista = Array.isArray(l?.categorias) ? l.categorias.filter(Boolean) : [];
  if (lista.length) return lista.slice(0, MAX_CATEGORIAS);
  return [categoriaLoja(l)];
}
export function categoriaLoja(l) {
  const t = String(l?.categoria || '').trim().replace(/\s+/g, ' ');
  if (!t) return 'Outros';
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}
export function iconeCategoria(cat) {
  const t = String(cat || '').toLowerCase();
  const achou = ICONES_CATEGORIA.find(([re]) => re.test(t));
  return achou ? achou[1] : 'silverware-fork-knife';
}

// Pagamento na entrega/retirada (v23): a loja marca o que aceita, o cliente escolhe.
export const FORMAS_ENTREGA = [
  { id: 'dinheiro', label: 'Dinheiro', icone: '' },
  { id: 'pix', label: 'Pix', icone: '' },
  { id: 'credito', label: 'Crédito', icone: '' },
  { id: 'debito', label: 'Débito', icone: '' },
];
export const BANDEIRAS_CARTAO = ['Visa', 'Mastercard', 'Elo', 'Hipercard', 'American Express'];
export const VALES_REFEICAO = ['Alelo', 'Pluxee', 'Ticket', 'VR'];
export function formasDaLoja(l) {
  return Array.isArray(l?.formas_entrega) ? l.formas_entrega : ['dinheiro', 'pix', 'credito', 'debito'];
}
// Texto curto do que o cliente escolheu, para loja e motoboy.
export function textoPagEntrega(p) {
  const total = Number(p.total_cliente || 0);
  switch (p.pag_entrega_forma) {
    case 'dinheiro':
      return p.troco_para ? `Dinheiro: troco para R$ ${Number(p.troco_para).toFixed(2)} (levar R$ ${(Number(p.troco_para) - total).toFixed(2)})` : 'Dinheiro: sem troco';
    case 'pix': return 'Pix';
    case 'credito': return `Cartão de crédito ${p.pag_entrega_bandeira || ''}`.trim();
    case 'debito': return `Cartão de débito ${p.pag_entrega_bandeira || ''}`.trim();
    case 'vale': return `Vale-refeição ${p.pag_entrega_bandeira || ''}`.trim();
    default: return 'Forma não informada';
  }
}
