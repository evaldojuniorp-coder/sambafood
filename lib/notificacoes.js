import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { supabase } from './supabase';
import { renovarWebPush, desligarWebPush } from './webPush';

// Canal do push (o banco manda em data.canal desde a v31; antes, só no canal do Android)
function canalDoPush(n) {
  const req = n?.request || {};
  const t = req.trigger || {};
  return req.content?.data?.canal || t.channelId || t.remoteMessage?.notification?.channelId || null;
}

// Com o app aberto: aviso de pedido aparece como banner. Mensagem de chat não: a tela já mostra
// o aviso dela (alerta do cliente, aviso da loja), e o banner fazia o aviso aparecer duas vezes.
// Fora do app nada muda: quem mostra é o sistema.
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const mensagem = canalDoPush(n) === 'mensagens';
      return { shouldShowBanner: !mensagem, shouldShowList: true, shouldPlaySound: !mensagem, shouldSetBadge: false };
    },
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
