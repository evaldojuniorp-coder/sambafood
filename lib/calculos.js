// 1. Calcula distância em KM entre dois pontos GPS (Fórmula de Haversine)
export function calcularDistanciaKm(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lon1 || !lat2 || !lon2) return 0;
  const R = 6371; // Raio da Terra em km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

// 2. Calcula o valor da entrega de acordo com a regra escolhida pelo lojista
// Área de entrega (v41): quadradinhos do mapa (~550 m) que a loja bloqueou.
export const PASSO_AREA = 200; // 1/200 de grau
export function chaveArea(lat, lng) {
  return `${Math.floor(Number(lat) * PASSO_AREA)}:${Math.floor(Number(lng) * PASSO_AREA)}`;
}
// v43: área pintada (pincel). Fica no mesmo campo areas_bloqueadas, com chaves
// "a<passo>:floor(lat*passo):floor(lng*passo)". Se existir alguma, só entrega dentro dela.
// As chaves antigas "i:j" continuam sendo os bloqueios (~550 m).
export const PASSOS_GRADE = [
  { passo: 100, rotulo: '~1,1 km' },
  { passo: 200, rotulo: '~550 m' },
  { passo: 400, rotulo: '~280 m' },
  { passo: 800, rotulo: '~140 m' },
];
export function passoPintado(lista) {
  const k = (Array.isArray(lista) ? lista : []).find((x) => typeof x === 'string' && x[0] === 'a');
  if (!k) return null;
  const n = parseInt(k.slice(1), 10);
  return n > 0 ? n : null;
}
export function chavePintada(lat, lng, passo) {
  return `a${passo}:${Math.floor(Number(lat) * passo)}:${Math.floor(Number(lng) * passo)}`;
}
// Validação por ponto: true se o ponto está dentro da área pintada (ou se não há pintura)
export function dentroDaAreaPintada(loja, lat, lng) {
  const lista = loja?.areas_bloqueadas;
  const passo = passoPintado(lista);
  if (!passo) return true;
  return lista.includes(chavePintada(lat, lng, passo));
}
export function areaBloqueada(loja, lat, lng) {
  if (!loja || lat == null || lng == null || !Array.isArray(loja.areas_bloqueadas)) return false;
  if (loja.areas_bloqueadas.includes(chaveArea(lat, lng))) return true;
  return !dentroDaAreaPintada(loja, lat, lng);
}
export function faixasOrdenadas(loja) {
  return (Array.isArray(loja?.faixas_entrega) ? loja.faixas_entrega : [])
    .filter((f) => Number(f.ate_km) > 0)
    .sort((a, b) => Number(a.ate_km) - Number(b.ate_km));
}
export function faixaDaDistancia(loja, distKm) {
  return faixasOrdenadas(loja).find((f) => distKm <= Number(f.ate_km)) || null;
}
// Até onde a loja entrega (km), para mostrar e filtrar a lista
export function raioDaLoja(loja) {
  if (loja?.tipo_frete === 'faixas') {
    const fx = faixasOrdenadas(loja);
    if (fx.length) return Number(fx[fx.length - 1].ate_km);
  }
  return Number(loja?.raio_maximo_km || 10);
}

// ponto = { lat, lng } do cliente (opcional): confere as áreas bloqueadas
export function calcularFreteLoja(loja, subtotalProdutos, distanciaKm, ponto = null) {
  if (ponto && areaBloqueada(loja, ponto.lat, ponto.lng)) {
    return { valor: 0, dentroDoRaio: false, bloqueada: true };
  }
  if (loja.tipo_frete === 'faixas' && faixasOrdenadas(loja).length) {
    const f = faixaDaDistancia(loja, distanciaKm);
    if (!f) return { valor: 0, dentroDoRaio: false };
    if (loja.frete_gratis_acima && subtotalProdutos >= Number(loja.frete_gratis_acima)) {
      return { valor: 0, dentroDoRaio: true };
    }
    return { valor: Number(Number(f.taxa || 0).toFixed(2)), dentroDoRaio: true };
  }
  if (loja.tipo_frete === 'fixo') {
    if (distanciaKm > Number(loja.raio_maximo_km || 10)) return { valor: 0, dentroDoRaio: false };
    if (loja.frete_gratis_acima && subtotalProdutos >= Number(loja.frete_gratis_acima)) {
      return { valor: 0, dentroDoRaio: true };
    }
    return { valor: Number(loja.frete_fixo_valor || 0), dentroDoRaio: true };
  }

  // Modo por distância
  const raioMax = Number(loja.raio_maximo_km || 10);
  if (distanciaKm > raioMax) {
    return { valor: 0, dentroDoRaio: false };
  }

  const baseKm = Number(loja.frete_base_km || 2);
  const baseValor = Number(loja.frete_base_valor || 4);
  const adicionalKm = Number(loja.frete_adicional_km || 1.5);

  if (distanciaKm <= baseKm) {
    return { valor: baseValor, dentroDoRaio: true };
  }

  const kmExtras = Math.ceil(distanciaKm - baseKm);
  const totalFrete = baseValor + kmExtras * adicionalKm;
  return { valor: Number(totalFrete.toFixed(2)), dentroDoRaio: true };
}

