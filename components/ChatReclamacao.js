// Conversa de reclamação de um pedido (usada pelo cliente, pela loja e pelo admin)
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { supabase } from '../lib/supabase';
import { avisar, confirmar } from '../lib/avisar';
import { abrirWhatsApp, abrirEmailSuporte, EMAIL_SUPORTE } from '../lib/contato';

const STATUS = {
  aberta: 'Em conversa com a loja',
  com_admin: 'Com o suporte do SambaFood',
  resolvida: 'Resolvida',
};
const NOME_AUTOR = { cliente: 'Cliente', loja: 'Loja', admin: 'Suporte SambaFood' };

export default function ChatReclamacao({ reclamacaoId, quem, onVoltar }) {
  // quem: 'cliente' | 'loja' | 'admin'
  const [recl, setRecl] = useState(null);
  const [mensagens, setMensagens] = useState([]);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    carregar();
    const canal = supabase.channel(`recl-${reclamacaoId}-${Date.now()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensagens_reclamacao', filter: `reclamacao_id=eq.${reclamacaoId}` }, carregar)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'reclamacoes', filter: `id=eq.${reclamacaoId}` }, carregar)
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, [reclamacaoId]);

  async function carregar() {
    const { data: r } = await supabase.from('reclamacoes').select('*, lojas(nome, whatsapp), pedidos(total_cliente, criado_em)').eq('id', reclamacaoId).single();
    if (r) setRecl(r);
    const { data: m } = await supabase.from('mensagens_reclamacao').select('*').eq('reclamacao_id', reclamacaoId).order('criado_em');
    if (m) setMensagens(m);
  }

  async function enviar() {
    if (!texto.trim()) return avisar('Mensagem vazia', 'Escreva sua mensagem antes de enviar.');
    setEnviando(true);
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from('mensagens_reclamacao').insert({
      reclamacao_id: reclamacaoId, autor_id: user.id, autor_tipo: quem, texto: texto.trim(),
    });
    setEnviando(false);
    if (error) return avisar('Não foi possível enviar', 'Verifique sua internet e tente de novo.');
    setTexto('');
    carregar();
  }

  async function mudarStatus(status) {
    const { error } = await supabase.from('reclamacoes').update({ status, atualizado_em: new Date().toISOString() }).eq('id', reclamacaoId);
    if (error) return avisar('Erro', 'Não foi possível atualizar. Tente de novo.');
    if (status === 'com_admin') avisar('Enviado ao suporte', 'O SambaFood vai analisar e responder aqui mesmo nesta conversa.');
    if (status === 'resolvida') avisar('Que bom!', 'Reclamação marcada como resolvida.');
    carregar();
  }

  if (!recl) return <ActivityIndicator style={{ marginTop: 30 }} color="#EA1D2C" />;

  const lojaJaRespondeu = mensagens.some((m) => m.autor_tipo !== 'cliente');
  const fechada = recl.status === 'resolvida';

  return (
    <View>
      <TouchableOpacity onPress={onVoltar} style={{ marginBottom: 10 }}>
        <Text style={{ color: '#EA1D2C', fontWeight: 'bold' }}>← Voltar</Text>
      </TouchableOpacity>
      <View style={s.card}>
        <Text style={s.titulo}>Reclamação • {recl.lojas?.nome}</Text>
        <Text style={s.txt}>Pedido #{recl.pedido_id.slice(0, 6).toUpperCase()} • R$ {Number(recl.pedidos?.total_cliente || 0).toFixed(2)}</Text>
        <Text style={[s.status, fechada && { backgroundColor: '#E8F5E9', color: '#2E7D32' }]}>{STATUS[recl.status]}</Text>
      </View>

      {mensagens.length === 0 && <Text style={s.vazio}>Conte o que aconteceu com o pedido.</Text>}
      {mensagens.map((m) => {
        const minha = m.autor_tipo === quem;
        return (
          <View key={m.id} style={[s.balao, minha ? s.balaoMeu : s.balaoOutro, m.autor_tipo === 'admin' && s.balaoAdmin]}>
            <Text style={s.autor}>{minha ? 'Você' : NOME_AUTOR[m.autor_tipo]}</Text>
            <Text style={s.msg}>{m.texto}</Text>
            <Text style={s.hora}>{new Date(m.criado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</Text>
          </View>
        );
      })}

      {!fechada && (
        <View style={s.card}>
          <TextInput style={s.input} placeholder="Escreva sua mensagem..." value={texto} onChangeText={setTexto} multiline />
          <TouchableOpacity style={[s.btn, enviando && { opacity: 0.6 }]} onPress={enviar} disabled={enviando}>
            <Text style={s.txtBranco}>Enviar</Text>
          </TouchableOpacity>
        </View>
      )}

      {quem === 'cliente' && !fechada && lojaJaRespondeu && (
        <View style={s.card}>
          <Text style={s.titulo}>Seu problema foi resolvido?</Text>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
            <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: '#2E7D32' }]} onPress={() => mudarStatus('resolvida')}>
              <Text style={s.txtBranco}>Sim, resolvido</Text>
            </TouchableOpacity>
            {recl.status !== 'com_admin' && (
              <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: '#333' }]} onPress={async () => {
                if (await confirmar('Chamar o suporte do SambaFood?', 'Vamos analisar a conversa e responder aqui.', 'Chamar suporte')) mudarStatus('com_admin');
              }}>
                <Text style={s.txtBranco}>Não, falar com o SambaFood</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}

      {quem === 'cliente' && (
        <View style={s.card}>
          <Text style={s.titulo}>Outras formas de contato</Text>
          {recl.lojas?.whatsapp ? (
            <TouchableOpacity style={[s.btn, { backgroundColor: '#25D366' }]} onPress={() => abrirWhatsApp(recl.lojas.whatsapp, `Olá! Sobre o meu pedido #${recl.pedido_id.slice(0, 6).toUpperCase()} no SambaFood.`)}>
              <Text style={s.txtBranco}>Falar com o dono da loja no WhatsApp</Text>
            </TouchableOpacity>
          ) : (
            <Text style={s.txt}>Esta loja ainda não cadastrou WhatsApp. Use a conversa acima.</Text>
          )}
          <Text style={[s.txt, { marginTop: 12 }]}>Teve um problema e não conseguiu resolver com a loja? Fale com o criador do SambaFood: {EMAIL_SUPORTE}</Text>
          <TouchableOpacity style={[s.btn, { backgroundColor: '#333' }]} onPress={() => abrirEmailSuporte(`Reclamação - Pedido #${recl.pedido_id.slice(0, 6).toUpperCase()}`, `Loja: ${recl.lojas?.nome || ''}\nO que aconteceu: `)}>
            <Text style={s.txtBranco}>✉️ Escrever para o SambaFood</Text>
          </TouchableOpacity>
        </View>
      )}

      {quem === 'admin' && !fechada && (
        <TouchableOpacity style={[s.btn, { backgroundColor: '#2E7D32' }]} onPress={() => mudarStatus('resolvida')}>
          <Text style={s.txtBranco}>Marcar como resolvida</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 16, marginBottom: 12, elevation: 2 },
  titulo: { fontSize: 16, fontWeight: 'bold', color: '#222' },
  txt: { color: '#555', fontSize: 14, marginTop: 4 },
  status: { alignSelf: 'flex-start', marginTop: 8, backgroundColor: '#FFF3E0', color: '#E65100', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, fontWeight: 'bold', fontSize: 12 },
  vazio: { textAlign: 'center', color: '#777', marginVertical: 12 },
  balao: { padding: 12, borderRadius: 12, marginBottom: 8, maxWidth: '85%' },
  balaoMeu: { backgroundColor: '#FFE5E7', alignSelf: 'flex-end' },
  balaoOutro: { backgroundColor: '#FFF', alignSelf: 'flex-start' },
  balaoAdmin: { backgroundColor: '#E3F2FD' },
  autor: { fontWeight: 'bold', fontSize: 12, color: '#444' },
  msg: { fontSize: 15, color: '#222', marginTop: 2 },
  hora: { fontSize: 11, color: '#888', marginTop: 4, textAlign: 'right' },
  input: { backgroundColor: '#F2F2F2', borderRadius: 8, padding: 12, minHeight: 60, fontSize: 15 },
  btn: { backgroundColor: '#EA1D2C', padding: 13, borderRadius: 10, alignItems: 'center', marginTop: 8 },
  txtBranco: { color: '#FFF', fontWeight: 'bold', textAlign: 'center' },
});
