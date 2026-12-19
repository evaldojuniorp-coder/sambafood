// GPS da entrega em segundo plano (só no app Android/iOS).
// Continua enviando a localização do motoboy com a tela desligada ou com o Maps aberto.
import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

export const TAREFA_GPS = 'sambafood-gps-entrega';
const CHAVE_TOKEN = 'sambafood_token_entrega';

if (Platform.OS !== 'web') {
  TaskManager.defineTask(TAREFA_GPS, async ({ data, error }) => {
    if (error || !data?.locations?.length) return;
    const token = await AsyncStorage.getItem(CHAVE_TOKEN);
    if (!token) return;
    const loc = data.locations[data.locations.length - 1];
    try {
      await supabase.rpc('atualizar_gps_entregador', {
        p_token: token,
        p_lat: loc.coords.latitude,
        p_lng: loc.coords.longitude,
      });
    } catch (e) {}
  });
}

export async function gpsSegundoPlanoAtivo() {
  if (Platform.OS === 'web') return false;
  try { return await Location.hasStartedLocationUpdatesAsync(TAREFA_GPS); } catch (e) { return false; }
}

// Retorna true se ficou em segundo plano; false se o usuário não deu permissão "o tempo todo".
export async function iniciarGpsSegundoPlano(token) {
  if (Platform.OS === 'web') return false;
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') return false;
  await AsyncStorage.setItem(CHAVE_TOKEN, String(token));
  if (await gpsSegundoPlanoAtivo()) await Location.stopLocationUpdatesAsync(TAREFA_GPS);
  await Location.startLocationUpdatesAsync(TAREFA_GPS, {
    accuracy: Location.Accuracy.High,
    timeInterval: 5000,
    distanceInterval: 10,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.OtherNavigation,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'Entrega em andamento',
      notificationBody: 'O SambaFood está mostrando sua localização para o cliente até você confirmar a entrega.',
      notificationColor: '#EA1D2C',
    },
  });
  return true;
}

export async function pararGpsSegundoPlano() {
  if (Platform.OS === 'web') return;
  try { if (await gpsSegundoPlanoAtivo()) await Location.stopLocationUpdatesAsync(TAREFA_GPS); } catch (e) {}
  await AsyncStorage.removeItem(CHAVE_TOKEN);
}
