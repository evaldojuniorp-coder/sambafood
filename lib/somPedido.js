import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

// Alerta sonoro de pedido esperando aceite.
// Web: bipes pelo próprio navegador (AudioContext; se não houver, <audio> HTML5 gerado na hora).
// Celular: aviso local com som no canal "pedidos" (mesmo canal do push do servidor),
// mais lembretes agendados que tocam até o pedido ser aceite, mesmo com o app em segundo plano.

// ---------------- Web ----------------
let ctx = null;
let audioUrl = null;

// WAV curto (bip-bip) montado em memória: fallback quando não há AudioContext
function urlBipeWav() {
  if (audioUrl) return audioUrl;
  const taxa = 22050;
  const trechos = [[990, 0.25], [0, 0.1], [990, 0.25], [0, 0.1], [1320, 0.3]];
  const total = Math.floor(trechos.reduce((a, [, d]) => a + d, 0) * taxa);
  const buf = new ArrayBuffer(44 + total * 2);
  const v = new DataView(buf);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + total * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, taxa, true); v.setUint32(28, taxa * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, total * 2, true);
  let n = 0;
  trechos.forEach(([f, d]) => {
    const amostras = Math.floor(d * taxa);
    for (let i = 0; i < amostras && n < total; i++, n++) {
      const s = f ? (Math.sin((2 * Math.PI * f * i) / taxa) > 0 ? 0.35 : -0.35) : 0;
      v.setInt16(44 + n * 2, s * 32767, true);
    }
  });
  audioUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  return audioUrl;
}

function tocarHtml5() {
  try {
    const a = new window.Audio(urlBipeWav());
    a.volume = 1;
    const p = a.play();
    if (p && p.catch) p.catch(() => {});
    setTimeout(() => { try { new window.Audio(urlBipeWav()).play().catch(() => {}); } catch (e) { /* nada */ } }, 1400);
  } catch (e) { /* sem som no navegador: segue sem travar */ }
}

function bipesWeb() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { tocarHtml5(); return; }
    ctx = ctx || new AC();
    if (ctx.state === 'suspended') ctx.resume();
    if (ctx.state !== 'running') { tocarHtml5(); return; } // ainda bloqueado: tenta o <audio>
    const t0 = ctx.currentTime;
    [0, 0.35, 0.7, 1.4, 1.75, 2.1].forEach((d, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'square';
      o.frequency.value = i % 3 === 2 ? 1320 : 990;
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(0.35, t0 + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.28);
      o.connect(g); g.connect(ctx.destination);
      o.start(t0 + d); o.stop(t0 + d + 0.3);
    });
  } catch (e) {
    tocarHtml5();
  }
}

// O navegador só libera som depois de um toque na tela: chame isto num toque.
export function liberarSomWeb() {
  if (Platform.OS !== 'web') return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = ctx || new AC();
    if (ctx.state === 'suspended') ctx.resume();
  } catch (e) { /* nada */ }
}

// Web: o som já está liberado? (o navegador bloqueia até o primeiro toque na página)
export function somWebPronto() {
  if (Platform.OS !== 'web') return true;
  return !!ctx && ctx.state === 'running';
}

// Toque no botão "Ativar som": libera e toca um bipe de teste
export function testarSomWeb() {
  if (Platform.OS !== 'web') return;
  bipesWeb();
}

// ---------------- Celular ----------------
const LEMBRETES_MIN = [2, 4, 6]; // depois da chegada; o pedido cancela sozinho em 8 min
const agendados = {}; // pedido_id -> [ids das notificações locais]
let ultimoPushPedido = 0;
let iniciado = false;

// Guarda quando o push "Pedido novo" do servidor chegou, para não tocar duas vezes
if (Platform.OS !== 'web') {
  try {
    Notifications.addNotificationReceivedListener((n) => {
      const titulo = n?.request?.content?.title || '';
      if (/pedido novo/i.test(titulo)) ultimoPushPedido = Date.now();
    });
  } catch (e) { /* nada */ }
}

const conteudo = (qtd) => ({
  title: qtd > 1 ? `${qtd} pedidos esperando aceite` : 'Pedido esperando aceite',
  body: 'Abra a aba Pedidos e aceite. Sem aceite em 8 minutos, o pedido é cancelado.',
  sound: 'default',
  priority: 'max',
});

async function avisoAgora(qtd) {
  try {
    await Notifications.scheduleNotificationAsync({
      content: conteudo(qtd),
      trigger: Platform.OS === 'android' ? { channelId: 'pedidos' } : null,
    });
  } catch (e) {
    // aviso é extra: nunca trava a tela da loja
  }
}

// Toca o alerta agora (web: bipes; celular: aviso local com som)
export async function tocarAlertaPedido(qtd) {
  if (Platform.OS === 'web') { bipesWeb(); return; }
  await avisoAgora(qtd);
}

// Celular: recebe a lista de pedidos pendentes (com recebido_em/criado_em).
// - pedido novo com a tela aberta: toca na hora se o push do servidor não tocou;
// - agenda lembretes com som em 2, 4 e 6 min (tocam com o app em segundo plano);
// - pedido aceito/recusado/cancelado: cancela os lembretes dele.
let fila = Promise.resolve();
export function acompanharPendentes(pendentes, opcoes = {}) {
  if (Platform.OS === 'web') return Promise.resolve();
  // Uma chamada por vez: evita agendar o mesmo lembrete duas vezes
  fila = fila.then(() => acompanhar(pendentes, opcoes)).catch(() => {});
  return fila;
}

async function acompanhar(pendentes, { novos = [] } = {}) {
  if (!iniciado) {
    // Lembretes que sobraram de uma vez anterior do app (só o alerta de pedido agenda avisos)
    iniciado = true;
    try { await Notifications.cancelAllScheduledNotificationsAsync(); } catch (e) { /* nada */ }
  }
  const ids = new Set(pendentes.map((p) => p.id));
  // Saiu da lista: cancela os lembretes
  await Promise.all(Object.keys(agendados).filter((id) => !ids.has(id)).map(async (id) => {
    const lista = agendados[id] || [];
    delete agendados[id];
    await Promise.all(lista.map((n) => Notifications.cancelScheduledNotificationAsync(n).catch(() => {})));
  }));
  // Pedido novo: agenda lembretes
  for (const p of pendentes) {
    if (agendados[p.id]) continue;
    agendados[p.id] = [];
    const base = new Date(p.recebido_em || p.criado_em).getTime() || Date.now();
    for (const m of LEMBRETES_MIN) {
      const seg = Math.round((base + m * 60000 - Date.now()) / 1000);
      if (seg < 5) continue;
      try {
        const id = await Notifications.scheduleNotificationAsync({
          content: { ...conteudo(1), title: 'Pedido ainda esperando aceite' },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: seg, channelId: 'pedidos' },
        });
        agendados[p.id].push(id);
      } catch (e) { /* segue sem lembrete */ }
    }
  }
  // Chegou com a tela aberta: se o push do servidor não tocou em ~6 s, toca aqui
  if (novos.length) {
    setTimeout(() => {
      if (Date.now() - ultimoPushPedido > 20000) avisoAgora(pendentes.length);
    }, 6000);
  }
}
