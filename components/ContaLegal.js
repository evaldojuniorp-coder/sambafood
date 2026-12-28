// Política de Privacidade, Termos de Uso e Excluir minha conta (exigências do Google Play e da LGPD).
import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Linking, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { avisar } from '../lib/avisar';
import { SITE_SAMBAFOOD } from '../lib/links';

export default function ContaLegal({ lojista = false, antesDeSair }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function excluir() {
    if (texto.trim().toUpperCase() !== 'EXCLUIR') return avisar('Confirmação', 'Digite EXCLUIR para confirmar.');
    setEnviando(true);
    try {
      const { data, error } = await supabase.functions.invoke('excluir-conta', { body: { confirmacao: 'EXCLUIR' } });
      let erro = data?.erro;
      if (error && !erro) { try { erro = (await error.context.json())?.erro; } catch (e) { erro = null; } }
      if (error || erro) return avisar('Não deu para excluir', erro || 'Tente de novo em instantes.');
      try { if (antesDeSair) await antesDeSair(); } catch (e) { /* ok */ }
      await supabase.auth.signOut();
      avisar('Conta excluída', 'Seus dados foram apagados. Obrigado por usar o SambaFood.');
      router.replace('/');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <View style={s.card}>
      <Text style={s.titulo}>Privacidade e conta</Text>
      <TouchableOpacity onPress={() => Linking.openURL(`${SITE_SAMBAFOOD}/privacidade.html`)}>
        <Text style={s.link}>Política de Privacidade</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={() => Linking.openURL(`${SITE_SAMBAFOOD}/termos.html`)}>
        <Text style={s.link}>Termos de Uso</Text>
      </TouchableOpacity>

      {!aberto ? (
        <TouchableOpacity onPress={() => setAberto(true)}>
          <Text style={[s.link, { color: '#C62828' }]}>Excluir minha conta</Text>
        </TouchableOpacity>
      ) : (
        <View style={s.box}>
          <Text style={s.txt}>
            Isso apaga seu login, nome, telefone, endereços e mensagens.
            {lojista ? ' Sua loja sai do app, o Mercado Pago é desconectado e a mensalidade é cancelada.' : ''}
            {' '}Pedidos antigos ficam só com valores e datas, sem seus dados. Não dá para desfazer.
          </Text>
          <TextInput style={s.input} placeholder="Digite EXCLUIR" autoCapitalize="characters" value={texto} onChangeText={setTexto} />
          <TouchableOpacity style={[s.btn, enviando && { opacity: 0.6 }]} onPress={excluir} disabled={enviando}>
            {enviando ? <ActivityIndicator color="#FFF" /> : <Text style={s.btnTxt}>Excluir minha conta para sempre</Text>}
          </TouchableOpacity>
          <TouchableOpacity style={{ padding: 10, alignItems: 'center' }} onPress={() => { setAberto(false); setTexto(''); }}>
            <Text style={{ color: '#555', fontWeight: 'bold' }}>Voltar</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg - 2, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: 4 },
  link: { color: cores.info, fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.base, paddingVertical: espaco.sm },
  box: { backgroundColor: cores.primariaClara, borderRadius: raio.md, padding: espaco.md, marginTop: espaco.sm - 2 },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, lineHeight: 20 },
  input: { backgroundColor: cores.superficie, borderRadius: raio.md, paddingVertical: espaco.md, paddingHorizontal: espaco.md + 2, marginTop: espaco.sm + 2, fontSize: fonte.tamanho.base, color: cores.texto, borderWidth: 1, borderColor: cores.borda },
  btn: { backgroundColor: cores.erro, paddingVertical: espaco.md + 2, borderRadius: raio.pill, alignItems: 'center', marginTop: espaco.sm + 2 },
  btnTxt: { color: cores.branco, fontWeight: fonte.peso.negrito },
});
