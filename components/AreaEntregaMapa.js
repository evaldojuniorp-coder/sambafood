import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, Platform, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PASSO_AREA } from '../lib/calculos';

// v41: mapa da área de entrega da loja (Leaflet + OpenStreetMap).
// Mostra a loja, os anéis de cada faixa de km e deixa tocar nos quadradinhos (~550 m)
// para bloquear ou liberar a entrega ali.

function html(ini) {
  return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#m{height:100%;margin:0;padding:0;background:#EEE}
.rot{background:#fff;border:1px solid #999;border-radius:8px;padding:1px 5px;font:bold 11px sans-serif;color:#333;white-space:nowrap}</style>
</head><body><div id="m"></div>
<script>
var P=${PASSO_AREA};
var ini=${JSON.stringify(ini)};
function enviar(o){ var s=JSON.stringify(o); if(window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s); else if(window.parent) window.parent.postMessage({sambaArea:s},'*'); }
var m=L.map('m',{zoomControl:true}).setView([ini.lat,ini.lng],ini.zoom);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(m);
L.marker([ini.lat,ini.lng]).addTo(m).bindTooltip('Sua loja');
var cores=['#2E7D32','#1565C0','#EF6C00','#6A1B9A','#00838F','#AD1457'];
ini.aneis.forEach(function(a,i){
  var c=L.circle([ini.lat,ini.lng],{radius:a.km*1000,color:cores[i%cores.length],weight:2,fill:i===0,fillOpacity:0.06,interactive:false}).addTo(m);
  L.marker([ini.lat+a.km/111.2,ini.lng],{icon:L.divIcon({className:'',html:'<span class="rot">'+a.rotulo+'</span>',iconSize:null}),interactive:false}).addTo(m);
});
var blq={}; var camadas={};
function ret(k){ var p=k.split(':'); var i=+p[0], j=+p[1]; return [[i/P,j/P],[(i+1)/P,(j+1)/P]]; }
function pinta(k){ camadas[k]=L.rectangle(ret(k),{color:'#C62828',weight:1,fillColor:'#E53935',fillOpacity:0.45,interactive:false}).addTo(m); }
ini.bloqueadas.forEach(function(k){ blq[k]=1; pinta(k); });
m.on('click',function(e){
  var k=Math.floor(e.latlng.lat*P)+':'+Math.floor(e.latlng.lng*P);
  if(blq[k]){ delete blq[k]; m.removeLayer(camadas[k]); delete camadas[k]; } else { blq[k]=1; pinta(k); }
  enviar({bloqueadas:Object.keys(blq)});
});
</script></body></html>`;
}

export default function AreaEntregaMapa({ visivel, lat, lng, aneis, bloqueadas, onFechar, onConfirmar }) {
  const insets = useSafeAreaInsets();
  const atual = useRef(bloqueadas || []);
  const [qtd, setQtd] = useState((bloqueadas || []).length);

  const pagina = useMemo(() => {
    const maior = Math.max(1, ...(aneis || []).map((a) => a.km));
    const zoom = maior <= 2 ? 14 : maior <= 5 ? 13 : maior <= 10 ? 12 : 11;
    return html({ lat, lng, zoom, aneis: aneis || [], bloqueadas: bloqueadas || [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visivel]);

  useEffect(() => { if (visivel) { atual.current = bloqueadas || []; setQtd((bloqueadas || []).length); } }, [visivel]);

  function recebeu(texto) {
    try { const o = JSON.parse(texto); atual.current = o.bloqueadas || []; setQtd(atual.current.length); } catch (e) { /* ignora */ }
  }

  useEffect(() => {
    if (Platform.OS !== 'web' || !visivel) return undefined;
    const ouvir = (ev) => { if (ev?.data?.sambaArea) recebeu(ev.data.sambaArea); };
    window.addEventListener('message', ouvir);
    return () => window.removeEventListener('message', ouvir);
  }, [visivel]);

  return (
    <Modal visible={visivel} animationType="slide" onRequestClose={onFechar}>
      <View style={[st.tela, { paddingTop: insets.top }]}>
        <View style={st.topo}>
          <TouchableOpacity onPress={onFechar} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}><Text style={st.voltar}>✕</Text></TouchableOpacity>
          <Text style={st.titulo}>Área de entrega</Text>
          <View style={{ width: 24 }} />
        </View>
        <Text style={st.dica}>Os círculos são as suas faixas de km. Toque no mapa para bloquear um pedaço (fica vermelho). Toque de novo para liberar.</Text>
        <View style={{ flex: 1 }}>
          {Platform.OS === 'web'
            ? React.createElement('iframe', { srcDoc: pagina, style: { border: 0, width: '100%', height: '100%' }, title: 'Área de entrega' })
            : <WebView originWhitelist={['*']} source={{ html: pagina }} onMessage={(e) => recebeu(e.nativeEvent.data)} style={{ flex: 1 }} />}
        </View>
        <View style={[st.rodape, { paddingBottom: 14 + insets.bottom }]}>
          <Text style={st.info}>{qtd ? `${qtd} pedaço(s) bloqueado(s)` : 'Nenhum pedaço bloqueado'}</Text>
          <TouchableOpacity style={st.btn} onPress={() => onConfirmar(atual.current)}>
            <Text style={st.btnTxt}>Usar esta área</Text>
          </TouchableOpacity>
          <Text style={st.mini}>Depois toque em "Salvar Configurações".</Text>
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
  info: { fontSize: 15, color: '#222', fontWeight: '600', marginBottom: 10 },
  btn: { backgroundColor: '#EA1D2C', borderRadius: 14, paddingVertical: 15, alignItems: 'center' },
  btnTxt: { color: '#FFF', fontWeight: 'bold', fontSize: 16 },
  mini: { fontSize: 12, color: '#777', textAlign: 'center', marginTop: 8 },
});