// 3. Calcula o fechamento financeiro completo do pedido
export function calcularResumoPedido({
  subtotalProdutos,
  valorEntrega,
  metodoPagamento, // 'pix_online' | 'cartao_online' | 'entrega'
  descontoCupom = 0,
  cupomDaLoja = false, // cupom criado pela loja: o desconto sai do ganho da loja
  taxaComissaoPercent = 5.0,
  taxaConvenienciaCartao = 1.0,
}) {
  const sub = Number(subtotalProdutos);
  const frete = Number(valorEntrega);
  const cupom = Math.min(Number(descontoCupom), sub); // Cupom abate no máximo o valor dos produtos

  // Taxa de conveniência de R$ 1,00 apenas no Cartão Online
  const conveniencia = metodoPagamento === 'cartao_online' ? Number(taxaConvenienciaCartao) : 0;

  // Total que o cliente paga
  const totalCliente = Number((sub + frete + conveniencia - cupom).toFixed(2));

  // Sua comissão de 5% SOMENTE sobre o valor cheio dos produtos (sem tocar no frete)
  const comissaoApp = Number(((sub * taxaComissaoPercent) / 100).toFixed(2));

  // Quanto o lojista ganha líquido (Produtos cheios - 5% + Frete - cupom da própria loja)
  const repasseLojista = Number((sub - comissaoApp + frete - (cupomDaLoja ? cupom : 0)).toFixed(2));

  return {
    subtotalProdutos: sub,
    valorEntrega: frete,
    taxaConveniencia: conveniencia,
    descontoCupom: cupom,
    totalCliente,
    comissaoApp,
    repasseLojista,
  };
}

// Loja aberta agora? Se o lojista ligou "pelo horário", vale o horário (hora de Brasília);
// senão, vale o botão Aberta/Fechada.
function paraMinutos(hhmm) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
// horarios: { "0": { abre: "18:00", fecha: "23:00", fechado: false }, ... } (0 = domingo)
function dentro(h, minutos, deOntem) {
  if (!h || h.fechado) return false;
  const abre = paraMinutos(h.abre), fecha = paraMinutos(h.fecha);
  if (abre === null || fecha === null) return false;
  if (abre < fecha) return !deOntem && minutos >= abre && minutos < fecha;
  return deOntem ? minutos < fecha : minutos >= abre; // vira a meia-noite
}
export function lojaAbertaAgora(l) {
  if (!l) return false;
  if (l.pausada_ate && new Date(l.pausada_ate).getTime() > Date.now()) return false; // pausa rápida (cozinha cheia)
  if (!l.horario_auto) return !!l.aberta;
  const d = new Date(Date.now() - 3 * 3600 * 1000); // Brasília = UTC-3
  const dia = d.getUTCDay();
  const min = d.getUTCHours() * 60 + d.getUTCMinutes();
  const hs = l.horarios || {};
  if (Object.keys(hs).length === 0) {
    const h = { abre: l.horario_abre, fecha: l.horario_fecha };
    return dentro(h, min, false) || dentro(h, min, true);
  }
  return dentro(hs[String(dia)], min, false) || dentro(hs[String((dia + 6) % 7)], min, true);
}
export function comAbertaAgora(l) {
  return l ? { ...l, aberta: lojaAbertaAgora(l) } : l;
}

// Tempo estimado mostrado ao cliente, em faixa de 10 min (ex.: "35-45 min").
// Preparo da loja + ajuste de movimento + trajeto (~3 min por km + 5 min de saída).
// Sem a localização do cliente, considera um trajeto médio de bairro (10 min).
export function tempoEstimado(loja, distKm = null, retirada = false) {
  if (!loja) return '';
  const preparo = Number(loja.tempo_preparo_min || 30) + Number(loja.tempo_extra_min || 0);
  let trajeto = retirada ? 0 : (distKm != null && !isNaN(distKm) ? Math.ceil(distKm * 3) + 5 : 10);
  if (!retirada && loja.tipo_frete === 'faixas' && distKm != null && !isNaN(distKm)) {
    const f = faixaDaDistancia(loja, distKm);
    if (f && Number(f.tempo_min) > 0) trajeto = Number(f.tempo_min);
  }
  const min = Math.max(5, Math.floor((preparo + trajeto) / 5) * 5);
  return `${min}-${min + 10} min`;
}
