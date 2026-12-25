// Ajuda no pedido (loja): ver ocorrências, aceitar (estorno total/parcial ou reenvio) ou contestar.
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, Image, StyleSheet, Linking } from 'react-native';
import { supabase } from '../lib/supabase';
import { avisar, confirmar } from '../lib/avisar';
import { cores } from '../lib/tema';
import { STATUS, COR_STATUS, textoMotivo, textoResolucao, reais, resolverOcorrencia } from '../lib/ocorrencias';

export default function OcorrenciasLoja({ loja }) {
  const [lista, setLista] = useState([]);
  const [aberta, setAberta] = useState(null);
  const [valor, setValor] = useState('');
  const [texto, setTexto] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [verTodas, setVerTodas] = useState(false);

  async function carregar() {
    if (!loja?.id) return;
    await supabase.rpc('verificar_prazos_ocorrencias');
    const desde = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
    const { data } = await supabase.from('reclamacoes')
      .select('*, pedidos(id, total_cliente, metodo_pagamento, pago_online, criado_em, pedido_itens(nome_produto, quantidade))')
      .eq('loja_id', loja.id).not('motivo', 'is', null).gte('criado_em', desde)
      .order('criado_em', { ascending: false });
    setLista(data || []);
  }

  useEffect(() => {
    carregar();
    if (!loja?.id) return;
    const canal = supabase.channel(`ocorr-loja-${Date.now()}`).on('postgres_changes',
      { event: '*', schema: 'public', table: 'reclamacoes', filter: `loja_id=eq.${loja.id}` }, () => carregar()).subscribe();
    return () => { supabase.removeChannel(canal); };
  }, [loja?.id]);

  async function abrir(r) {
    setAberta(aberta === r.id ? null : r.id); setValor(''); setTexto('');
    if (r.status === 'aberta') { await supabase.rpc('loja_viu_ocorrencia', { p_id: r.id }); carregar(); }
  }

  async function aceitar(r, tipo) {
    const total = Number(r.pedidos?.total_cliente || 0);
    const v = tipo === 'estorno_total' ? total : Number(String(valor).replace(',', '.'));
    if (tipo === 'estorno_parcial' && !(v > 0 && v < total)) return avisar('Valor', `Digite um valor entre R$ 0,01 e ${reais(total - 0.01)}.`);
    const como = r.pedidos?.pago_online ? 'sai da sua conta do Mercado Pago' : 'vira cupom para o cliente e sai da sua carteira';
    const pergunta = tipo === 'reenvio' ? 'Você vai reenviar o pedido ao cliente, sem custo para ele.' : `Devolver ${reais(v)} ao cliente? O valor ${como}.`;
    if (!(await confirmar('Confirmar solução', pergunta, 'Confirmar'))) return;
    setOcupado(true);
    try {
      await resolverOcorrencia({ id: r.id, acao: 'aceitar', tipo, valor: v, texto });
      avisar('Resolvido', 'O cliente já foi avisado.');
      setAberta(null); carregar();
    } catch (e) { avisar('Ops', e.message); } finally { setOcupado(false); }
  }

  async function contestar(r) {
    if (texto.trim().length < 5) return avisar('Explique', 'Escreva por que você contesta. O SambaFood vai analisar.');
    setOcupado(true);
    const { error } = await supabase.rpc('contestar_ocorrencia', { p_id: r.id, p_texto: texto });
    setOcupado(false);
    if (error) return avisar('Ops', error.message);
    avisar('Enviado ao SambaFood', 'O admin vai analisar e decidir.');
    setAberta(null); carregar();
  }

  const pendentes = lista.filter((r) => ['aberta', 'com_loja'].includes(r.status));
  const mostrar = verTodas ? lista : pendentes;
  if (lista.length === 0) return null;

  return (
    <View style={s.caixa}>
      <View style={s.linhaEntre}>
        <Text style={s.tituloGrande}>🆘 Ajuda no pedido{pendentes.length ? ` (${pendentes.length})` : ''}</Text>
        <TouchableOpacity onPress={() => setVerTodas(!verTodas)}><Text style={s.link}>{verTodas ? 'Só pendentes' : 'Ver todas (7 dias)'}</Text></TouchableOpacity>
      </View>
      {mostrar.length === 0 && <Text style={s.txt}>Nenhuma ocorrência esperando você.</Text>}
      {mostrar.map((r) => {
        const pend = ['aberta', 'com_loja'].includes(r.status);
        return (
          <View key={r.id} style={[s.card, { borderLeftColor: COR_STATUS[r.status] || cores.info }]}>
            <TouchableOpacity onPress={() => abrir(r)}>
              <View style={s.linhaEntre}>
                <Text style={s.titulo}>#{r.pedido_id.slice(0, 6).toUpperCase()} • {textoMotivo(r.motivo)}</Text>
                <Text style={[s.selo, { backgroundColor: COR_STATUS[r.status] || cores.info }]}>{STATUS[r.status]}</Text>
              </View>
              {pend && <Text style={[s.txt, { color: cores.erro, fontWeight: '700' }]}>Responda até {new Date(r.prazo_loja).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Depois disso vai para o SambaFood.</Text>}
            </TouchableOpacity>
            {aberta === r.id && (
              <View>
                <Text style={s.txt}>Total do pedido: {reais(r.pedidos?.total_cliente)} • {r.pedidos?.pago_online ? 'pago no app' : 'pago na entrega'}</Text>
                {(r.itens || []).length > 0 && <Text style={s.txt}>Itens: {r.itens.map((i) => `${i.qtd}x ${i.nome}`).join(', ')}</Text>}
                {r.descricao ? <Text style={s.txt}>Cliente: "{r.descricao}"</Text> : null}
                {(r.fotos || []).length > 0 && (
                  <View style={s.linha}>{r.fotos.map((u) => (
                    <TouchableOpacity key={u} onPress={() => Linking.openURL(u)}><Image source={{ uri: u }} style={s.foto} /></TouchableOpacity>
                  ))}</View>
                )}
                {r.contestacao ? <Text style={s.txt}>Sua contestação: "{r.contestacao}"</Text> : null}
                {r.status === 'resolvida' && <Text style={s.txt}>{textoResolucao(r)}</Text>}
                {pend && (
                  <View>
                    <TextInput style={s.input} placeholder="Mensagem ao cliente / motivo da contestação" value={texto} onChangeText={setTexto} maxLength={500} multiline />
                    <View style={s.linha}>
                      <TouchableOpacity disabled={ocupado} style={[s.btn, { backgroundColor: cores.sucessoEscuro }]} onPress={() => aceitar(r, 'estorno_total')}><Text style={s.btnTxt}>Estorno total</Text></TouchableOpacity>
                      <TouchableOpacity disabled={ocupado} style={[s.btn, { backgroundColor: cores.info }]} onPress={() => aceitar(r, 'reenvio')}><Text style={s.btnTxt}>Reenviar pedido</Text></TouchableOpacity>
                    </View>
                    <View style={s.linha}>
                      <TextInput style={[s.input, { flex: 1, marginTop: 0 }]} placeholder="Valor parcial (R$)" keyboardType="decimal-pad" value={valor} onChangeText={setValor} />
                      <TouchableOpacity disabled={ocupado} style={[s.btn, { backgroundColor: '#00897B', marginTop: 0 }]} onPress={() => aceitar(r, 'estorno_parcial')}><Text style={s.btnTxt}>Estorno parcial</Text></TouchableOpacity>
                    </View>
                    <TouchableOpacity disabled={ocupado} style={[s.btn, { backgroundColor: cores.erro }]} onPress={() => contestar(r)}><Text style={s.btnTxt}>Contestar</Text></TouchableOpacity>
                  </View>
                )}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  caixa: { marginBottom: 12, padding: 12, borderRadius: 16, backgroundColor: '#FFF', borderWidth: 1, borderColor: cores.borda },
  tituloGrande: { fontSize: 16, fontWeight: '800', color: cores.texto },
  card: { marginTop: 10, padding: 10, borderRadius: 12, backgroundColor: '#FAFAFB', borderLeftWidth: 5 },
  titulo: { fontWeight: '700', color: cores.texto, flexShrink: 1 },
  txt: { color: cores.textoMedio, fontSize: 14, marginTop: 6 },
  linha: { flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' },
  linhaEntre: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  selo: { color: '#FFF', fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  btn: { flex: 1, minWidth: 120, paddingVertical: 11, borderRadius: 12, alignItems: 'center', marginTop: 8 },
  btnTxt: { color: '#FFF', fontWeight: '700' },
  input: { backgroundColor: '#FFF', borderWidth: 1, borderColor: cores.borda, borderRadius: 12, padding: 10, marginTop: 8, minHeight: 44 },
  foto: { width: 70, height: 70, borderRadius: 10 },
  link: { color: cores.info, fontWeight: '700' },
});
