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
export function calcularFreteLoja(loja, subtotalProdutos, distanciaKm) {
  if (loja.tipo_frete === 'fixo') {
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
export function lojaAbertaAgora(l) {
  if (!l) return false;
  const abre = paraMinutos(l.horario_abre);
  const fecha = paraMinutos(l.horario_fecha);
  if (!l.horario_auto || abre === null || fecha === null) return !!l.aberta;
  const d = new Date();
  const agora = (d.getUTCHours() * 60 + d.getUTCMinutes() - 180 + 1440) % 1440; // Brasília = UTC-3
  return abre <= fecha ? agora >= abre && agora < fecha : agora >= abre || agora < fecha;
}
export function comAbertaAgora(l) {
  return l ? { ...l, aberta: lojaAbertaAgora(l) } : l;
}
