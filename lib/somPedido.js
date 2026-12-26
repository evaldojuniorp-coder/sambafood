import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

// Toca o alerta de pedido esperando aceite.
// Web: bipes pelo próprio navegador. Celular: aviso local com som no canal "pedidos".
let ctx = null;
function bipesWeb() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = ctx || new AC();
    if (ctx.state === 'suspended') ctx.resume();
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
    // sem som no navegador: segue sem travar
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

export async function tocarAlertaPedido(qtd) {
  if (Platform.OS === 'web') { bipesWeb(); return; }
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: qtd > 1 ? `${qtd} pedidos esperando aceite` : 'Pedido esperando aceite',
        body: 'Abra a aba Pedidos e aceite. Sem aceite em 8 minutos, o pedido é cancelado.',
        sound: 'default',
      },
      trigger: Platform.OS === 'android' ? { channelId: 'pedidos' } : null,
    });
  } catch (e) {
    // aviso é extra: nunca trava a tela da loja
  }
}
