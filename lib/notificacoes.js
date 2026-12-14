import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { supabase } from './supabase';

// Mostra o aviso mesmo com o app aberto
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: true, shouldSetBadge: false }),
});

// Pede permissão e salva o "endereço" do celular da loja para receber avisos de pedido novo
export async function registrarAvisosLoja() {
  try {
    if (Platform.OS === 'web' || !Device.isDevice) return;
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('pedidos', {
        name: 'Pedidos novos',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'default',
        vibrationPattern: [0, 400, 200, 400],
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== 'granted') return;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    if (token) await supabase.rpc('salvar_push_token', { p_token: token });
  } catch (e) {
    // aviso é extra: nunca pode travar a tela da loja
  }
}

// Ao sair da conta: este celular para de receber avisos da loja
export async function desligarAvisosLoja() {
  try {
    await supabase.rpc('limpar_push_token');
  } catch (e) {
    // se falhar, não impede de sair
  }
}
