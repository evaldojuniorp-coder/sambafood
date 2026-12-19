import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Linking, Platform, StyleSheet } from 'react-native';

// Página do motoboy no navegador: mapa com a rota até o cliente e a moto andando.
// Leaflet + OpenStreetMap; rota pelo servidor público do OSRM (recalcula quando ele se afasta).
// O GPS vem da própria página (entregador.js) e chega aqui pela prop "pos".

function htmlMapa(d) {
  return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
 html,body,#m{height:100%;margin:0}
 .ic{font-size:28px;line-height:32px;text-align:center;text-shadow:0 1px 3px rgba(0,0,0,.45)}
 #info{position:absolute;z-index:999;top:8px;left:8px;right:8px;background:#fff;border-radius:10px;padding:8px 12px;font:600 15px sans-serif;box-shadow:0 1px 4px rgba(0,0,0,.3);display:none}
 #seg{position:absolute;z-index:999;bottom:12px;right:12px;background:#EA1D2C;color:#fff;border:0;border-radius:20px;padding:10px 14px;font:600 14px sans-serif;display:none}
</style></head><body>
<div id="m"></div><div id="info"></div><button id="seg" onclick="seguir=true;this.style.display='none';if(moto)mapa.setView(moto.getLatLng(),17)">📍 Seguir a moto</button>
<script>
 var D=${JSON.stringify(d)}, mapa, moto, linha, ultimaRota=null, ultimaHora=0, seguir=true;
 function icone(e){return L.divIcon({className:'',html:'<div class="ic">'+e+'</div>',iconSize:[32,32],iconAnchor:[16,16]});}
 mapa=L.map('m');
 L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(mapa);
 if(D.cliente) L.marker([D.cliente.lat,D.cliente.lng],{icon:icone('🏠')}).addTo(mapa).bindPopup('Cliente');
 if(D.loja) L.marker([D.loja.lat,D.loja.lng],{icon:icone('🏪')}).addTo(mapa).bindPopup('Loja');
 var ini=D.cliente||D.loja; if(ini) mapa.setView([ini.lat,ini.lng],15); else mapa.setView([-22.9,-43.2],12);
 mapa.on('dragstart',function(){seguir=false;document.getElementById('seg').style.display='block';});
 function distM(a,b){var R=6371000,t=Math.PI/180,x=(b[1]-a[1])*t*Math.cos((a[0]+b[0])/2*t),y=(b[0]-a[0])*t;return Math.sqrt(x*x+y*y)*R;}
 function rota(lat,lng){
  if(!D.cliente) return;
  var agora=Date.now();
  if(ultimaRota && distM(ultimaRota,[lat,lng])<120 && agora-ultimaHora<60000) return;
  ultimaRota=[lat,lng]; ultimaHora=agora;
  fetch('https://router.project-osrm.org/route/v1/driving/'+lng+','+lat+';'+D.cliente.lng+','+D.cliente.lat+'?overview=full&geometries=geojson')
  .then(function(r){return r.json();}).then(function(j){
   if(!j.routes||!j.routes.length) return;
   var r=j.routes[0], pts=r.geometry.coordinates.map(function(c){return [c[1],c[0]];});
   if(linha) linha.setLatLngs(pts); else linha=L.polyline(pts,{color:'#1E88E5',weight:6,opacity:.85}).addTo(mapa);
   var i=document.getElementById('info'); i.style.display='block';
   i.textContent='🏠 Faltam '+(r.distance/1000).toFixed(1).replace('.',',')+' km • cerca de '+Math.max(1,Math.round(r.duration/60))+' min';
  }).catch(function(){});
 }
 window.addEventListener('message',function(e){
  var p=e.data; if(!p||p.tipo!=='pos') return;
  if(!moto) moto=L.marker([p.lat,p.lng],{icon:icone('🛵'),zIndexOffset:1000}).addTo(mapa); else moto.setLatLng([p.lat,p.lng]);
  if(seguir) mapa.setView([p.lat,p.lng],Math.max(mapa.getZoom(),16));
  rota(p.lat,p.lng);
 });
 if(!D.cliente){var i=document.getElementById('info');i.style.display='block';i.textContent='Sem o ponto do GPS do cliente. Use o Google Maps com o endereço.';}
</script></body></html>`;
}

export default function RotaNavegador({ destino, pos }) {
  const frame = useRef(null);
  const [html, setHtml] = useState(null);

  useEffect(() => {
    if (!destino) return;
    const ok = (a, b) => a !== null && a !== undefined && b !== null && b !== undefined;
    setHtml(htmlMapa({
      cliente: ok(destino.cliente_lat, destino.cliente_lng) ? { lat: Number(destino.cliente_lat), lng: Number(destino.cliente_lng) } : null,
      loja: ok(destino.loja_lat, destino.loja_lng) ? { lat: Number(destino.loja_lat), lng: Number(destino.loja_lng) } : null,
    }));
  }, [destino]);

  useEffect(() => {
    if (pos && frame.current?.contentWindow) frame.current.contentWindow.postMessage({ tipo: 'pos', lat: pos.lat, lng: pos.lng }, '*');
  }, [pos]);

  if (Platform.OS !== 'web' || !destino) return null;

  const alvo = destino.cliente_lat ? `${destino.cliente_lat},${destino.cliente_lng}` : encodeURIComponent(destino.endereco_entrega || '');
  return (
    <View style={st.caixa}>
      {destino.endereco_entrega ? <Text style={st.end}>🏠 {destino.endereco_entrega}</Text> : null}
      {html ? React.createElement('iframe', {
        ref: frame, srcDoc: html, title: 'Rota da entrega',
        onLoad: () => { if (pos) frame.current?.contentWindow?.postMessage({ tipo: 'pos', lat: pos.lat, lng: pos.lng }, '*'); },
        style: { width: '100%', height: 380, border: 0, borderRadius: 10 },
      }) : null}
      <TouchableOpacity style={st.btn} onPress={() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${alvo}&travelmode=driving`)}>
        <Text style={st.btnTxt}>🗺️ Abrir no Google Maps (com voz)</Text>
      </TouchableOpacity>
      <Text style={st.dica}>Fique nesta página para o cliente ver você ao vivo. Se abrir o Google Maps, a localização pausa até você voltar.</Text>
    </View>
  );
}

const st = StyleSheet.create({
  caixa: { alignSelf: 'stretch', marginBottom: 20 },
  end: { fontSize: 15, color: '#222', marginBottom: 8, fontWeight: '600' },
  btn: { marginTop: 10, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#1E88E5', paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  btnTxt: { color: '#1E88E5', fontWeight: 'bold', fontSize: 15 },
  dica: { fontSize: 13, color: '#777', marginTop: 8, textAlign: 'center' },
});
