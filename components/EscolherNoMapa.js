import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, Platform, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Escolher o local de entrega no mapa (Leaflet + OpenStreetMap).
// O pino fica fixo no centro; a pessoa arrasta o mapa até a casa e confirma.
// Também tenta descobrir rua/bairro do ponto (Nominatim) para preencher o endereço.

const PADRAO = { lat: -22.7447, lng: -42.8594 }; // Itaboraí

function html(ini) {
  return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
html,body,#m{height:100%;margin:0;padding:0;background:#EEE}
#pino{position:absolute;left:50%;top:50%;transform:translate(-50%,-100%);font-size:40px;z-index:999;pointer-events:none;text-shadow:0 2px 4px rgba(0,0,0,.4)}
#sombra{position:absolute;left:50%;top:50%;width:10px;height:4px;margin-left:-5px;border-radius:50%;background:rgba(0,0,0,.35);z-index:998;pointer-events:none}
</style></head><body><div id="m"></div><div id="pino">📍</div><div id="sombra"></div>
<script>
function enviar(o){ var s=JSON.stringify(o); if(window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s); else if(window.parent) window.parent.postMessage({sambaMapa:s},'*'); }
var m=L.map('m',{zoomControl:false,attributionControl:true}).setView([${ini.lat},${ini.lng}],${ini.zoom});
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(m);
function centro(){ var c=m.getCenter(); enviar({lat:c.lat,lng:c.lng}); }
m.on('moveend',centro); centro();
</script></body></html>`;
}

export async function enderecoDoPonto(lat, lng) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=pt-BR`);
    const j = await r.json();
    const a = j.address || {};
    const rua = a.road || a.pedestrian || a.footway || '';
    const partes = [rua && (a.house_number ? `${rua}, ${a.house_number}` : rua), a.suburb || a.neighbourhood || a.quarter, a.city || a.town || a.village].filter(Boolean);
    return partes.join(' - ');
  } catch (e) { return ''; }
}

export default function EscolherNoMapa({ visivel, inicial, onFechar, onConfirmar }) {
  const insets = useSafeAreaInsets();
  const ponto = useRef(null);
  const [rua, setRua] = useState('');
  const [buscando, setBuscando] = useState(false);
  const timer = useRef(null);
  // Monta o mapa sempre que abre, centrado no ponto inicial (localização atual ou último ponto marcado).
  const pagina = useMemo(() => {
    const ini = inicial?.lat ? { lat: inicial.lat, lng: inicial.lng, zoom: 17 } : { ...PADRAO, zoom: 14 };
    return { current: html(ini) };
  }, [visivel, inicial?.lat, inicial?.lng]);

  useEffect(() => { if (visivel) { setRua(''); ponto.current = null; } }, [visivel]);

  function recebeu(texto) {
    try {
      const p = JSON.parse(texto);
      ponto.current = p;
      clearTimeout(timer.current);
      setBuscando(true);
      timer.current = setTimeout(async () => { setRua(await enderecoDoPonto(p.lat, p.lng)); setBuscando(false); }, 700);
    } catch (e) { /* ignora */ }
  }

  useEffect(() => {
    if (Platform.OS !== 'web' || !visivel) return undefined;
    const ouvir = (ev) => { if (ev?.data?.sambaMapa) recebeu(ev.data.sambaMapa); };
    window.addEventListener('message', ouvir);
    return () => window.removeEventListener('message', ouvir);
  }, [visivel]);

  return (
    <Modal visible={visivel} animationType="slide" onRequestClose={onFechar}>
      <View style={[st.tela, { paddingTop: insets.top }]}>
        <View style={st.topo}>
          <TouchableOpacity onPress={onFechar} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}><Text style={st.voltar}>✕</Text></TouchableOpacity>
          <Text style={st.titulo}>Onde vamos entregar?</Text>
          <View style={{ width: 24 }} />
        </View>
        <Text style={st.dica}>Arraste o mapa até o pino ficar em cima do local de entrega.</Text>
        <View style={{ flex: 1 }}>
          {Platform.OS === 'web'
            ? React.createElement('iframe', { srcDoc: pagina.current, style: { border: 0, width: '100%', height: '100%' }, title: 'Mapa' })
            : <WebView originWhitelist={['*']} source={{ html: pagina.current }} onMessage={(e) => recebeu(e.nativeEvent.data)} style={{ flex: 1 }} />}
        </View>
        <View style={[st.rodape, { paddingBottom: 14 + insets.bottom }]}>
          <View style={st.ruaBox}>
            {buscando ? <ActivityIndicator size="small" color="#EA1D2C" /> : <Ionicons name="location" size={20} color="#EA1D2C" />}
            <Text style={st.rua} numberOfLines={2}>{buscando ? 'Procurando o endereço...' : (rua || 'Local marcado no mapa')}</Text>
          </View>
          <TouchableOpacity style={st.btn} onPress={() => { if (ponto.current) onConfirmar({ ...ponto.current, rua }); }}>
            <Text style={st.btnTxt}>Confirmar este local</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  tela: { flex: 1, backgroundColor: '#FFF' },
  topo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  voltar: { fontSize: 22, color: '#333' },
  titulo: { fontSize: 18, fontWeight: '800', color: '#1A1A1A' },
  dica: { paddingHorizontal: 16, paddingBottom: 10, color: '#666', fontSize: 13 },
  rodape: { padding: 16, borderTopWidth: 1, borderTopColor: '#EEE', backgroundColor: '#FFF' },
  ruaBox: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  rua: { flex: 1, fontSize: 15, color: '#222', fontWeight: '600' },
  btn: { backgroundColor: '#EA1D2C', borderRadius: 14, paddingVertical: 15, alignItems: 'center' },
  btnTxt: { color: '#FFF', fontWeight: 'bold', fontSize: 16 },
});
