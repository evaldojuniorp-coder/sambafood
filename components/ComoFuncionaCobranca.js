import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { supabase } from '../lib/supabase';

// Explica ao lojista como o SambaFood cobra (modelo mensalidade, v7).
// Aparece no cadastro da loja (aberto) e na aba Loja (fechado, toque para abrir).
const fmt = (v) => Number(v).toFixed(2).replace('.', ',');
const mil = (v) => Number(v).toLocaleString('pt-BR');

export default function ComoFuncionaCobranca({ abertoInicial = false }) {
  const [aberto, setAberto] = useState(abertoInicial);
  const [planos, setPlanos] = useState([]);

  useEffect(() => {
    supabase.from('planos').select('*').order('ordem').then(({ data }) => setPlanos(data || []));
  }, []);

  const menor = planos[0];

  return (
    <View style={st.card}>
      <TouchableOpacity onPress={() => setAberto(!aberto)}>
        <Text style={st.titulo}>💸 Como funciona a cobrança {aberto ? '▲' : '▼'}</Text>
      </TouchableOpacity>
      {!aberto ? (
        <Text style={st.txt}>
          Mensalidade fixa{menor ? ` a partir de R$ ${fmt(menor.preco)}` : ''}. Sem comissão nos pedidos. Toque para ver os detalhes.
        </Text>
      ) : (
        <>
          <Text style={st.item}>• <Text style={st.b}>30 dias grátis</Text> para testar (e o app está grátis para todos neste começo). Depois, uma mensalidade fixa pela divulgação da sua loja no SambaFood.</Text>
          <Text style={st.item}>• <Text style={st.b}>Sem comissão:</Text> o SambaFood não tira nada dos seus pedidos. Produtos e entrega são todos seus.</Text>

          <Text style={st.sub}>Planos (pelo faturamento do mês anterior no app)</Text>
          {planos.map((p, i) => (
            <Text key={p.id} style={st.item}>
              • <Text style={st.b}>{p.nome}: R$ {fmt(p.preco)}/mês</Text>{' '}
              {p.faturamento_ate
                ? `até R$ ${mil(p.faturamento_ate)}`
                : `acima de R$ ${mil(planos[i - 1]?.faturamento_ate || 0)}`}
            </Text>
          ))}
          <Text style={st.item}>• O plano é revisto todo dia 1. Se vender mais ou menos, a mensalidade acompanha.</Text>

          <Text style={st.sub}>Pedido pago pelo app (Pix ou cartão)</Text>
          <Text style={st.item}>• O dinheiro cai direto na sua conta Mercado Pago.</Text>
          <Text style={st.item}>• O Mercado Pago cobra a taxa dele direto de você (é dele, não do SambaFood). Confira no seu painel do Mercado Pago.</Text>

          <Text style={st.sub}>Pagamento da mensalidade</Text>
          <Text style={st.item}>• Cobrança automática todo mês no cartão, pelo Mercado Pago. Você cancela quando quiser.</Text>
          <Text style={st.item}>• Se a mensalidade atrasar mais de 5 dias, a loja sai do app até ficar em dia.</Text>

          <Text style={st.sub}>Cupons</Text>
          <Text style={st.item}>• Cupom criado pela sua loja: o desconto sai da sua parte.</Text>
          <Text style={st.item}>• Cupom do SambaFood: quem paga é o SambaFood, e o valor é devolvido no acerto.</Text>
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
});
