// Colunas da loja que o app pode ler.
// Ficam de fora (protegidas no banco): endereço de aviso do celular,
// chaves antigas do Mercado Pago e o saldo. O saldo vem de saldos_lojas().
export const COLUNAS_LOJA = [
  'id', 'dono_id', 'nome', 'categoria', 'logo_url', 'chave_pix', 'ativa', 'aberta',
  'latitude', 'longitude', 'tipo_frete', 'frete_fixo_valor', 'frete_gratis_acima',
  'frete_base_valor', 'frete_base_km', 'frete_adicional_km', 'raio_maximo_km',
  'criado_em', 'mp_conectado', 'horario_auto', 'horario_abre', 'horario_fecha', 'horarios',
  'aceita_retirada', 'whatsapp',
].join(', ');

// Link que o motoboy recebe no WhatsApp (abre o app, ou funciona no navegador)
export const LINK_ENTREGADOR = 'https://evaldojuniorp-coder.github.io/sambafood/entregador.html';
