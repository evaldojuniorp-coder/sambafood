// "Lida" das conversas do pedido.
// Guarda até quando cada conversa foi lida: no banco (v30, vale em todos os aparelhos da mesma conta)
// e também neste aparelho (AsyncStorage), para funcionar mesmo antes do SQL v30 ser aplicado.
// A marca é sempre o horário (do servidor) da última mensagem vista, então o relógio do aparelho não importa.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

const chave = (uid) => `chat_lido_${uid || 'anon'}`;
let bancoSemTabela = false; // v30 ainda não aplicado: para de tentar nesta sessão

async function lerLocal(uid) {
  try { return JSON.parse((await AsyncStorage.getItem(chave(uid))) || '{}') || {}; } catch (e) { return {}; }
}

const maior = (a, b) => (!a ? b : !b ? a : new Date(a) >= new Date(b) ? a : b);

// Devolve { pedido_id: iso_lido_em } juntando banco e aparelho (vale o mais recente)
export async function lerLeituras(uid, pedidoIds) {
  const local = await lerLocal(uid);
  const mapa = {};
  (pedidoIds || []).forEach((id) => { if (local[id]) mapa[id] = local[id]; });
  if (!bancoSemTabela && pedidoIds && pedidoIds.length) {
    try {
      const { data, error } = await supabase.from('conversas_lidas').select('pedido_id, lido_em').in('pedido_id', pedidoIds);
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205' || /conversas_lidas/.test(error.message || '')) bancoSemTabela = true;
      } else {
        (data || []).forEach((r) => { mapa[r.pedido_id] = maior(mapa[r.pedido_id], r.lido_em); });
      }
    } catch (e) { /* sem banco: fica só o do aparelho */ }
  }
  return mapa;
}

// Marca a conversa como lida até a mensagem de horário "ateIso"
export async function marcarLida(uid, pedidoId, ateIso) {
  if (!pedidoId || !ateIso) return;
  try {
    const local = await lerLocal(uid);
    if (local[pedidoId] && new Date(local[pedidoId]) >= new Date(ateIso)) return; // já estava lida
    local[pedidoId] = ateIso;
    // guarda só as 200 mais recentes para não crescer sem fim
    const ordenado = Object.entries(local).sort((a, b) => new Date(b[1]) - new Date(a[1])).slice(0, 200);
    await AsyncStorage.setItem(chave(uid), JSON.stringify(Object.fromEntries(ordenado)));
  } catch (e) { /* ok */ }
  if (bancoSemTabela) return;
  try {
    const { error } = await supabase.rpc('marcar_conversa_lida', { p_pedido: pedidoId, p_ate: ateIso });
    if (error && (error.code === 'PGRST202' || error.code === '42883' || error.code === '42P01')) bancoSemTabela = true;
  } catch (e) { /* ok */ }
}

// Quantas mensagens dos outros chegaram depois da leitura (ou da última resposta de "quem")
export function contarNaoLidas(mensagens, quem, lidoEm) {
  const msgs = mensagens || [];
  let corte = lidoEm ? new Date(lidoEm).getTime() : 0;
  msgs.forEach((m) => { if (m.autor_tipo === quem) corte = Math.max(corte, new Date(m.criado_em).getTime()); });
  return msgs.filter((m) => m.autor_tipo !== quem && new Date(m.criado_em).getTime() > corte).length;
}
