// Conversa do pedido dentro do app.
// quem: 'cliente' | 'loja' (com conta) ou 'entregador' (entra pelo link, usa o token).
// Ninguém vê telefone aqui: é só mensagem.
// A conversa encerra 7 horas depois do pedido ficar entregue ou cancelado (v32): o banco
// diz se está encerrada (chat_pedido_info) e recusa mensagem nova com erro 'fechado'.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { supabase } from '../lib/supabase';
import { avisar } from '../lib/avisar';
import { Ionicons } from '@expo/vector-icons';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';

const NOME = { cliente: 'Cliente', loja: 'Loja', entregador: 'Motoboy' };
export const TEXTO_CHAT_ENCERRADO = 'Conversa encerrada. Problemas com o pedido? Use Ajuda no pedido.';

function ehFechado(erro) {
  const msg = typeof erro === 'string' ? erro : (erro && erro.message) || '';
  return msg.toLowerCase().includes('fechado');
}

// onLido(iso): chamado com o horário da última mensagem mostrada, para marcar a conversa como lida.
export default function ChatPedido({ pedidoId, quem, token, titulo, onVoltar, fechado = false, onLido }) {
  const [mensagens, setMensagens] = useState(null);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [encerrado, setEncerrado] = useState(false);
  const ativo = useRef(true);
  const timerFim = useRef(null);
  const somenteLeitura = fechado || encerrado;

  useEffect(() => {
    ativo.current = true;
    setEncerrado(false);
    carregar();
    verificarEncerrado();
    let canal;
    let timer;
    if (quem === 'entregador') {
      // motoboy não tem conta: busca as mensagens a cada 5 segundos
      timer = setInterval(carregar, 5000);
    } else {
      canal = supabase.channel(`chat-pedido-${pedidoId}-${Date.now()}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensagens_pedido', filter: `pedido_id=eq.${pedidoId}` }, carregar)
        .subscribe();
    }
    return () => {
      ativo.current = false;
      if (timer) clearInterval(timer);
      if (timerFim.current) clearTimeout(timerFim.current);
      if (canal) supabase.removeChannel(canal);
    };
  }, [pedidoId, token]);

  async function carregar() {
    const res = quem === 'entregador'
      ? await supabase.rpc('entregador_mensagens', { p_token: String(token) })
      : await supabase.from('mensagens_pedido').select('id, autor_tipo, texto, criado_em').eq('pedido_id', pedidoId).order('criado_em');
    if (ativo.current && !res.error) {
      const lista = res.data || [];
      setMensagens(lista);
      if (onLido && lista.length) onLido(lista[lista.length - 1].criado_em);
    }
  }

  // Pergunta ao banco (hora do servidor) e agenda nova checagem para a hora do encerramento
  async function verificarEncerrado() {
    const { data, error } = await supabase.rpc('chat_pedido_info', quem === 'entregador'
      ? { p_token: String(token) }
      : { p_pedido: pedidoId });
    if (!ativo.current || error || !data) return;
    if (data.fechado) { setEncerrado(true); return; }
    if (timerFim.current) clearTimeout(timerFim.current);
    if (data.encerra_em) {
      const falta = new Date(data.encerra_em).getTime() - Date.now();
      // setTimeout aceita no máximo ~24 dias; aqui são no máximo 7 horas
      timerFim.current = setTimeout(verificarEncerrado, Math.min(Math.max(falta, 0) + 2000, 8 * 3600 * 1000));
    }
  }

  async function enviar() {
    const t = texto.trim();
    if (!t) return;
    setEnviando(true);
    let erro = null;
    if (quem === 'entregador') {
      const { data, error } = await supabase.rpc('entregador_enviar_mensagem', { p_token: String(token), p_texto: t });
      erro = error || (!data ? 'finalizado' : null);
    } else {
      const { error } = await supabase.from('mensagens_pedido').insert({ pedido_id: pedidoId, autor_tipo: quem, texto: t });
      erro = error;
    }
    setEnviando(false);
    if (erro && ehFechado(erro)) {
      setEncerrado(true);
      return avisar('Conversa encerrada', TEXTO_CHAT_ENCERRADO);
    }
    if (erro) return avisar('Não foi possível enviar', erro === 'finalizado' ? 'Este pedido já foi finalizado.' : 'Verifique sua internet e tente de novo.');
    setTexto('');
    carregar();
  }

  return (
    <View>
      {onVoltar && (
        <TouchableOpacity onPress={onVoltar} style={s.voltar}>
          <Ionicons name="chevron-back" size={16} color={cores.primaria} />
          <Text style={s.voltarTxt}>Voltar</Text>
        </TouchableOpacity>
      )}
      {titulo ? <Text style={s.titulo}>{titulo}</Text> : null}

      {mensagens === null && <ActivityIndicator style={{ marginTop: 20 }} color={cores.primaria} />}
      {mensagens !== null && mensagens.length === 0 && (
        <Text style={s.vazio}>{somenteLeitura ? 'Nenhuma mensagem.' : 'Nenhuma mensagem ainda. Escreva abaixo.'}</Text>
      )}
      {(mensagens || []).map((m) => {
        const minha = m.autor_tipo === quem;
        return (
          <View key={m.id} style={[s.balao, minha ? s.balaoMeu : s.balaoOutro, m.autor_tipo === 'entregador' && !minha && s.balaoMoto]}>
            <Text style={s.autor}>{minha ? 'Você' : NOME[m.autor_tipo]}</Text>
            <Text style={s.msg}>{m.texto}</Text>
            <Text style={s.hora}>{new Date(m.criado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</Text>
          </View>
        );
      })}

      {somenteLeitura && (
        <View style={s.encerrado}>
          <Ionicons name="lock-closed-outline" size={16} color={cores.textoMedio} />
          <Text style={s.encerradoTxt}>{TEXTO_CHAT_ENCERRADO}</Text>
        </View>
      )}

      {!somenteLeitura && (
        <View style={s.card}>
          <TextInput style={s.input} placeholder={quem === 'entregador' ? 'Ex.: Não estou achando sua casa' : 'Escreva sua mensagem...'} value={texto} onChangeText={setTexto} multiline maxLength={1000} />
          <TouchableOpacity style={[s.btn, enviando && { opacity: 0.6 }]} onPress={enviar} disabled={enviando}>
            <Text style={s.txtBranco}>Enviar</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  voltar: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', paddingVertical: espaco.sm, paddingHorizontal: espaco.md, borderRadius: raio.pill, backgroundColor: cores.superficie, borderWidth: 1, borderColor: cores.borda, marginBottom: espaco.md },
  voltarTxt: { color: cores.primaria, fontWeight: fonte.peso.negrito },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.extra, color: cores.texto, marginBottom: espaco.md },
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.md, marginTop: espaco.sm, borderWidth: 1, borderColor: cores.borda, alignSelf: 'stretch', ...sombras.suave },
  vazio: { textAlign: 'center', color: cores.textoSuave, marginVertical: espaco.md },
  balao: { paddingVertical: espaco.sm + 2, paddingHorizontal: espaco.md, borderRadius: raio.lg, marginBottom: espaco.sm, maxWidth: '85%' },
  balaoMeu: { backgroundColor: cores.primariaClara, alignSelf: 'flex-end', borderBottomRightRadius: raio.sm / 2 },
  balaoOutro: { backgroundColor: cores.superficie, alignSelf: 'flex-start', borderWidth: 1, borderColor: cores.borda, borderBottomLeftRadius: raio.sm / 2 },
  balaoMoto: { backgroundColor: '#FFF8E1', borderColor: '#FFE9A8' },
  autor: { fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.sm, color: cores.textoMedio },
  msg: { fontSize: fonte.tamanho.base, color: cores.texto, marginTop: 2, lineHeight: 21 },
  hora: { fontSize: fonte.tamanho.xs, color: cores.textoSuave, marginTop: espaco.xs, textAlign: 'right' },
  input: { backgroundColor: cores.superficieAlt, borderRadius: raio.md, padding: espaco.md, minHeight: 50, fontSize: fonte.tamanho.base, color: cores.texto, borderWidth: 1, borderColor: cores.borda },
  btn: { backgroundColor: cores.primaria, paddingVertical: espaco.md + 1, borderRadius: raio.pill, alignItems: 'center', marginTop: espaco.sm, ...sombras.suave },
  encerrado: { flexDirection: 'row', alignItems: 'center', gap: espaco.sm, backgroundColor: cores.superficieAlt, borderRadius: raio.lg, padding: espaco.md, marginTop: espaco.sm, borderWidth: 1, borderColor: cores.borda },
  encerradoTxt: { flex: 1, color: cores.textoMedio, fontSize: fonte.tamanho.sm, lineHeight: 19 },
  txtBranco: { color: cores.branco, fontWeight: fonte.peso.negrito, textAlign: 'center' },
});
