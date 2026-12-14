import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import * as Location from 'expo-location';
import { useLocalSearchParams } from 'expo-router';
import { supabase } from '../lib/supabase';
import { avisar } from '../lib/avisar';

export default function EntregadorScreen() {
  const { token } = useLocalSearchParams();
  const [ativo, setAtivo] = useState(false);
  const [entregue, setEntregue] = useState(false);

  async function confirmarEntrega() {
    const ok = typeof window !== 'undefined' && window.confirm
      ? window.confirm('Confirmar que entregou o pedido ao cliente?')
      : true;
    if (!ok) return;
    const { data, error } = await supabase.rpc('entregador_confirmar_entrega', { p_token: String(token) });
    if (error || !data) return avisar('Ops', 'Não foi possível confirmar. O pedido pode já estar finalizado.');
    setAtivo(false);
    setEntregue(true);
    avisar('Pronto!', 'Entrega confirmada. Obrigado!');
  }

  useEffect(() => {
    let sub;
    async function iniciarGps() {
      if (!ativo || !token) return;
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return avisar('Erro', 'Permita o acesso ao GPS.');

      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 },
        async (loc) => {
          await supabase.rpc('atualizar_gps_entregador', {
            p_token: token,
            p_lat: loc.coords.latitude,
            p_lng: loc.coords.longitude,
          });
        }
      );
    }
    iniciarGps();
    return () => { if (sub) sub.remove(); };
  }, [ativo, token]);

  return (
    <View style={s.container}>
      <Text style={s.titulo}>🛵 Modo Entregador SambaFood</Text>
      <Text style={s.txt}>
        {ativo ? 'Transmitindo sua localização em tempo real para o cliente...' : 'Toque abaixo para iniciar a entrega.'}
      </Text>
      <TouchableOpacity
        style={[s.btn, { backgroundColor: ativo ? '#C62828' : '#2E7D32' }]}
        onPress={() => setAtivo(!ativo)}
      >
        <Text style={s.btnTxt}>{ativo ? 'Encerrar Transmissão' : 'Iniciar Entrega ao Vivo'}</Text>
      </TouchableOpacity>
      {entregue ? (
        <Text style={[s.txt, { marginTop: 24, color: '#2E7D32', fontWeight: 'bold' }]}>✅ Pedido entregue</Text>
      ) : (
        <TouchableOpacity style={[s.btn, { backgroundColor: '#1E88E5', marginTop: 16 }]} onPress={confirmarEntrega}>
          <Text style={s.btnTxt}>✅ Entreguei o pedido</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: '#F5F5F5' },
  titulo: { fontSize: 22, fontWeight: 'bold', marginBottom: 12, color: '#222' },
  txt: { textAlign: 'center', color: '#555', fontSize: 16, marginBottom: 24 },
  btn: { paddingVertical: 16, paddingHorizontal: 32, borderRadius: 12 },
  btnTxt: { color: '#FFF', fontWeight: 'bold', fontSize: 16 },
});
