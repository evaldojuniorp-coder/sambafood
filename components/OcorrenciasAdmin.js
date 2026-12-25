// Ajuda no pedido (admin): decide as ocorrências em análise e vê o histórico de cliente e loja.
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, Image, StyleSheet, Linking } from 'react-native';
import { supabase } from '../lib/supabase';
import { avisar, confirmar } from '../lib/avisar';
import { cores } from '../lib/tema';
import { STATUS, COR_STATUS, textoMotivo, textoResolucao, reais, resolverOcorrencia } from '../lib/ocorrencias';

export default function OcorrenciasAdmin() {
  const [lista, setLista] = useState([]);
  const [aberta, setAberta] = useState(null);
  const [valor, setValor] = useState('');
  const [texto, setTexto] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [filtro, setFiltro] = useState('em_analise');

  async function carregar() {
    const { data, error } = await supabase.rpc('admin_ocorrencias');
    if (!error) setLista(data || []);
  }
  useEffect(() => {
    carregar();
    const canal = supabase.channel(`ocorr-admin-${Date.now()}`).on('postgres_changes',
      { event: '*', schema: 'public', table: 'reclamacoes' }, () => carregar()).subscribe();
    return () => { supabase.removeChannel(canal); };
  }, []);

  async function decidir(r, tipo) {
    const total = Number(r.total_cliente || 0);
    const v = tipo === 'estorno_total' ? total : tipo === 'estorno_parcial' ? Number(String(valor).replace(',', '.')) : 0;
    if (tipo === 'estorno_parcial' && !(v > 0 && v < total)) return avisar('Valor', 'Digite um valor menor que o total do pedido.');
    if (tipo === 'negada' && texto.trim().length < 5) return avisar('Explique', 'Escreva a decisão para o cliente.');
    const msg = { estorno_total: `Estornar ${reais(total)}?`, estorno_parcial: `Estornar ${reais(v)}?`, reenvio: 'Loja reenvia o pedido.', negada: 'Negar o reembolso?' }[tipo];
    if (!(await confirmar('Decisão final', msg + (v > 0 ? (r.pago_online ? ' Sai da conta Mercado Pago da loja.' : ' Vira cupom e sai da carteira da loja.') : ''), 'Confirmar'))) return;
    setOcupado(true);
    try {
      await resolverOcorrencia({ id: r.id, acao: 'decidir', tipo, valor: v, texto });
      avisar('Decidido', 'Cliente e loja foram avisados.');
      setAberta(null); setValor(''); setTexto(''); carregar();
    } catch (e) { avisar('Ops', e.message); } finally { setOcupado(false); }
  }

  const mostrar = lista.filter((r) => filtro === 'todas' || (filtro === 'em_analise' ? r.status === 'em_analise' : r.status !== 'resolvida'));
  const emAnalise = lista.filter((r) => r.status === 'em_analise').length;

  return (
    <View style={s.caixa}>
      <Text style={s.tituloGrande}>🆘 Ajuda no pedido{emAnalise ? ` • ${emAnalise} para decidir` : ''}</Text>
      <View style={s.linha}>
        {[['em_analise', 'Para decidir'], ['abertas', 'Em aberto'], ['todas', 'Todas']].map(([k, t]) => (
          <TouchableOpacity key={k} style={[s.chip, filtro === k && s.chipOn]} onPress={() => setFiltro(k)}>
            <Text style={filtro === k ? { color: '#FFF', fontWeight: '700' } : { color: cores.texto }}>{t}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {mostrar.length === 0 && <Text style={s.txt}>Nada por aqui.</Text>}
      {mostrar.map((r) => (
        <View key={r.id} style={[s.card, { borderLeftColor: COR_STATUS[r.status] || cores.info }]}>
          <TouchableOpacity onPress={() => { setAberta(aberta === r.id ? null : r.id); setValor(''); setTexto(''); }}>
            <View style={s.linhaEntre}>
              <Text style={s.titulo}>{textoMotivo(r.motivo)} • {r.loja_nome}</Text>
              <Text style={[s.selo, { backgroundColor: COR_STATUS[r.status] || cores.info }]}>{STATUS[r.status]}</Text>
            </View>
            <Text style={s.txt}>
              {r.cliente_nome || 'Cliente'} {r.cliente_revisar ? '🚩 REVISAR' : ''} • {reais(r.total_cliente)} • {r.pago_online ? 'app' : 'na entrega'} • {new Date(r.criado_em).toLocaleDateString('pt-BR')}
            </Text>
            {r.escalada_motivo ? <Text style={[s.txt, { color: '#6A1B9A' }]}>Por quê: {r.escalada_motivo}</Text> : null}
          </TouchableOpacity>
          {aberta === r.id && (
            <View>
              <Text style={s.txt}>Histórico do cliente: {r.ocorr_cliente_mes} no mês, {r.ocorr_cliente_total} no total.</Text>
              <Text style={s.txt}>Histórico da loja: {r.ocorr_loja_mes} no mês, {r.ocorr_loja_total} no total.</Text>
              {(r.itens || []).length > 0 && <Text style={s.txt}>Itens: {r.itens.map((i) => `${i.qtd}x ${i.nome}`).join(', ')}</Text>}
              {r.descricao ? <Text style={s.txt}>Cliente: "{r.descricao}"</Text> : null}
              {r.contestacao ? <Text style={s.txt}>Loja contestou: "{r.contestacao}"</Text> : null}
              {r.discordancia ? <Text style={s.txt}>Cliente discordou: "{r.discordancia}"</Text> : null}
              {(r.fotos || []).length > 0 && (
                <View style={s.linha}>{r.fotos.map((u) => (
                  <TouchableOpacity key={u} onPress={() => Linking.openURL(u)}><Image source={{ uri: u }} style={s.foto} /></TouchableOpacity>
                ))}</View>
              )}
              {r.status === 'resolvida' ? <Text style={s.txt}>{textoResolucao(r)}</Text> : (
                <View>
                  <TextInput style={s.input} placeholder="Explicação para o cliente e a loja" value={texto} onChangeText={setTexto} maxLength={500} multiline />
                  <View style={s.linha}>
                    <TouchableOpacity disabled={ocupado} style={[s.btn, { backgroundColor: cores.sucessoEscuro }]} onPress={() => decidir(r, 'estorno_total')}><Text style={s.btnTxt}>Estorno total</Text></TouchableOpacity>
                    <TouchableOpacity disabled={ocupado} style={[s.btn, { backgroundColor: cores.info }]} onPress={() => decidir(r, 'reenvio')}><Text style={s.btnTxt}>Reenvio</Text></TouchableOpacity>
                  </View>
                  <View style={s.linha}>
                    <TextInput style={[s.input, { flex: 1, marginTop: 0 }]} placeholder="Valor parcial (R$)" keyboardType="decimal-pad" value={valor} onChangeText={setValor} />
                    <TouchableOpacity disabled={ocupado} style={[s.btn, { backgroundColor: '#00897B', marginTop: 0 }]} onPress={() => decidir(r, 'estorno_parcial')}><Text style={s.btnTxt}>Estorno parcial</Text></TouchableOpacity>
                  </View>
                  <TouchableOpacity disabled={ocupado} style={[s.btn, { backgroundColor: cores.erro }]} onPress={() => decidir(r, 'negada')}><Text style={s.btnTxt}>Negar</Text></TouchableOpacity>
                </View>
              )}
            </View>
          )}
        </View>
      ))}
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
  chip: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: cores.borda },
  chipOn: { backgroundColor: cores.escuro, borderColor: cores.escuro },
  btn: { flex: 1, minWidth: 120, paddingVertical: 11, borderRadius: 12, alignItems: 'center', marginTop: 8 },
  btnTxt: { color: '#FFF', fontWeight: '700' },
  input: { backgroundColor: '#FFF', borderWidth: 1, borderColor: cores.borda, borderRadius: 12, padding: 10, marginTop: 8, minHeight: 44 },
  foto: { width: 70, height: 70, borderRadius: 10 },
});
