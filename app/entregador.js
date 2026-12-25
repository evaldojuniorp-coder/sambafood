import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView, Platform, Linking } from 'react-native';
import * as Location from 'expo-location';
import { useLocalSearchParams } from 'expo-router';
import { supabase } from '../lib/supabase';
import { avisar, confirmar } from '../lib/avisar';
import ChatPedido from '../components/ChatPedido';
import RotaNavegador from '../components/RotaNavegador';
import { iniciarGpsSegundoPlano, pararGpsSegundoPlano, gpsSegundoPlanoAtivo } from '../lib/gpsEntrega';
import { textoPagEntrega } from '../lib/lojas';

export default function EntregadorScreen() {
  const { token } = useLocalSearchParams();
  const [ativo, setAtivo] = useState(false);
  const [entregue, setEntregue] = useState(false);
  const [codigo, setCodigo] = useState('');
  const [chatAberto, setChatAberto] = useState(false);
  const [segundoPlano, setSegundoPlano] = useState(false);
  const [destino, setDestino] = useState(null);
  const [posWeb, setPosWeb] = useState(null);

  // Busca o destino para desenhar a rota na tela (app e navegador)
  useEffect(() => {
    if (!token) return;
    supabase.rpc('entregador_destino', { p_token: String(token) }).then(({ data }) => { if (data && data[0]) setDestino(data[0]); });
  }, [token]);

  // Navegador: mantém a tela acesa durante a entrega (o GPS do navegador para se a tela apagar)
  useEffect(() => {
    if (Platform.OS !== 'web' || !ativo || typeof navigator === 'undefined' || !navigator.wakeLock) return undefined;
    let trava = null;
    const pedir = () => navigator.wakeLock.request('screen').then((t) => { trava = t; }).catch(() => {});
    const voltar = () => { if (document.visibilityState === 'visible') pedir(); };
    pedir();
    document.addEventListener('visibilitychange', voltar);
    return () => { document.removeEventListener('visibilitychange', voltar); if (trava) trava.release().catch(() => {}); };
  }, [ativo]);

  // App: posição na tela para a navegação curva a curva (o envio ao cliente segue pelo GPS em segundo plano)
  useEffect(() => {
    if (Platform.OS === 'web' || !ativo || entregue) return undefined;
    let sub;
    let vivo = true;
    Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 2000, distanceInterval: 5 },
      (loc) => setPosWeb({ lat: loc.coords.latitude, lng: loc.coords.longitude }))
      .then((s2) => { if (vivo) sub = s2; else s2.remove(); }).catch(() => {});
    return () => { vivo = false; if (sub) sub.remove(); };
  }, [ativo, entregue]);

  // Se o app reabrir com a entrega já transmitindo, mostra como ativa
  useEffect(() => { gpsSegundoPlanoAtivo().then((on) => { if (on) { setAtivo(true); setSegundoPlano(true); } }); }, []);

  async function alternarEntrega() {
    if (ativo) { await pararGpsSegundoPlano(); setSegundoPlano(false); setAtivo(false); return; }
    const jaPermitiu = Platform.OS !== 'web' && (await Location.getBackgroundPermissionsAsync().catch(() => ({}))).status === 'granted';
    if (Platform.OS !== 'web' && !jaPermitiu) {
      // Aviso claro (só até a pessoa permitir o tempo todo) antes de pedir a permissão (exigência da Play Store)
      const ok = await confirmar(
        'Localização durante a entrega',
        'O SambaFood vai compartilhar sua localização com o cliente durante a entrega, mesmo com a tela desligada ou com o Maps aberto. Para quando você confirmar a entrega ou encerrar. Na próxima tela, escolha "Permitir o tempo todo".',
        'Continuar'
      );
      if (!ok) return;
    }
    setAtivo(true);
  }

  async function clienteSemCodigo() {
    const ok = await confirmar('Cliente sem código?', 'Só use se você entregou na mão do cliente e ele não tem o código. O cliente vai confirmar no app; sem resposta em 30 minutos, o SambaFood analisa.', 'Avisar');
    if (!ok) return;
    const { data, error } = await supabase.rpc('entregador_sem_codigo', { p_token: String(token) });
    if (error) return avisar('Ops', 'Não foi possível avisar. Tente de novo.');
    if (data === 'ja_em_analise') return avisar('Já avisado', 'Este pedido já está em análise.');
    if (data !== 'ok') return avisar('Ops', 'Este pedido já foi finalizado.');
    await pararGpsSegundoPlano();
    setSegundoPlano(false);
    setAtivo(false);
    setEntregue(true);
    avisar('Entrega em análise', 'O cliente vai confirmar no app. Obrigado!');
  }

  async function confirmarEntrega() {
    if (codigo.trim().length !== 4) return avisar('Código de entrega', 'Peça ao cliente o código de 4 dígitos que aparece no app dele.');
    const { data, error } = await supabase.rpc('entregador_confirmar_entrega', { p_token: String(token), p_codigo: codigo.trim() });
    if (error) return avisar('Ops', 'Não foi possível confirmar. Tente de novo.');
    if (data === 'codigo_errado') return avisar('Código errado', 'Confira com o cliente o código de 4 dígitos.');
    if (data !== 'ok') return avisar('Ops', 'Este pedido já foi finalizado.');
    await pararGpsSegundoPlano();
    setSegundoPlano(false);
    setAtivo(false);
    setEntregue(true);
    avisar('Pronto!', 'Entrega confirmada. Obrigado!');
  }

  useEffect(() => {
    let sub;
    async function iniciarGps() {
      if (!ativo || !token) return;
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') { setAtivo(false); return avisar('Erro', 'Permita o acesso ao GPS.'); }

      // App: GPS segue com a tela desligada. Se não der permissão "o tempo todo", cai no modo com a tela aberta.
      if (await iniciarGpsSegundoPlano(token).catch(() => false)) { setSegundoPlano(true); return; }
      if (Platform.OS !== 'web') {
        const bg = await Location.getBackgroundPermissionsAsync().catch(() => ({}));
        if (bg.canAskAgain === false) {
          confirmar('Só com a tela aberta', 'Sem "Permitir o tempo todo", a localização só vai enquanto esta tela estiver aberta. Quer abrir os ajustes e mudar?', 'Abrir ajustes').then((ok) => ok && Linking.openSettings());
        } else avisar('Só com a tela aberta', 'Sem "Permitir o tempo todo", a localização só vai enquanto esta tela estiver aberta.');
      }

      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 },
        async (loc) => {
          if (Platform.OS === 'web') setPosWeb({ lat: loc.coords.latitude, lng: loc.coords.longitude });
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
    <ScrollView contentContainerStyle={s.container}>
      <Text style={s.titulo}>🛵 Modo Entregador SambaFood</Text>
      <Text style={s.txt}>
        {ativo ? (segundoPlano ? 'Transmitindo sua localização. Pode abrir o Maps ou desligar a tela.' : 'Transmitindo sua localização. Deixe esta tela aberta.') : 'Toque abaixo para iniciar a entrega.'}
      </Text>
      {Platform.OS === 'web' && !entregue ? (
        <Text style={s.avisoWeb}>📱 Na versão web, a localização só é atualizada com esta página aberta e a tela ligada. Mantenha o celular desbloqueado durante a entrega.</Text>
      ) : null}
      {!entregue && destino?.metodo_pagamento ? (
        <View style={{ alignSelf: 'stretch', backgroundColor: destino.metodo_pagamento === 'entrega' ? '#FFF8E1' : '#E8F5E9', borderRadius: 10, padding: 12, marginBottom: 16 }}>
          {destino.metodo_pagamento === 'entrega' ? (
            <>
              <Text style={{ fontWeight: 'bold', fontSize: 18, color: '#222' }}>💰 Cobrar R$ {Number(destino.total_cliente).toFixed(2)}</Text>
              <Text style={{ fontSize: 16, color: '#5D4037', marginTop: 4 }}>{textoPagEntrega(destino)}</Text>
            </>
          ) : (
            <Text style={{ fontWeight: 'bold', fontSize: 16, color: '#2E7D32' }}>✅ Já pago no app. Não cobrar nada.</Text>
          )}
        </View>
      ) : null}
      {!entregue ? <RotaNavegador destino={destino} pos={posWeb} /> : null}
      <TouchableOpacity
        style={[s.btn, { backgroundColor: ativo ? '#C62828' : '#2E7D32' }]}
        onPress={alternarEntrega}
      >
        <Text style={s.btnTxt}>{ativo ? 'Encerrar Transmissão' : 'Iniciar Entrega ao Vivo'}</Text>
      </TouchableOpacity>
      {Platform.OS === 'web' && token && !entregue ? (
        <TouchableOpacity style={[s.btn, { backgroundColor: '#6A1B9A', marginTop: 16 }]} onPress={() => Linking.openURL('sambafood://entregador?token=' + token)}>
          <Text style={s.btnTxt}>📲 Abrir no app (GPS com a tela desligada)</Text>
        </TouchableOpacity>
      ) : null}
      {entregue ? (
        <Text style={[s.txt, { marginTop: 24, color: '#2E7D32', fontWeight: 'bold' }]}>✅ Pedido entregue</Text>
      ) : (
        <View style={{ marginTop: 16 }}>
          <Text style={s.txt}>Ao entregar, peça ao cliente o código de 4 dígitos:</Text>
          <TextInput
            value={codigo} onChangeText={(t) => setCodigo(t.replace(/\D/g, '').slice(0, 4))}
            keyboardType="number-pad" maxLength={4} placeholder="0000"
            style={{ borderWidth: 1, borderColor: '#CCC', borderRadius: 10, padding: 12, fontSize: 24, letterSpacing: 8, textAlign: 'center', marginTop: 8, backgroundColor: '#FFF' }}
          />
          <TouchableOpacity style={[s.btn, { backgroundColor: '#1E88E5', marginTop: 10 }]} onPress={confirmarEntrega}>
            <Text style={s.btnTxt}>✅ Confirmar entrega</Text>
          </TouchableOpacity>
          <TouchableOpacity style={{ marginTop: 14, alignItems: 'center' }} onPress={clienteSemCodigo}>
            <Text style={{ color: '#C62828', fontWeight: 'bold', fontSize: 15 }}>Cliente sem código</Text>
          </TouchableOpacity>
        </View>
      )}

      {token ? (
        <View style={{ alignSelf: 'stretch', marginTop: 24 }}>
          <TouchableOpacity style={[s.btn, { backgroundColor: '#F57C00' }]} onPress={() => setChatAberto(!chatAberto)}>
            <Text style={s.btnTxt}>{chatAberto ? 'Fechar mensagens' : '💬 Mensagem para o cliente'}</Text>
          </TouchableOpacity>
          {chatAberto && (
            <View style={{ marginTop: 12 }}>
              <ChatPedido quem="entregador" token={String(token)} titulo="Conversa com o cliente" fechado={entregue} />
            </View>
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: '#F5F5F5' },
  titulo: { fontSize: 22, fontWeight: 'bold', marginBottom: 12, color: '#222' },
  txt: { textAlign: 'center', color: '#555', fontSize: 16, marginBottom: 24 },
  btn: { paddingVertical: 16, paddingHorizontal: 32, borderRadius: 12, alignItems: 'center' },
  btnTxt: { color: '#FFF', fontWeight: 'bold', fontSize: 16 },
  avisoWeb: { alignSelf: 'stretch', backgroundColor: '#FFF3E0', borderLeftWidth: 5, borderLeftColor: '#F57C00', borderRadius: 10, padding: 12, color: '#5D4037', fontSize: 14, marginBottom: 16 },
});
