// Notificações na versão web (PWA) com Web Push + VAPID.
// Só a chave PÚBLICA fica aqui; a privada está guardada no Supabase (Vault).
import { Platform } from 'react-native';
import { supabase } from './supabase';

export const VAPID_PUBLICA = 'BKs-H46tM_fAinCOgf_4KnJqlgoP8IQYIRwoNSlKYPJDqAwSGFFO0dEOncK0Y3Nri_1fpLvCtf0U4P6o6dqdK2c';
export const BASE_WEB = '/sambafood/app/';

const temNavegador = () => Platform.OS === 'web' && typeof window !== 'undefined' && typeof navigator !== 'undefined';

export function webPushSuportado() {
  return temNavegador() && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function ehIOS() {
  if (!temNavegador()) return false;
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

export function estaInstalado() {
  if (!temNavegador()) return false;
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

export function permissaoAtual() {
  if (!webPushSuportado()) return 'indisponivel';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

let registroSW = null;
export async function registrarServiceWorker() {
  if (!temNavegador() || !('serviceWorker' in navigator)) return null;
  if (registroSW) return registroSW;
  try {
    registroSW = await navigator.serviceWorker.register(`${BASE_WEB}sw.js`, { scope: BASE_WEB });
    return registroSW;
  } catch (e) {
    return null;
  }
}

function chaveParaBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function inscricaoAtual(criar) {
  const reg = (await registrarServiceWorker()) && (await navigator.serviceWorker.ready);
  if (!reg) return null;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && criar) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveParaBytes(VAPID_PUBLICA) });
  }
  return sub;
}

async function salvar(sub, papel) {
  const j = sub.toJSON();
  const { error } = await supabase.rpc('salvar_push_web', {
    p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_papel: papel,
  });
  return !error;
}

// Sem pedir nada: se a pessoa já permitiu antes, renova a inscrição deste navegador.
export async function renovarWebPush(papel) {
  try {
    if (!webPushSuportado() || Notification.permission !== 'granted') return false;
    const sub = await inscricaoAtual(true);
    return sub ? await salvar(sub, papel) : false;
  } catch (e) {
    return false;
  }
}

// Precisa ser chamado num toque da pessoa (exigência do iPhone).
// Devolve: 'ok' | 'negado' | 'instalar' (iPhone fora da Tela de Início) | 'indisponivel' | 'erro'
export async function ativarWebPush(papel) {
  if (ehIOS() && !estaInstalado()) return 'instalar';
  if (!webPushSuportado()) return 'indisponivel';
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return 'negado';
    const sub = await inscricaoAtual(true);
    if (!sub) return 'erro';
    return (await salvar(sub, papel)) ? 'ok' : 'erro';
  } catch (e) {
    return 'erro';
  }
}

// Ao sair da conta: este navegador para de receber avisos
export async function desligarWebPush() {
  try {
    if (!webPushSuportado()) return;
    const sub = await inscricaoAtual(false);
    if (!sub) return;
    await supabase.rpc('limpar_push_web', { p_endpoint: sub.endpoint });
  } catch (e) {
    // nunca impede de sair
  }
}
