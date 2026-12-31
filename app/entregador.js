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
import AsyncStorage from '@react-native-async-storage/async-storage';
import AceiteTermos, { VERSAO_TERMOS } from '../components/AceiteTermos';
const CHAVE_TERMOS = 'sambafood_termos_entregador';

const ESPERA_MS = 6 * 60 * 1000; // espera depois do "Cheguei" (a mesma do banco, v31)
// Hora de Brasília (UTC-3, sem horário de verão) sem depender do fuso do celular
function horaBrasilia(ms) {
  const d = new Date(ms - 3 * 3600 * 1000);
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}

export default function EntregadorScreen() {
  const { token } = useLocalSearchParams();
  const [termosOk, setTermosOk] = useState(null); // null = carregando
  const [marcouTermos, setMarcouTermos] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(CHAVE_TERMOS).then((v) => setTermosOk(v === VERSAO_TERMOS)).catch(() => setTermosOk(false));
  }, []);
  useEffect(() => {
    if (termosOk && token) supabase.rpc('entregador_aceitar_termos', { p_token: String(token), p_versao: VERSAO_TERMOS }).then(() => {}, () => {});
  }, [termosOk, token]);
  async function aceitarTermosEntregador() {
    if (!marcouTermos) return avisar('Aceite os termos', 'Marque que leu e aceita para continuar.');
    try { await AsyncStorage.setItem(CHAVE_TERMOS, VERSAO_TERMOS); } catch (e) { /* ok */ }
    setTermosOk(true);
  }
  const [ativo, setAtivo] = useState(false);
  const [entregue, setEntregue] = useState(false);
  const [codigo, setCodigo] = useState('');
  const [chatAberto, setChatAberto] = useState(false);
  const [segundoPlano, setSegundoPlano] = useState(false);
  const [destino, setDestino] = useState(null);
  const [posWeb, setPosWeb] = useState(null);
  const [chegouEm, setChegouEm] = useState(null);
  const [agora, setAgora] = useState(Date.now());
  const [ocupado, setOcupado] = useState(false);
  const [ausenteEm, setAusenteEm] = useState(null); // cancelou por cliente ausente: pode desfazer em 10 min

  // Busca o destino para desenhar a rota na tela (app e navegador)
  useEffect(() => {
    if (!token) return;
    supabase.rpc('entregador_destino', { p_token: String(token) }).then(({ data }) => { if (data && data[0]) { setDestino(data[0]); if (data[0].chegou_em) setChegouEm(new Date(data[0].chegou_em).getTime()); } });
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

  // Contagem dos 6 minutos de espera depois do "Cheguei"
  useEffect(() => {
    if (!chegouEm || entregue) return undefined;
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [chegouEm, entregue]);

  async function posicaoAgora() {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    try {
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      return { lat: loc.coords.latitude, lng: loc.coords.longitude };
    } catch (e) { return posWeb; }
  }

  async function cheguei() {
    if (ocupado) return;
    setOcupado(true);
    const pos = await posicaoAgora();
    setOcupado(false);
    if (!pos) return avisar('GPS', 'Permita o acesso ao GPS para marcar a chegada.');
    const { data, error } = await supabase.rpc('entregador_cheguei', { p_token: String(token), p_lat: pos.lat, p_lng: pos.lng });
    if (error) return avisar('Ops', 'Não foi possível marcar a chegada. Tente de novo.');
    if (String(data).indexOf('longe:') === 0) return avisar('Ainda longe', 'Você está a ' + String(data).slice(6) + ' m do endereço. Chegue a até 300 m para marcar.');
    if (data === 'sem_gps') return avisar('GPS', 'Não foi possível ler sua localização. Tente de novo.');
    if (data !== 'ok' && data !== 'ja') return avisar('Ops', 'Este pedido já foi finalizado.');
    // Relógio pelo horário gravado no banco (cai no do celular se não der para ler)
    let chegou = Date.now();
    const { data: dest } = await supabase.rpc('entregador_destino', { p_token: String(token) });
    if (dest && dest[0]) { setDestino(dest[0]); if (dest[0].chegou_em) chegou = new Date(dest[0].chegou_em).getTime(); }
    setChegouEm(chegou);
    setAgora(Date.now());
    avisar('Chegada marcada', 'O cliente foi avisado. Espere até ' + horaBrasilia(chegou + ESPERA_MS) + '.');
  }

  async function clienteAusente() {
    const ok = await confirmar('Ninguém apareceu?', 'Você esperou 6 minutos. O pedido será cancelado sem reembolso e a loja será avisada. Depois, leve o pedido de volta para a loja.', 'Cancelar pedido');
    if (!ok) return;
    const pos = await posicaoAgora();
    const { data, error } = await supabase.rpc('entregador_cliente_ausente', { p_token: String(token), p_lat: pos ? pos.lat : null, p_lng: pos ? pos.lng : null });
    if (error) return avisar('Ops', 'Não foi possível cancelar. Tente de novo.');
    if (String(data).indexOf('espere:') === 0) {
      const seg = Number(String(data).slice(7)) || 0;
      setAgora(Date.now());
      return avisar('Ainda não', 'Espere mais ' + Math.floor(seg / 60) + ':' + String(seg % 60).padStart(2, '0') + '.');
    }
    if (data !== 'ok') return avisar('Ops', 'Este pedido já foi finalizado.');
    await pararGpsSegundoPlano();
    setSegundoPlano(false);
    setAtivo(false);
    setEntregue(true);
    setAusenteEm(Date.now());
    avisar('Pedido cancelado', 'Ninguém apareceu. Volte para a loja e devolva o pedido. Se o cliente aparecer em até 10 minutos, toque em "Cliente apareceu, desfazer".');
  }

  async function desfazerAusente() {
    const ok = await confirmar('O cliente apareceu?', 'O pedido volta para entrega. Peça o código de 4 dígitos ao entregar.', 'Desfazer');
    if (!ok) return;
    const { data, error } = await supabase.rpc('entregador_desfazer_ausente', { p_token: String(token) });
    if (error) return avisar('Ops', 'Não foi possível desfazer. Tente de novo.');
    if (data === 'prazo') { setAusenteEm(null); return avisar('Prazo encerrado', 'Já passaram 10 minutos do cancelamento.'); }
    if (data !== 'ok') { setAusenteEm(null); return avisar('Ops', 'Este pedido não pode mais voltar.'); }
    setAusenteEm(null);
    setEntregue(false);
    const { data: dest } = await supabase.rpc('entregador_destino', { p_token: String(token) });
    if (dest && dest[0]) setDestino(dest[0]);
    avisar('Entrega retomada', 'O cliente e a loja foram avisados. Peça o código de 4 dígitos.');
  }

  const faltaSeg = chegouEm ? Math.max(0, Math.ceil((chegouEm + ESPERA_MS - agora) / 1000)) : null;
  const faltaTxt = faltaSeg === null ? '' : Math.floor(faltaSeg / 60) + ':' + String(faltaSeg % 60).padStart(2, '0');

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
    const pos = await posicaoAgora();
    if (!pos) return avisar('GPS', 'Permita o acesso ao GPS. Para usar esta opção, você precisa estar no endereço do cliente.');
    const { data, error } = await supabase.rpc('entregador_sem_codigo', { p_token: String(token), p_lat: pos.lat, p_lng: pos.lng });
    if (error) return avisar('Ops', 'Não foi possível avisar. Tente de novo.');
    if (String(data).indexOf('longe:') === 0) return avisar('Longe do endereço', 'Você está a ' + String(data).slice(6) + ' m do endereço. Chegue a até 300 m para usar esta opção.');
    if (data === 'sem_gps') return avisar('GPS', 'Não foi possível ler sua localização. Tente de novo.');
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

  if (termosOk === false) {
    return (
      <ScrollView contentContainerStyle={s.container}>
        <Text style={s.titulo}>Modo Entregador SambaFood</Text>
        <Text style={s.txt}>Para fazer entregas pelo SambaFood, leia e aceite os Termos de Uso e a Política de Privacidade. Você só precisa fazer isso uma vez neste celular.</Text>
        <AceiteTermos marcado={marcouTermos} onAlternar={() => setMarcouTermos(!marcouTermos)} />
        <TouchableOpacity style={[s.btn, { backgroundColor: '#2E7D32' }]} onPress={aceitarTermosEntregador}>
          <Text style={s.btnTxt}>Continuar</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={s.container}>
      <Text style={s.titulo}>Modo Entregador SambaFood</Text>
      <Text style={s.txt}>
        {ativo ? (segundoPlano ? 'Transmitindo sua localização. Pode abrir o Maps ou desligar a tela.' : 'Transmitindo sua localização. Deixe esta tela aberta.') : 'Toque abaixo para iniciar a entrega.'}
      </Text>
      {Platform.OS === 'web' && !entregue ? (
        <Text style={s.avisoWeb}>Na versão web, a localização só é atualizada com esta página aberta e a tela ligada. Mantenha o celular desbloqueado durante a entrega.</Text>
      ) : null}
      {!entregue && destino?.metodo_pagamento ? (
        <View style={{ alignSelf: 'stretch', backgroundColor: destino.metodo_pagamento === 'entrega' ? '#FFF8E1' : '#E8F5E9', borderRadius: 10, padding: 12, marginBottom: 16 }}>
          {destino.metodo_pagamento === 'entrega' ? (
            <>
              <Text style={{ fontWeight: 'bold', fontSize: 18, color: '#222' }}>Cobrar R$ {Number(destino.total_cliente).toFixed(2)}</Text>
              <Text style={{ fontSize: 16, color: '#5D4037', marginTop: 4 }}>{textoPagEntrega(destino)}</Text>
            </>
          ) : (
            <Text style={{ fontWeight: 'bold', fontSize: 16, color: '#2E7D32' }}>Já pago no app. Não cobrar nada.</Text>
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
          <Text style={s.btnTxt}>Abrir no app (GPS com a tela desligada)</Text>
        </TouchableOpacity>
      ) : null}
      {entregue && ausenteEm ? (
        <View style={{ marginTop: 24 }}>
          <Text style={[s.txt, { fontWeight: 'bold' }]}>Pedido cancelado: cliente não apareceu</Text>
          {Date.now() - ausenteEm < 10 * 60 * 1000 ? (
            <TouchableOpacity style={[s.btn, { backgroundColor: '#2E7D32', marginTop: 12 }]} onPress={desfazerAusente}>
              <Text style={s.btnTxt}>Cliente apareceu, desfazer</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : entregue ? (
        <Text style={[s.txt, { marginTop: 24, color: '#2E7D32', fontWeight: 'bold' }]}>Pedido entregue</Text>
      ) : (
        <View style={{ marginTop: 16 }}>
          <Text style={s.txt}>Ao entregar, peça ao cliente o código de 4 dígitos:</Text>
          <TextInput
            value={codigo} onChangeText={(t) => setCodigo(t.replace(/\D/g, '').slice(0, 4))}
            keyboardType="number-pad" maxLength={4} placeholder="0000"
            style={{ borderWidth: 1, borderColor: '#CCC', borderRadius: 10, padding: 12, fontSize: 24, letterSpacing: 8, textAlign: 'center', marginTop: 8, backgroundColor: '#FFF' }}
          />
          <TouchableOpacity style={[s.btn, { backgroundColor: '#1E88E5', marginTop: 10 }]} onPress={confirmarEntrega}>
            <Text style={s.btnTxt}>Confirmar entrega</Text>
          </TouchableOpacity>
          {!chegouEm ? (
            <TouchableOpacity style={[s.btn, { backgroundColor: '#00897B', marginTop: 10 }]} onPress={cheguei}>
              <Text style={s.btnTxt}>{ocupado ? 'Lendo GPS...' : 'Cheguei'}</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ alignSelf: 'stretch', marginTop: 12, padding: 14, borderRadius: 12, backgroundColor: faltaSeg > 0 ? '#E3F2FD' : '#EFEBE9', alignItems: 'center' }}>
              <Text style={{ fontSize: 15, color: '#333', textAlign: 'center' }}>Cliente avisado. Espere até {horaBrasilia(chegouEm + ESPERA_MS)}</Text>
              <Text style={{ fontSize: 40, fontWeight: '800', color: faltaSeg > 0 ? '#0D47A1' : '#6D4C41', marginVertical: 4 }}>{faltaTxt}</Text>
              <TouchableOpacity
                disabled={faltaSeg > 0}
                style={[s.btn, { alignSelf: 'stretch', backgroundColor: faltaSeg > 0 ? '#BDBDBD' : '#6D4C41', marginTop: 6 }]}
                onPress={clienteAusente}
              >
                <Text style={s.btnTxt}>Ninguém apareceu</Text>
              </TouchableOpacity>
              {faltaSeg > 0 ? <Text style={{ fontSize: 13, color: '#555', marginTop: 6, textAlign: 'center' }}>O botão libera quando o relógio zerar.</Text> : null}
            </View>
          )}
          <TouchableOpacity style={{ marginTop: 14, alignItems: 'center' }} onPress={clienteSemCodigo}>
            <Text style={{ color: '#C62828', fontWeight: 'bold', fontSize: 15 }}>Cliente sem código</Text>
          </TouchableOpacity>
        </View>
      )}

      {token ? (
        <View style={{ alignSelf: 'stretch', marginTop: 24 }}>
          <TouchableOpacity style={[s.btn, { backgroundColor: '#F57C00' }]} onPress={() => setChatAberto(!chatAberto)}>
            <Text style={s.btnTxt}>{chatAberto ? 'Fechar mensagens' : 'Mensagem para o cliente'}</Text>
          </TouchableOpacity>
          {chatAberto && (
            <View style={{ marginTop: 12 }}>
              <ChatPedido quem="entregador" token={String(token)} titulo="Conversa com o cliente" />
            </View>
          )}
        </View>
      ) : null}
      <Text style={{ fontSize: 12, color: '#777', textAlign: 'center', marginTop: 24 }}>Ao usar esta página você concorda com os Termos de Uso e a Política de Privacidade do SambaFood.</Text>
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
