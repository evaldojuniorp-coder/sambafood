// Conversa do pedido dentro do app.
// quem: 'cliente' | 'loja' (com conta) ou 'entregador' (entra pelo link, usa o token).
// Ninguém vê telefone aqui: é só mensagem.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { supabase } from '../lib/supabase';
import { avisar } from '../lib/avisar';

const NOME = { cliente: 'Cliente', loja: 'Loja', entregador: 'Motoboy' };

export default function ChatPedido({ pedidoId, quem, token, titulo, onVoltar, fechado = false }) {
  const [mensagens, setMensagens] = useState(null);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const ativo = useRef(true);

  useEffect(() => {
    ativo.current = true;
    carregar();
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
      if (canal) supabase.removeChannel(canal);
    };
  }, [pedidoId, token]);

  async function carregar() {
    const res = quem === 'entregador'
      ? await supabase.rpc('entregador_mensagens', { p_token: String(token) })
      : await supabase.from('mensagens_pedido').select('id, autor_tipo, texto, criado_em').eq('pedido_id', pedidoId).order('criado_em');
    if (ativo.current && !res.error) setMensagens(res.data || []);
  }

  async function enviar() {
    const t = texto.trim();
    if (!t) return;
    setEnviando(true);
    let erro = null;
    if (quem === 'entregador') {
      const { data, error } = await supabase.rpc('entregador_enviar_mensagem', { p_token: String(token), p_texto: t });
      erro = error || (!data ? 'fechado' : null);
    } else {
      const { error } = await supabase.from('mensagens_pedido').insert({ pedido_id: pedidoId, autor_tipo: quem, texto: t });
      erro = error;
    }
    setEnviando(false);
    if (erro) return avisar('Não foi possível enviar', erro === 'fechado' ? 'Este pedido já foi finalizado.' : 'Verifique sua internet e tente de novo.');
    setTexto('');
    carregar();
  }

  return (
    <View>
      {onVoltar && (
        <TouchableOpacity onPress={onVoltar} style={{ marginBottom: 10 }}>
          <Text style={{ color: '#EA1D2C', fontWeight: 'bold' }}>← Voltar</Text>
        </TouchableOpacity>
      )}
      {titulo ? <Text style={s.titulo}>{titulo}</Text> : null}

      {mensagens === null && <ActivityIndicator style={{ marginTop: 20 }} color="#EA1D2C" />}
      {mensagens !== null && mensagens.length === 0 && (
        <Text style={s.vazio}>Nenhuma mensagem ainda. Escreva abaixo.</Text>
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

      {!fechado && (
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
  titulo: { fontSize: 16, fontWeight: 'bold', color: '#222', marginBottom: 8 },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 12, marginTop: 8, elevation: 2, alignSelf: 'stretch' },
  vazio: { textAlign: 'center', color: '#777', marginVertical: 12 },
  balao: { padding: 12, borderRadius: 12, marginBottom: 8, maxWidth: '85%' },
  balaoMeu: { backgroundColor: '#FFE5E7', alignSelf: 'flex-end' },
  balaoOutro: { backgroundColor: '#FFF', alignSelf: 'flex-start' },
  balaoMoto: { backgroundColor: '#FFF8E1' },
  autor: { fontWeight: 'bold', fontSize: 12, color: '#444' },
  msg: { fontSize: 15, color: '#222', marginTop: 2 },
  hora: { fontSize: 11, color: '#888', marginTop: 4, textAlign: 'right' },
  input: { backgroundColor: '#F2F2F2', borderRadius: 8, padding: 12, minHeight: 50, fontSize: 15 },
  btn: { backgroundColor: '#EA1D2C', padding: 13, borderRadius: 10, alignItems: 'center', marginTop: 8 },
  txtBranco: { color: '#FFF', fontWeight: 'bold', textAlign: 'center' },
});
