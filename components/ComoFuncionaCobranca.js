import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

// Explica ao lojista, com os números da config_app, como o SambaFood cobra.
// Aparece no cadastro da loja (aberto) e na aba Loja (fechado, toque para abrir).
const fmt = (v) => Number(v).toFixed(2).replace('.', ',');
const pct = (v) => String(Number(v)).replace('.', ',');

export default function ComoFuncionaCobranca({ config, abertoInicial = false }) {
  const [aberto, setAberto] = useState(abertoInicial);
  const c = config || {};
  const taxaPix = Number(c.taxa_pix_entrega ?? 3);
  const taxaCartao = Number(c.taxa_cartao_online ?? 3);
  const conv = Number(c.taxa_conveniencia_cartao ?? 1);
  const mpPix = Number(c.taxa_mp_pix_percent ?? 0.99);
  const mpCartao = Number(c.taxa_mp_cartao_percent ?? 4.98);
  const repassa = c.repassar_taxa_mp !== false;
  const mesma = taxaPix === taxaCartao;

  // Exemplo: R$ 40 em produtos + R$ 5 de entrega
  const prod = 40, ent = 5;
  const appPix = (prod * taxaPix) / 100;
  const mpExPix = repassa ? ((prod + ent) * mpPix) / 100 : (ent * mpPix) / 100;
  const voce = prod + ent - appPix - mpExPix;

  return (
    <View style={st.card}>
      <TouchableOpacity onPress={() => setAberto(!aberto)}>
        <Text style={st.titulo}>💸 Como funciona a cobrança {aberto ? '▲' : '▼'}</Text>
      </TouchableOpacity>
      {!aberto ? (
        <Text style={st.txt}>
          {mesma ? `${pct(taxaPix)}%` : `${pct(taxaPix)}% (Pix/entrega) e ${pct(taxaCartao)}% (cartão)`} sobre os produtos. Sem mensalidade. Toque para ver os detalhes.
        </Text>
      ) : (
        <>
          <Text style={st.item}>• <Text style={st.b}>Sem mensalidade e sem taxa de adesão.</Text> Você só paga quando vende.</Text>
          <Text style={st.item}>
            • O SambaFood fica com <Text style={st.b}>{mesma ? `${pct(taxaPix)}%` : `${pct(taxaPix)}% no Pix e na entrega, e ${pct(taxaCartao)}% no cartão,`}</Text> do valor dos produtos. <Text style={st.b}>A taxa de entrega é toda sua.</Text>
          </Text>
          <Text style={st.sub}>Pedido pago pelo app (Pix ou cartão)</Text>
          <Text style={st.item}>• O dinheiro cai direto na sua conta Mercado Pago. A parte do SambaFood é separada automaticamente.</Text>
          {repassa ? (
            <Text style={st.item}>
              • O Mercado Pago cobra a taxa dele direto de você: hoje cerca de {pct(mpPix)}% no Pix e {pct(mpCartao)}% no cartão (recebendo na hora). Essas taxas são do Mercado Pago, não do SambaFood.
            </Text>
          ) : (
            <Text style={st.item}>• Durante o período de lançamento, o SambaFood paga a taxa do Mercado Pago sobre os produtos.</Text>
          )}
          <Text style={st.item}>• No cartão, o cliente paga R$ {fmt(conv)} de taxa de serviço, que fica com o SambaFood. Não sai do seu bolso.</Text>
          <Text style={st.sub}>Pedido pago na entrega</Text>
          <Text style={st.item}>
            • Você recebe tudo do cliente e fica devendo {pct(taxaPix)}% dos produtos ao SambaFood. O acerto é por Pix no fim do dia, e o valor aparece aqui na aba Loja.
          </Text>
          <Text style={st.item}>• Se o acerto atrasar, o pagamento na entrega pode ser bloqueado até ficar em dia.</Text>
          <Text style={st.sub}>Cupons</Text>
          <Text style={st.item}>• Cupom criado pela sua loja: o desconto sai da sua parte.</Text>
          <Text style={st.item}>• Cupom do SambaFood: quem paga é o SambaFood. Você recebe o valor cheio.</Text>
          <View style={st.exemplo}>
            <Text style={st.b}>Exemplo: R$ {fmt(prod)} em produtos + R$ {fmt(ent)} de entrega, pago no Pix</Text>
            <Text style={st.txt}>SambaFood: R$ {fmt(appPix)}</Text>
            <Text style={st.txt}>Mercado Pago: cerca de R$ {fmt(mpExPix)}</Text>
            <Text style={st.b}>Você recebe: cerca de R$ {fmt(voce)}</Text>
          </View>
          <Text style={[st.txt, { marginTop: 6, fontSize: 12 }]}>
            As taxas do Mercado Pago são definidas por ele e podem mudar. Confira no seu painel do Mercado Pago. Se o SambaFood mudar a porcentagem, você será avisado antes.
          </Text>
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 16, marginBottom: 14, elevation: 2, borderLeftWidth: 5, borderLeftColor: '#1E88E5' },
  titulo: { fontSize: 17, fontWeight: 'bold', color: '#222', marginBottom: 6 },
  sub: { fontSize: 15, fontWeight: 'bold', color: '#333', marginTop: 10, marginBottom: 4 },
  item: { color: '#555', fontSize: 14, marginBottom: 4 },
  txt: { color: '#555', fontSize: 14, marginBottom: 2 },
  b: { fontWeight: 'bold', color: '#333' },
  exemplo: { backgroundColor: '#F1F8E9', borderRadius: 8, padding: 10, marginTop: 10 },
});
