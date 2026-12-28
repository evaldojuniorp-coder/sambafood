// Indique um vizinho (admin): indicações marcadas como suspeitas (ex.: mesmo endereço de quem indicou).
// Aprovar gera o cupom de quem indicou; recusar encerra sem recompensa.
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { supabase } from '../lib/supabase';
import { avisar, confirmar } from '../lib/avisar';
import { cores } from '../lib/tema';

const reais = (v) => `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
const data = (d) => (d ? new Date(d).toLocaleDateString('pt-BR') : '-');
const metodo = (m) => (m === 'pix_online' ? 'Pix pelo app' : m === 'cartao_online' ? 'Cartão pelo app' : 'Na entrega');

export default function IndicacoesSuspeitasAdmin() {
  const [lista, setLista] = useState([]);
  const [ocupado, setOcupado] = useState(null);

  async function carregar() {
    const { data: d, error } = await supabase.rpc('admin_indicacoes_suspeitas');
    if (!error) setLista(d || []);
  }
  useEffect(() => { carregar(); }, []);

  async function decidir(r, aprovar) {
    const ok = await confirmar(
      aprovar ? 'Aprovar indicação?' : 'Recusar indicação?',
      aprovar ? `${r.indicador_nome} vai ganhar o cupom da indicação.` : `${r.indicador_nome} não vai ganhar o cupom desta indicação.`,
      aprovar ? 'Aprovar' : 'Recusar',
    );
    if (!ok) return;
    setOcupado(r.indicado_id);
    const { data: res, error } = await supabase.rpc('admin_decidir_indicacao', { p_indicado: r.indicado_id, p_aprovar: aprovar });
    setOcupado(null);
    if (error) return avisar('Não deu certo', error.message);
    avisar(aprovar ? 'Aprovada' : 'Recusada', aprovar ? `Cupom ${res?.cupom} liberado para ${r.indicador_nome}.` : 'Indicação encerrada sem cupom.');
    carregar();
  }

  return (
    <View style={s.caixa}>
      <View style={s.linhaEntre}>
        <Text style={s.tituloGrande}>Indicações suspeitas{lista.length ? ` • ${lista.length} para decidir` : ''}</Text>
        <TouchableOpacity onPress={carregar}><Text style={{ color: cores.info, fontWeight: '700' }}>Atualizar</Text></TouchableOpacity>
      </View>
      <Text style={s.txt}>O cupom de quem indicou fica parado até você decidir.</Text>
      {lista.length === 0 && <Text style={s.txt}>Nada por aqui.</Text>}
      {lista.map((r) => (
        <View key={r.indicado_id} style={s.card}>
          <Text style={s.titulo}>{r.indicador_nome} indicou {r.indicado_nome}</Text>
          <Text style={[s.txt, { color: cores.alerta, fontWeight: '700' }]}>{r.motivo}</Text>
          {r.pedido_numero ? (
            <Text style={s.txt}>
              Primeiro pedido #{r.pedido_numero} • {reais(r.pedido_total)} • {metodo(r.pedido_metodo)} • entregue em {data(r.pedido_entregue_em)}
              {r.pedido_endereco ? `\nEndereço: ${r.pedido_endereco}` : ''}
            </Text>
          ) : null}
          <View style={s.linha}>
            <TouchableOpacity style={[s.btn, { backgroundColor: cores.sucesso }, ocupado && { opacity: 0.6 }]} disabled={!!ocupado} onPress={() => decidir(r, true)}>
              <Text style={s.btnTxt}>Aprovar</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.btn, { backgroundColor: cores.erro }, ocupado && { opacity: 0.6 }]} disabled={!!ocupado} onPress={() => decidir(r, false)}>
              <Text style={s.btnTxt}>Recusar</Text>
            </TouchableOpacity>
          </View>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  caixa: { marginBottom: 12, padding: 12, borderRadius: 16, backgroundColor: '#FFF', borderWidth: 1, borderColor: cores.borda },
  tituloGrande: { fontSize: 16, fontWeight: '800', color: cores.texto, flexShrink: 1 },
  card: { marginTop: 10, padding: 10, borderRadius: 12, backgroundColor: '#FAFAFB', borderLeftWidth: 5, borderLeftColor: cores.alerta },
  titulo: { fontWeight: '700', color: cores.texto },
  txt: { color: cores.textoMedio, fontSize: 14, marginTop: 6 },
  linha: { flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' },
  linhaEntre: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  btn: { flex: 1, minWidth: 120, paddingVertical: 11, borderRadius: 12, alignItems: 'center', marginTop: 8 },
  btnTxt: { color: '#FFF', fontWeight: '700' },
});
