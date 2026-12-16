// Links públicos do SambaFood (site no GitHub Pages, pasta docs/ do repositório)
export const SITE_SAMBAFOOD = 'https://evaldojuniorp-coder.github.io/sambafood';

// Link da loja para o lojista divulgar no WhatsApp/Instagram.
// A página abre o app direto na loja: sambafood://cliente?loja=<id>
export function linkDaLoja(lojaId) {
  return `${SITE_SAMBAFOOD}/loja.html?id=${lojaId}`;
}

// Loja aberta por link antes do login: fica guardada e abre depois de entrar
export const CHAVE_LOJA_PENDENTE = 'loja_pendente';
