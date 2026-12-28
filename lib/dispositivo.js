// Identificador deste aparelho (aleatório, criado na primeira abertura e guardado no aparelho).
// Serve só para a regra antifraude do "Indique um vizinho": uma indicação paga por aparelho.
// Não usa IMEI, número de série nem nada pessoal.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

const CHAVE = 'sambafood_dispositivo_id';
let emMemoria = null;

function aleatorio() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const b = new Uint8Array(16);
      crypto.getRandomValues(b);
      return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    }
  } catch (e) { /* segue */ }
  let s = '';
  for (let i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

export async function obterDispositivoId() {
  if (emMemoria) return emMemoria;
  try {
    let id = await AsyncStorage.getItem(CHAVE);
    if (!id || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
      id = aleatorio();
      await AsyncStorage.setItem(CHAVE, id);
    }
    emMemoria = id;
    return id;
  } catch (e) {
    emMemoria = emMemoria || aleatorio();
    return emMemoria;
  }
}

// Avisa o banco que esta conta usou este aparelho (silencioso; nunca trava o app)
export async function registrarDispositivo() {
  try {
    const id = await obterDispositivoId();
    await supabase.rpc('registrar_dispositivo', { p_dispositivo: id });
  } catch (e) { /* ok */ }
}
