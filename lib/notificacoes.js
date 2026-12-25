import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { supabase } from './supabase';
import { renovarWebPush, desligarWebPush } from './webPush';

// Mostra o aviso mesmo com o app aberto (no navegador quem mostra é o service worker)
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

// Pede permissão e devolve o "endereço" deste celular para receber avisos
async function pegarTokenDoCelular() {
  if (Platform.OS === 'web' || !Device.isDevice) return null;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('pedidos', {
      name: 'Pedidos',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'default',
      vibrationPattern: [0, 400, 200, 400],
    });
    await Notifications.setNotificationChannelAsync('mensagens', {
      name: 'Mensagens',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== 'granted') return null;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return null;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  return token || null;
}

// Loja: pedido novo e mensagens do cliente/motoboy, mesmo com o app fechado
export async function registrarAvisosLoja() {
  if (Platform.OS === 'web') { await renovarWebPush('loja'); return; }
  try {
    const token = await pegarTokenDoCelular();
    if (token) await supabase.rpc('salvar_push_token', { p_token: token });
  } catch (e) {
    // aviso é extra: nunca pode travar a tela da loja
  }
}

// Ao sair da conta: este celular para de receber avisos da loja
export async function desligarAvisosLoja() {
  if (Platform.OS === 'web') { await desligarWebPush(); return; }
  try {
    await supabase.rpc('limpar_push_token');
  } catch (e) {
    // se falhar, não impede de sair
  }
}

// Cliente: pedido aceito, saiu para entrega, entregue e mensagens novas
export async function registrarAvisosCliente() {
  if (Platform.OS === 'web') { await renovarWebPush('cliente'); return; }
  try {
    const token = await pegarTokenDoCelular();
    if (token) await supabase.rpc('salvar_push_token_cliente', { p_token: token });
  } catch (e) {
    // aviso é extra: nunca pode travar a tela do cliente
  }
}

export async function desligarAvisosCliente() {
  if (Platform.OS === 'web') { await desligarWebPush(); return; }
  try {
    await supabase.rpc('limpar_push_token_cliente');
  } catch (e) {
    // se falhar, não impede de sair
  }
}
