import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { supabase } from '../lib/supabase';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { avisar, confirmar } from '../lib/avisar';

// Planos Bairro e Parceiro (v19).
// - Com loja: mostra o plano atual, a troca agendada e deixa escolher (1 vez por mês, vale no mês seguinte).
// - Sem loja (cadastro): só escolhe; quem salva é o cadastro (prop onEscolher).
const fmt = (v) => Number(v || 0).toFixed(2).replace('.', ',');
const pct = (v) => String(Number(v || 0)).replace('.', ',');

export function textoPlano(p) {
  if (!p) return '';
  return Number(p.preco) > 0
    ? `R$ ${fmt(p.preco)}/mês + ${pct(p.comissao)}% por pedido entregue`
    : `Sem mensalidade, ${pct(p.comissao)}% por pedido entregue`;
}

export default function PlanoLoja({ loja, escolhido, onEscolher, onAtualizar }) {
  const [planos, setPlanos] = useState([]);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    supabase.from('planos').select('*').eq('ativo', true).order('ordem').then(({ data }) => setPlanos(data || []));
  }, []);

  if (!planos.length) return null;

  const atual = loja ? planos.find((p) => p.id === loja.plano_id) : null;
  const proximo = loja?.plano_proximo ? planos.find((p) => p.id === loja.plano_proximo) : null;
  const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 7); // AAAA-MM em Brasília
  const trocouEsteMes = !!loja?.plano_trocado_em && String(loja.plano_trocado_em).slice(0, 7) === hoje;
  const selecionado = loja ? (proximo || atual)?.id : escolhido || 'bairro';
  const temTroca = !!(loja && proximo && proximo.id !== loja.plano_id);
  const [ano, mes] = hoje.split('-').map(Number);
  const dia1 = '01/' + String(mes === 12 ? 1 : mes + 1).padStart(2, '0');
  const ultimoDia = String(new Date(Date.UTC(ano, mes, 0)).getUTCDate()).padStart(2, '0') + '/' + String(mes).padStart(2, '0');

  async function escolher(p) {
    if (!loja) return onEscolher && onEscolher(p.id);
    if (p.id === selecionado) return;
    if (trocouEsteMes) return avisar('Plano', 'Você já mudou de plano este mês. Dá para mudar de novo a partir do dia 1.');
    const voltar = p.id === loja.plano_id;
    const ok = await confirmar(
      voltar ? `Continuar no ${p.nome}?` : `Mudar para o ${p.nome}?`,
      voltar
        ? 'A troca agendada é cancelada e você continua no plano atual.'
        : `${textoPlano(p)}. A troca vale a partir do dia 1 do próximo mês. Depois de confirmar, só dá para mudar de novo no mês que vem.`,
      'Confirmar'
    );
    if (!ok) return;
    setSalvando(true);
    const { error } = await supabase.rpc('escolher_plano', { p_plano: p.id });
    setSalvando(false);
    if (error) return avisar('Não foi possível mudar', error.message);
    avisar('Pronto!', voltar ? `Você continua no ${p.nome}.` : `Até o fim do mês você segue no ${atual ? atual.nome : 'plano atual'}. A partir do dia 1, seu plano será o ${p.nome}.`);
    onAtualizar && onAtualizar();
  }

  return (
    <View style={st.card}>
      <Text style={st.titulo}>{loja ? 'Seu plano SambaFood' : 'Escolha seu plano'}</Text>
      {atual && <Text style={st.plano}>Plano {atual.nome}: {textoPlano(atual)}</Text>}
      {proximo && proximo.id !== loja?.plano_id && (
        <Text style={[st.txt, { color: '#F57C00', fontWeight: 'bold' }]}>A partir do dia 1: plano {proximo.nome}.</Text>
      )}
      {planos.map((p) => {
        const marcado = p.id === selecionado;
        return (
          <TouchableOpacity key={p.id} style={[st.opcao, marcado && st.opcaoMarcada]} onPress={() => escolher(p)} disabled={salvando}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <Text style={[st.opNome, marcado && { color: cores.primaria }]}>{marcado ? '● ' : '○ '}{p.nome}</Text>
              {loja && p.id === loja.plano_id ? (
                <Text style={[st.selo, { backgroundColor: '#E8F5E9', color: '#2E7D32' }]}>{temTroca ? 'Atual, até ' + ultimoDia : 'Plano atual'}</Text>
              ) : null}
              {temTroca && p.id === proximo.id ? (
                <Text style={[st.selo, { backgroundColor: '#FFF3E0', color: '#E65100' }]}>{'A partir de ' + dia1}</Text>
              ) : null}
            </View>
            <Text style={st.txt}>{textoPlano(p)}</Text>
          </TouchableOpacity>
        );
      })}
      {salvando && <ActivityIndicator style={{ marginTop: 8 }} />}
      <Text style={[st.txt, { marginTop: 8, fontSize: 12 }]}>
        {loja
          ? (trocouEsteMes ? 'Você já mudou de plano este mês. Nova troca a partir do dia 1.' : 'Pode trocar 1 vez por mês. A troca vale a partir do dia 1 do mês seguinte.')
          : 'Você pode trocar depois, 1 vez por mês.'}
      </Text>
    </View>
  );
}

const st = StyleSheet.create({
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg - 2, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave, borderLeftWidth: 4, borderLeftColor: cores.sucesso },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: 4 },
  plano: { fontSize: fonte.tamanho.base, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: 4 },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, lineHeight: 20 },
  opcao: { borderWidth: 1.5, borderColor: cores.borda, borderRadius: raio.md, padding: espaco.md, marginTop: espaco.sm, backgroundColor: cores.superficie },
  opcaoMarcada: { borderColor: cores.primaria, backgroundColor: cores.primariaClara },
  selo: { fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden', marginBottom: 2 },
  opNome: { fontSize: fonte.tamanho.base + 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: 2 },
});
