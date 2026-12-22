// Faixa pequena só na versão web: ativar notificações, e no iPhone explicar
// que é preciso "Adicionar à Tela de Início" (iOS 16.4+) para receber avisos.
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { ativarWebPush, ehIOS, estaInstalado, permissaoAtual, webPushSuportado } from '../lib/webPush';

const CHAVE_FECHADO = 'sambafood_aviso_push_fechado';

export default function AvisoWebPush({ papel }) {
  const [modo, setModo] = useState(null); // 'ativar' | 'instalar' | 'negado' | null
  const [msg, setMsg] = useState('');
  const [instalar, setInstalar] = useState(null); // evento do Chrome/Android para instalar

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
    try { if (window.localStorage.getItem(CHAVE_FECHADO) === papel) return undefined; } catch (e) {}
    if (ehIOS() && !estaInstalado()) setModo('instalar');
    else if (webPushSuportado() && permissaoAtual() === 'default') setModo('ativar');
    const pegar = (e) => { e.preventDefault(); setInstalar(e); };
    window.addEventListener('beforeinstallprompt', pegar);
    return () => window.removeEventListener('beforeinstallprompt', pegar);
  }, [papel]);

  if (Platform.OS !== 'web' || (!modo && !instalar)) return null;

  function fechar() {
    try { window.localStorage.setItem(CHAVE_FECHADO, papel); } catch (e) {}
    setModo(null); setInstalar(null);
  }

  async function ativar() {
    const r = await ativarWebPush(papel);
    if (r === 'ok') { setMsg('✅ Notificações ativadas neste aparelho.'); setTimeout(() => setModo(null), 2500); }
    else if (r === 'instalar') setModo('instalar');
    else if (r === 'negado') setMsg('Notificações bloqueadas. Libere nas configurações do navegador para este site.');
    else if (r === 'indisponivel') setMsg('Este navegador não recebe notificações. Tente o Chrome ou o Safari atualizado.');
    else setMsg('Não foi possível ativar agora. Tente de novo em instantes.');
  }

  const texto = modo === 'instalar'
    ? (papel === 'loja'
      ? '📲 Adicione à Tela de Início para receber notificações de pedidos novos: toque em Compartilhar (□↑) e depois em "Adicionar à Tela de Início".'
      : '📲 Adicione à Tela de Início para receber notificações: toque em Compartilhar (□↑) e depois em "Adicionar à Tela de Início".')
    : modo === 'ativar'
      ? (papel === 'loja' ? '🔔 Receba aviso de pedido novo e mensagens, mesmo com o site fechado.' : '🔔 Receba aviso quando o pedido for aceito, sair para entrega e chegar.')
      : '📲 Instale o SambaFood no seu celular para abrir mais rápido.';

  return (
    <View style={st.faixa}>
      <Text style={st.txt}>{msg || texto}</Text>
      <View style={st.linha}>
        {modo === 'ativar' && !msg ? (
          <TouchableOpacity style={st.btn} onPress={ativar}><Text style={st.btnTxt}>Ativar notificações</Text></TouchableOpacity>
        ) : null}
        {!modo && instalar ? (
          <TouchableOpacity style={st.btn} onPress={async () => { try { instalar.prompt(); await instalar.userChoice; } catch (e) {} setInstalar(null); }}>
            <Text style={st.btnTxt}>Instalar app</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity style={st.fechar} onPress={fechar}><Text style={st.fecharTxt}>Agora não</Text></TouchableOpacity>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  faixa: { position: 'fixed', left: 8, right: 8, bottom: 8, zIndex: 9999, backgroundColor: '#FFF', borderRadius: 12, padding: 12, borderLeftWidth: 5, borderLeftColor: '#EA1D2C', boxShadow: '0 2px 10px rgba(0,0,0,0.25)', maxWidth: 520, marginHorizontal: 'auto' },
  txt: { color: '#333', fontSize: 14, lineHeight: 19 },
  linha: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', marginTop: 8, gap: 8 },
  btn: { backgroundColor: '#EA1D2C', paddingVertical: 8, paddingHorizontal: 14, borderRadius: 8 },
  btnTxt: { color: '#FFF', fontWeight: 'bold', fontSize: 14 },
  fechar: { paddingVertical: 8, paddingHorizontal: 10 },
  fecharTxt: { color: '#777', fontSize: 14 },
});
