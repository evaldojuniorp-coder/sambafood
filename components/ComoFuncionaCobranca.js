import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { supabase } from '../lib/supabase';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { textoPlano } from './PlanoLoja';

// Explica ao lojista como o SambaFood cobra (planos Bairro e Parceiro, v19).
// Aparece no cadastro da loja (aberto) e na aba Loja (fechado, toque para abrir).
const pct = (v) => String(Number(v || 0)).replace('.', ',');

export default function ComoFuncionaCobranca({ abertoInicial = false }) {
  const [aberto, setAberto] = useState(abertoInicial);
  const [planos, setPlanos] = useState([]);
  const [cfg, setCfg] = useState(null);

  useEffect(() => {
    supabase.from('planos').select('*').eq('ativo', true).order('ordem').then(({ data }) => setPlanos(data || []));
    supabase.from('config_app').select('taxa_conveniencia_cartao, abatimento_divida_perc').eq('id', 1).single().then(({ data }) => setCfg(data));
  }, []);

  const menor = planos.reduce((m, p) => (m == null || Number(p.comissao) < m ? Number(p.comissao) : m), null);
  const conv = Number(cfg?.taxa_conveniencia_cartao ?? 1);
  const abat = Number(cfg?.abatimento_divida_perc ?? 30);
  const parceiro = planos.find((p) => Number(p.preco) > 0);

  return (
    <View style={st.card}>
      <TouchableOpacity onPress={() => setAberto(!aberto)}>
        <Text style={st.titulo}>Como funciona a cobrança {aberto ? '▲' : '▼'}</Text>
      </TouchableOpacity>
      {!aberto ? (
        <Text style={st.txt}>
          Você escolhe o plano. Comissão{menor != null ? ` a partir de ${pct(menor)}%` : ''}, só em pedido entregue. Toque para ver os detalhes.
        </Text>
      ) : (
        <>
          <Text style={st.sub}>Planos</Text>
          {planos.map((p) => (
            <Text key={p.id} style={st.item}>• <Text style={st.b}>{p.nome}:</Text> {textoPlano(p)}</Text>
          ))}
          <Text style={st.item}>• Comissão só sobre os produtos (a entrega é toda sua) e só em pedido entregue. Pedido cancelado não paga.</Text>
          <Text style={st.item}>• Vale para Pix, cartão e pagamento na entrega.</Text>
          <Text style={st.item}>• Você troca de plano 1 vez por mês, e a troca vale a partir do dia 1 do mês seguinte.</Text>

          <Text style={st.sub}>Pedido pago pelo app (Pix ou cartão)</Text>
          <Text style={st.item}>• O dinheiro cai direto na sua conta Mercado Pago, já sem a comissão do SambaFood.</Text>
          {conv > 0 && <Text style={st.item}>• No cartão, o cliente paga R$ {conv.toFixed(2).replace('.', ',')} de taxa de serviço, que fica com o SambaFood.</Text>}
          <Text style={st.item}>• O Mercado Pago cobra a taxa dele direto de você (é dele, não do SambaFood).</Text>
          <Text style={st.item}>• Se o SambaFood estiver te devendo (seu saldo com o SambaFood está positivo, por exemplo por cupons do SambaFood), a comissão das vendas pelo app sai desse crédito: o Mercado Pago retém menos, ou nada, e o dinheiro cai na sua conta. Isso continua até o crédito zerar.</Text>
          <Text style={st.item}>• No Extrato aparece em cada pedido como <Text style={st.b}>"Abatido do seu crédito"</Text>, junto com o que foi <Text style={st.b}>"Retido pelo Mercado Pago"</Text> e o seu saldo depois do pedido.</Text>

          <Text style={st.sub}>Pedido pago na entrega</Text>
          <Text style={st.item}>• A comissão desses pedidos entra no seu saldo com o SambaFood.</Text>
          <Text style={st.item}>• Você acerta por Pix, ou o valor é abatido sozinho nas suas vendas pelo app (Pix ou cartão): até {pct(abat)}% do que você recebe em cada venda, e só o que você deve. Sem dívida, não sai nada.</Text>

          <Text style={st.sub}>Mensalidade (plano Parceiro)</Text>
          <Text style={st.item}>• É lançada no dia 1 e <Text style={st.b}>vence no dia 10</Text> de cada mês.</Text>
          <Text style={st.item}>• Você paga por um <Text style={st.b}>Pix gerado no app</Text> (aba Loja, botão "Gerar Pix da mensalidade").</Text>
          <Text style={st.item}>• A mensalidade <Text style={st.b}>não é descontada das suas vendas</Text> e não entra no acerto.</Text>
          <Text style={st.item}>• Depois do vencimento: <Text style={st.b}>multa de 2%</Text> e <Text style={st.b}>juros de 1% ao mês</Text>, proporcional aos dias de atraso (a partir do dia 11). O app mostra o total do dia e gera o Pix com o valor atualizado.</Text>
          <Text style={st.item}>• Mensalidade vencida conta no limite do acerto e pode pausar a loja até ser paga.</Text>

          <Text style={st.sub}>Exemplo (plano Bairro, 3%)</Text>
          <Text style={st.item}>• Pedido pago na entrega com R$ 50,00 em produtos + R$ 5,00 de entrega: o cliente paga R$ 55,00 direto a você. A comissão é 3% de R$ 50,00 = <Text style={st.b}>R$ 1,50</Text> (a entrega não entra). Esse valor fica no seu saldo com o SambaFood.</Text>
          <Text style={st.item}>• Na sua próxima venda pelo app em que você receberia R$ 40,00, o limite seria R$ {(40 * abat / 100).toFixed(2).replace('.', ',')} ({pct(abat)}%), mas você só deve R$ 1,50. Então sai só R$ 1,50 e o saldo zera.</Text>
          <Text style={st.item}>• Se o SambaFood te deve R$ 10,00 e você vende R$ 50,00 pelo app no plano Bairro, a comissão de R$ 1,50 sai do crédito: o Mercado Pago não retém nada para o SambaFood e seu crédito fica em R$ 8,50.</Text>
          {parceiro && (
            <Text style={st.item}>• No {parceiro.nome} ({pct(parceiro.comissao)}%), a comissão do mesmo pedido seria R$ {(50 * Number(parceiro.comissao) / 100).toFixed(2).replace('.', ',')}. A mensalidade de R$ {Number(parceiro.preco).toFixed(2).replace('.', ',')} é paga à parte, pelo Pix da mensalidade, até o dia 10 (ex.: paga no dia 15, são 5 dias de atraso: multa de R$ {(Number(parceiro.preco) * 0.02).toFixed(2).replace('.', ',')} + juros de R$ {(Number(parceiro.preco) * 0.01 / 30 * 5).toFixed(2).replace('.', ',')}).</Text>
          )}

          <Text style={st.sub}>Cupons</Text>
          <Text style={st.item}>• Cupom criado pela sua loja: o desconto sai da sua parte.</Text>
          <Text style={st.item}>• Cupom do SambaFood: quem paga é o SambaFood, e o valor é devolvido no acerto.</Text>
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg - 2, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave, borderLeftWidth: 4, borderLeftColor: cores.info },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: espaco.sm - 2 },
  sub: { fontSize: fonte.tamanho.base, fontWeight: fonte.peso.negrito, color: cores.texto, marginTop: espaco.sm + 2, marginBottom: 4 },
  item: { color: cores.textoMedio, fontSize: fonte.tamanho.md, marginBottom: 4, lineHeight: 20 },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, marginBottom: 2, lineHeight: 20 },
  b: { fontWeight: fonte.peso.negrito, color: cores.texto },
});
