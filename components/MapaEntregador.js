import React, { useEffect, useRef, useState } from 'react';
import { View, Platform, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import { supabase } from '../lib/supabase';

// Mapa ao vivo da moto (Leaflet + OpenStreetMap dentro de um WebView).
// A página do mapa é carregada uma vez só; cada posição nova do motoboy
// é enviada por injectJavaScript, sem recarregar o mapa.
// Atualiza pelas props (realtime do pedido) e, por garantia, busca a posição a cada 10 s.

const num = (v) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));

function htmlMapa(inicial) {
  return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
  html,body,#mapa{height:100%;margin:0;padding:0;background:#EEE}
  .ic{font-size:28px;line-height:32px;text-align:center;text-shadow:0 1px 3px rgba(0,0,0,.45)}
  #erro{display:none;position:absolute;top:0;left:0;right:0;bottom:0;align-items:center;justify-content:center;font-family:sans-serif;color:#555;text-align:center;padding:16px}
</style></head><body>
<div id="mapa"></div><div id="erro">Não foi possível carregar o mapa.<br>Use o botão do Google Maps abaixo.</div>
<script>
  var D = ${JSON.stringify(inicial)};
  var mapa, moto, ajustouUmaVez = false;
  function icone(e){ return L.divIcon({ className:'', html:'<div class="ic">'+e+'</div>', iconSize:[32,32], iconAnchor:[16,16] }); }
  function enquadrar(){
    var pts = [];
    if (moto) pts.push(moto.getLatLng());
    if (D.loja) pts.push([D.loja.lat, D.loja.lng]);
    if (D.cliente) pts.push([D.cliente.lat, D.cliente.lng]);
    if (pts.length > 1) mapa.fitBounds(pts, { padding:[40,40], maxZoom:16 });
    else if (pts.length === 1) mapa.setView(pts[0], 16);
  }
  window.atualizarMoto = function(lat, lng){
    if (!mapa || lat === null || lng === null) return;
    if (!moto) { moto = L.marker([lat, lng], { icon: icone('🛵'), zIndexOffset: 1000 }).addTo(mapa).bindPopup('Motoboy'); }
    else moto.setLatLng([lat, lng]);
    if (!ajustouUmaVez) { ajustouUmaVez = true; enquadrar(); }
  };
  try {
    mapa = L.map('mapa', { zoomControl: true, attributionControl: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
    if (D.loja) L.marker([D.loja.lat, D.loja.lng], { icon: icone('🏪') }).addTo(mapa).bindPopup('Loja');
    if (D.cliente) L.marker([D.cliente.lat, D.cliente.lng], { icon: icone('🏠') }).addTo(mapa).bindPopup('Você');
    if (D.moto) window.atualizarMoto(D.moto.lat, D.moto.lng); else enquadrar();
  } catch (e) { document.getElementById('erro').style.display = 'flex'; }
</script></body></html>`;
}

export default function MapaEntregador({ pedidoId, lat, lng, lojaLat, lojaLng, clienteLat, clienteLng, altura = 260 }) {
  const web = useRef(null);
  const [pos, setPos] = useState({ lat: num(lat), lng: num(lng) });
  const ultima = useRef('');

  // Página do mapa: montada uma vez com loja, cliente e a 1ª posição da moto
  const [html] = useState(() => htmlMapa({
    moto: num(lat) !== null && num(lng) !== null ? { lat: num(lat), lng: num(lng) } : null,
    loja: num(lojaLat) !== null && num(lojaLng) !== null ? { lat: num(lojaLat), lng: num(lojaLng) } : null,
    cliente: num(clienteLat) !== null && num(clienteLng) !== null ? { lat: num(clienteLat), lng: num(clienteLng) } : null,
  }));

  // Posição nova vinda do realtime (props)
  useEffect(() => {
    if (num(lat) !== null && num(lng) !== null) setPos({ lat: num(lat), lng: num(lng) });
  }, [lat, lng]);

  // Garantia: busca a posição a cada 10 s, caso o realtime não chegue
  useEffect(() => {
    if (!pedidoId) return undefined;
    const t = setInterval(async () => {
      const { data } = await supabase.from('pedidos').select('entregador_lat, entregador_lng').eq('id', pedidoId).maybeSingle();
      if (data && num(data.entregador_lat) !== null && num(data.entregador_lng) !== null) {
        setPos({ lat: num(data.entregador_lat), lng: num(data.entregador_lng) });
      }
    }, 10000);
    return () => clearInterval(t);
  }, [pedidoId]);

  // Manda a posição ao mapa sem recarregar
  useEffect(() => {
    if (pos.lat === null || pos.lng === null) return;
    const chave = `${pos.lat},${pos.lng}`;
    if (chave === ultima.current) return;
    ultima.current = chave;
    if (Platform.OS === 'web') {
      try { web.current?.contentWindow?.atualizarMoto?.(pos.lat, pos.lng); } catch (e) {}
      return;
    }
    web.current?.injectJavaScript(`window.atualizarMoto && window.atualizarMoto(${pos.lat}, ${pos.lng}); true;`);
  }, [pos]);

  // Navegador: o mesmo mapa (Leaflet + OpenStreetMap) dentro de um iframe
  if (Platform.OS === 'web') {
    return (
      <View style={[st.caixa, { height: altura }]}>
        {React.createElement('iframe', {
          ref: web,
          srcDoc: html,
          title: 'Mapa do motoboy',
          onLoad: () => {
            try { if (pos.lat !== null && pos.lng !== null) web.current?.contentWindow?.atualizarMoto?.(pos.lat, pos.lng); } catch (e) {}
          },
          style: { width: '100%', height: '100%', border: 0 },
        })}
      </View>
    );
  }

  return (
    <View style={[st.caixa, { height: altura }]}>
      <WebView
        ref={web}
        originWhitelist={['*']}
        source={{ html, baseUrl: 'https://sambafood.app/' }}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        nestedScrollEnabled
        setSupportMultipleWindows={false}
        onLoadEnd={() => {
          if (pos.lat !== null && pos.lng !== null) {
            web.current?.injectJavaScript(`window.atualizarMoto && window.atualizarMoto(${pos.lat}, ${pos.lng}); true;`);
          }
        }}
        style={{ flex: 1, backgroundColor: '#EEE' }}
      />
    </View>
  );
}

const st = StyleSheet.create({
  caixa: { borderRadius: 10, overflow: 'hidden', marginTop: 8, backgroundColor: '#EEE' },
});
