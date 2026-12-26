import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, Linking, ActivityIndicator, StyleSheet } from 'react-native';
import { supabase } from '../lib/supabase';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { avisar } from '../lib/avisar';
import { mensalidadeEmDia } from '../lib/lojas';

// Cartão da aba Loja: plano atual, situação da mensalidade e botão para assinar.
const fmt = (v) => Number(v).toFixed(2).replace('.', ',');
const br = (d) => (d ? d.split('-').reverse().join('/') : '');

export default function MensalidadeLoja({ loja, cobrancaLigada, onAtualizar }) {
  const [plano, setPlano] = useState(null);
  const [emailMp, setEmailMp] = useState('');
  const [abrindo, setAbrindo] = useState(false);

  useEffect(() => {
    if (!loja?.plano_id) return;
    supabase.from('planos').select('*').eq('id', loja.plano_id).single().then(({ data }) => setPlano(data));
  }, [loja?.plano_id]);

  if (!loja) return null;

  if (!cobrancaLigada) {
    return (
      <View style={[st.card, { borderLeftColor: '#2E7D32' }]}>
        <Text style={st.titulo}>Mensalidade SambaFood</Text>
        <Text style={[st.txt, { color: '#2E7D32', fontWeight: 'bold' }]}>Grátis por enquanto. Você não paga nada para usar o app.</Text>
        <Text style={[st.txt, { marginTop: 6 }]}>Quando a mensalidade começar, você vai ter 30 dias para assinar, sem sair do app.</Text>
      </View>
    );
  }
  const status = loja.mensalidade_status || 'teste';
  const emDia = mensalidadeEmDia(loja, true);
  const cor = !emDia ? '#C62828' : status === 'atrasada' ? '#F57C00' : '#2E7D32';

  let situacao = '';
  if (status === 'teste') situacao = emDia ? `Teste grátis até ${br(loja.teste_ate)}.` : 'Seu teste grátis acabou. Assine para a loja voltar a aparecer.';
  if (status === 'ativa') situacao = loja.mensalidade_paga_ate ? `Em dia. Próxima cobrança por volta de ${br(loja.mensalidade_paga_ate)}.` : 'Assinatura ativa.';
  if (status === 'atrasada') situacao = emDia ? 'Pagamento recusado. Atualize o cartão no Mercado Pago para não sair do app.' : 'Mensalidade atrasada: a loja está fora do app até o pagamento.';
  if (status === 'cancelada') situacao = 'Assinatura cancelada. A loja não aparece para os clientes.';

  async function assinar() {
    setAbrindo(true);
    const { data, error } = await supabase.functions.invoke('assinatura-loja', {
      body: { acao: 'assinar', email_mp: emailMp.trim() || undefined },
    });
    setAbrindo(false);
    if (error || !data?.init_point) {
      return avisar('Não foi possível abrir a assinatura', 'Confira se o e-mail é o da sua conta Mercado Pago e tente de novo.');
    }
    Linking.openURL(data.init_point);
    onAtualizar && setTimeout(onAtualizar, 4000);
  }

  const precisaAssinar = !loja.mp_assinatura_id || status === 'cancelada' || (!emDia && status !== 'atrasada');

  return (
    <View style={[st.card, { borderLeftColor: cor }]}>
      <Text style={st.titulo}>Mensalidade SambaFood</Text>
      {plano && <Text style={st.plano}>Plano {plano.nome}: R$ {fmt(plano.preco)}/mês</Text>}
      <Text style={[st.txt, { color: cor, fontWeight: 'bold' }]}>{situacao}</Text>

      {precisaAssinar && (
        <>
          <Text style={[st.txt, { marginTop: 8 }]}>
            {status === 'teste' && emDia
              ? 'Já deixe a assinatura pronta: a 1ª cobrança só acontece no fim do teste.'
              : 'Assine para continuar aparecendo para os clientes.'}
          </Text>
          <TextInput
            style={st.input}
            placeholder="E-mail da sua conta Mercado Pago (opcional)"
            autoCapitalize="none"
            keyboardType="email-address"
            value={emailMp}
            onChangeText={setEmailMp}
          />
          <TouchableOpacity style={st.btn} onPress={assinar} disabled={abrindo}>
            {abrindo ? <ActivityIndicator color="#FFF" /> : <Text style={st.btnTxt}>Assinar pelo Mercado Pago</Text>}
          </TouchableOpacity>
        </>
      )}
      {status === 'atrasada' && loja.mp_assinatura_id && (
        <TouchableOpacity style={[st.btn, { backgroundColor: '#F57C00' }]} onPress={() => Linking.openURL('https://www.mercadopago.com.br/subscriptions')}>
          <Text style={st.btnTxt}>Atualizar cartão no Mercado Pago</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg - 2, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave, borderLeftWidth: 4 },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: 4 },
  plano: { fontSize: fonte.tamanho.base + 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: 4 },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, lineHeight: 20 },
  input: { borderWidth: 1, borderColor: cores.borda, backgroundColor: cores.superficieAlt, borderRadius: raio.md, padding: espaco.md, marginTop: espaco.sm, fontSize: fonte.tamanho.md, color: cores.texto },
  btn: { backgroundColor: '#009EE3', borderRadius: raio.pill, paddingVertical: espaco.md + 1, alignItems: 'center', marginTop: espaco.sm + 2 },
  btnTxt: { color: cores.branco, fontWeight: fonte.peso.negrito },
});
