// Ajuda no pedido (cliente): abrir ocorrência, acompanhar status, discordar e plano B do código.
import React, { useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, Image, StyleSheet, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '../lib/supabase';
import { avisar, confirmar } from '../lib/avisar';
import { cores } from '../lib/tema';
import { MOTIVOS, STATUS, COR_STATUS, textoMotivo, textoResolucao, podePedirAjuda } from '../lib/ocorrencias';

export default function AjudaPedido({ pedido, ocorrencia, userId, onMudou }) {
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState(null);
  const [itens, setItens] = useState([]);
  const [fotos, setFotos] = useState([]);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [discordando, setDiscordando] = useState(false);
  const [txtDiscordo, setTxtDiscordo] = useState('');

  const r = ocorrencia;
  const precisaItens = motivo === 'faltou_item' || motivo === 'item_errado';

  function alternarItem(i) {
    setItens((x) => (x.find((y) => y.id === i.id) ? x.filter((y) => y.id !== i.id) : [...x, { id: i.id, nome: i.nome_produto, qtd: i.quantidade }]));
  }

  async function escolherFoto() {
    if (fotos.length >= 3) return avisar('Limite', 'Até 3 fotos.');
    if (Platform.OS !== 'web') {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') return avisar('Permissão negada', 'Libere o acesso às fotos.');
    }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.5 });
    if (res.canceled || !res.assets?.length) return;
    setFotos((f) => [...f, res.assets[0].uri]);
  }

  async function subirFotos() {
    const urls = [];
    for (const uri of fotos) {
      const arquivo = await (await fetch(uri)).arrayBuffer();
      const caminho = `${userId}/${pedido.id.slice(0, 8)}-${Date.now()}-${urls.length}.jpg`;
      const { error } = await supabase.storage.from('ocorrencias').upload(caminho, arquivo, { contentType: 'image/jpeg' });
      if (error) throw error;
      urls.push(supabase.storage.from('ocorrencias').getPublicUrl(caminho).data.publicUrl);
    }
    return urls;
  }

  async function enviar() {
    if (!motivo) return avisar('Escolha o motivo', 'Toque no que aconteceu.');
    if (precisaItens && itens.length === 0) return avisar('Quais itens?', 'Marque os itens com problema.');
    if (motivo === 'item_errado' && fotos.length === 0) return avisar('Foto', 'Mande pelo menos uma foto do item.');
    if (motivo === 'outro' && texto.trim().length < 5) return avisar('Conte o que houve', 'Escreva em poucas palavras.');
    setEnviando(true);
    try {
      const urls = fotos.length ? await subirFotos() : [];
      const { error } = await supabase.rpc('abrir_ocorrencia', {
        p_pedido: pedido.id, p_motivo: motivo, p_itens: precisaItens ? itens : [], p_fotos: urls, p_descricao: texto.trim() || null,
      });
      if (error) throw error;
      setAberto(false);
      avisar('Ocorrência aberta', 'A loja tem até 2 horas para responder. Você acompanha aqui no pedido.');
      onMudou && onMudou();
    } catch (e) {
      avisar('Ops', e.message || 'Não deu para abrir agora.');
    } finally { setEnviando(false); }
  }

  async function respostaEntrega(recebi) {
    if (!recebi && !(await confirmar('Não recebeu?', 'O SambaFood vai analisar a entrega.', 'Não recebi'))) return;
    const { error } = await supabase.rpc('responder_entrega_analise', { p_pedido: pedido.id, p_recebi: recebi });
    if (error) return avisar('Ops', error.message);
    avisar(recebi ? 'Bom apetite! 😋' : 'Em análise', recebi ? 'Pedido marcado como entregue.' : 'Vamos verificar e te avisar aqui.');
    onMudou && onMudou();
  }

  async function enviarDiscordancia() {
    const { error } = await supabase.rpc('discordar_ocorrencia', { p_id: r.id, p_texto: txtDiscordo });
    if (error) return avisar('Ops', error.message);
    setDiscordando(false);
    avisar('Enviado', 'O SambaFood vai analisar e decidir.');
    onMudou && onMudou();
  }

  // Plano B: motoboy ficou sem o código
  if (r && r.status === 'aguardando_cliente') {
    return (
      <View style={[s.box, { borderLeftColor: COR_STATUS.aguardando_cliente }]}>
        <Text style={s.titulo}>🛵 Entrega em análise</Text>
        <Text style={s.txt}>O motoboy diz que entregou, mas ficou sem o código. Você recebeu o pedido?</Text>
        <View style={s.linha}>
          <TouchableOpacity style={[s.btn, { backgroundColor: cores.sucessoEscuro }]} onPress={() => respostaEntrega(true)}><Text style={s.btnTxt}>Recebi</Text></TouchableOpacity>
          <TouchableOpacity style={[s.btn, { backgroundColor: cores.erro }]} onPress={() => respostaEntrega(false)}><Text style={s.btnTxt}>Não recebi</Text></TouchableOpacity>
        </View>
      </View>
    );
  }

  // Já tem ocorrência: mostra o andamento
  if (r && r.motivo) {
    const podeDiscordar = r.status === 'resolvida' && r.resolvido_por === 'loja' && r.pode_discordar_ate && new Date(r.pode_discordar_ate) > new Date();
    return (
      <View style={[s.box, { borderLeftColor: COR_STATUS[r.status] || cores.info }]}>
        <View style={s.linhaEntre}>
          <Text style={s.titulo}>🆘 {textoMotivo(r.motivo)}</Text>
          <Text style={[s.selo, { backgroundColor: COR_STATUS[r.status] || cores.info }]}>{STATUS[r.status] || r.status}</Text>
        </View>
        <Text style={s.passos}>
          {['aberta', 'com_loja', 'em_analise', 'resolvida'].map((st, i) => `${i ? '  ›  ' : ''}${r.status === st ? '● ' : ''}${STATUS[st]}`).join('')}
        </Text>
        {(r.itens || []).length > 0 && <Text style={s.txt}>Itens: {r.itens.map((i) => i.nome).join(', ')}</Text>}
        {['aberta', 'com_loja'].includes(r.status) && <Text style={s.txt}>A loja tem até {new Date(r.prazo_loja).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} para responder.</Text>}
        {r.status === 'em_analise' && <Text style={s.txt}>O SambaFood está analisando e decide em breve.</Text>}
        {r.status === 'resolvida' && <Text style={s.txt}>{textoResolucao(r)}{r.resolucao_texto ? `\n"${r.resolucao_texto}"` : ''}</Text>}
        {r.cupom_credito ? (
          <View style={s.cupom}><Text style={s.txt}>Seu cupom</Text><Text style={s.cupomCod}>{r.cupom_credito}</Text><Text style={s.txt}>Use no carrinho do próximo pedido.</Text></View>
        ) : null}
        {podeDiscordar && !discordando && (
          <TouchableOpacity onPress={() => setDiscordando(true)}><Text style={s.link}>Não concordo com a solução</Text></TouchableOpacity>
        )}
        {discordando && (
          <View>
            <TextInput style={s.input} placeholder="Por que não concorda?" value={txtDiscordo} onChangeText={setTxtDiscordo} maxLength={300} multiline />
            <TouchableOpacity style={[s.btn, { backgroundColor: '#6A1B9A' }]} onPress={enviarDiscordancia}><Text style={s.btnTxt}>Enviar para o SambaFood</Text></TouchableOpacity>
          </View>
        )}
      </View>
    );
  }

  if (!podePedirAjuda(pedido)) return null;

  if (!aberto) {
    return (
      <TouchableOpacity style={s.btnAjuda} onPress={() => setAberto(true)}>
        <Text style={s.btnAjudaTxt}>🆘 Ajuda no pedido</Text>
      </TouchableOpacity>
    );
  }

  return (
    <View style={[s.box, { borderLeftColor: cores.primaria }]}>
      <View style={s.linhaEntre}>
        <Text style={s.titulo}>O que aconteceu?</Text>
        <TouchableOpacity onPress={() => setAberto(false)}><Text style={s.link}>Fechar</Text></TouchableOpacity>
      </View>
      {MOTIVOS.map((m) => (
        <TouchableOpacity key={m.id} style={[s.opcao, motivo === m.id && s.opcaoAtiva]} onPress={() => { setMotivo(m.id); setItens([]); }}>
          <Text style={[s.opcaoTxt, motivo === m.id && { color: cores.primaria, fontWeight: '700' }]}>{motivo === m.id ? '◉' : '○'}  {m.texto}</Text>
        </TouchableOpacity>
      ))}
      {precisaItens && (
        <View style={{ marginTop: 8 }}>
          <Text style={[s.txt, { fontWeight: '700' }]}>Marque quais itens:</Text>
          {(pedido.pedido_itens || []).map((i) => {
            const on = !!itens.find((y) => y.id === i.id);
            return (
              <TouchableOpacity key={i.id} style={s.opcao} onPress={() => alternarItem(i)}>
                <Text style={s.opcaoTxt}>{on ? '☑' : '☐'}  {i.quantidade}x {i.nome_produto}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
      {motivo === 'item_errado' && (
        <View style={{ marginTop: 8 }}>
          <View style={s.linha}>
            {fotos.map((u, k) => <Image key={k} source={{ uri: u }} style={s.foto} />)}
          </View>
          <TouchableOpacity style={[s.btn, { backgroundColor: cores.info }]} onPress={escolherFoto}><Text style={s.btnTxt}>📷 Adicionar foto</Text></TouchableOpacity>
        </View>
      )}
      {motivo && (
        <TextInput style={s.input} placeholder={motivo === 'outro' ? 'Conte o que aconteceu' : 'Quer explicar melhor? (opcional)'} value={texto} onChangeText={setTexto} maxLength={500} multiline />
      )}
      <TouchableOpacity style={[s.btn, { backgroundColor: cores.primaria }, enviando && { opacity: 0.6 }]} onPress={enviar} disabled={enviando}>
        <Text style={s.btnTxt}>{enviando ? 'Enviando...' : 'Enviar para a loja'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  box: { marginTop: 10, padding: 12, borderRadius: 14, backgroundColor: '#FAFAFB', borderLeftWidth: 5 },
  titulo: { fontWeight: '700', fontSize: 15, color: cores.texto, flexShrink: 1 },
  txt: { color: cores.textoMedio, fontSize: 14, marginTop: 6 },
  passos: { color: cores.textoSuave, fontSize: 12, marginTop: 6 },
  linha: { flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  linhaEntre: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  selo: { color: '#FFF', fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  btn: { flex: 1, minWidth: 120, paddingVertical: 12, borderRadius: 12, alignItems: 'center', marginTop: 8 },
  btnTxt: { color: '#FFF', fontWeight: '700' },
  btnAjuda: { marginTop: 8, paddingVertical: 11, borderRadius: 12, alignItems: 'center', borderWidth: 1.5, borderColor: cores.primaria },
  btnAjudaTxt: { color: cores.primaria, fontWeight: '700' },
  opcao: { paddingVertical: 9, paddingHorizontal: 10, borderRadius: 10, marginTop: 4, backgroundColor: '#FFF', borderWidth: 1, borderColor: cores.borda },
  opcaoAtiva: { borderColor: cores.primaria, backgroundColor: cores.primariaClara },
  opcaoTxt: { color: cores.texto, fontSize: 14 },
  input: { backgroundColor: '#FFF', borderWidth: 1, borderColor: cores.borda, borderRadius: 12, padding: 10, marginTop: 8, minHeight: 44 },
  foto: { width: 64, height: 64, borderRadius: 10 },
  link: { color: cores.info, fontWeight: '700', marginTop: 8 },
  cupom: { marginTop: 8, padding: 10, borderRadius: 12, backgroundColor: cores.sucessoClaro, alignItems: 'center' },
  cupomCod: { fontSize: 22, fontWeight: '800', letterSpacing: 3, color: cores.sucessoEscuro },
});
