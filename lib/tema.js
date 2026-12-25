// Tema visual compartilhado do SambaFood (cores, espaçamentos, raios, sombras e fontes).
// Só estilo: nenhuma lógica aqui.

export const cores = {
  primaria: '#EA1D2C',
  primariaEscura: '#C8101E',
  primariaClara: '#FFEDEE',
  fundo: '#F6F6F8',
  superficie: '#FFFFFF',
  superficieAlt: '#F4F4F6',
  borda: '#ECECEF',
  bordaForte: '#D9D9DE',
  texto: '#1A1A1A',
  textoMedio: '#4A4A52',
  textoSuave: '#7A7A85',
  textoFraco: '#A3A3AD',
  sucesso: '#1E9E5A',
  sucessoEscuro: '#2E7D32',
  sucessoClaro: '#E7F6EE',
  alerta: '#E65100',
  alertaClaro: '#FFF3E0',
  erro: '#C62828',
  info: '#1E88E5',
  infoClaro: '#E8F1FC',
  escuro: '#2B2B30',
  branco: '#FFFFFF',
  overlay: 'rgba(17,17,20,0.45)',
};

export const espaco = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 };

export const raio = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 };

export const fonte = {
  tamanho: { xs: 11, sm: 12, md: 14, base: 15, lg: 17, xl: 20, xxl: 24, titulo: 28 },
  peso: { normal: '400', medio: '500', semi: '600', negrito: '700', extra: '800' },
};

// Sombras suaves: shadow* no iOS/web (o react-native-web converte em box-shadow) e elevation no Android.
function sombra(y, blur, opacidade, elevacao) {
  return {
    shadowColor: '#111114',
    shadowOpacity: opacidade,
    shadowRadius: blur / 2,
    shadowOffset: { width: 0, height: y },
    elevation: elevacao,
  };
}

export const sombras = {
  suave: sombra(2, 12, 0.06, 2),
  media: sombra(4, 18, 0.1, 4),
  forte: sombra(8, 28, 0.14, 8),
  topo: sombra(-4, 18, 0.1, 12),
};

export default { cores, espaco, raio, fonte, sombras };
