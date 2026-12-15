// Colunas da loja que o app pode ler.
// Ficam de fora (protegidas no banco): endereço de aviso do celular,
// chaves antigas do Mercado Pago e o saldo. O saldo vem de saldos_lojas().
export const COLUNAS_LOJA = [
  'id', 'dono_id', 'nome', 'categoria', 'logo_url', 'chave_pix', 'ativa', 'aberta',
  'latitude', 'longitude', 'tipo_frete', 'frete_fixo_valor', 'frete_gratis_acima',
  'frete_base_valor', 'frete_base_km', 'frete_adicional_km', 'raio_maximo_km',
  'criado_em', 'mp_conectado', 'horario_auto', 'horario_abre', 'horario_fecha', 'horarios',
  'aceita_retirada', 'entrega_bloqueada',
].join(', ');

// A loja aparece para o cliente? Precisa estar ativa. Se o admin ligou
// "só lojas com Mercado Pago", precisa ter conectado. E precisa ter ao menos
// uma forma de pagamento (online, ou na entrega se não estiver bloqueada).
export function lojaVisivel(l, exigirMp) {
  if (!l || !l.ativa) return false;
  if (exigirMp && !l.mp_conectado) return false;
  return !!l.mp_conectado || !l.entrega_bloqueada;
}

// Adicionais de um item como texto: "2x Carne, Bacon" (itens antigos não têm qtd = 1)
export function textoAdicionais(adds) {
  return (adds || []).map((a) => (Number(a.qtd) > 1 ? `${a.qtd}x ${a.nome}` : a.nome)).join(', ');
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
