import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Linking, Platform, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import * as Speech from 'expo-speech';

// Navegação do motoboy (app e navegador): mapa com a rota até o cliente e a moto andando.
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
 #nav{position:absolute;z-index:999;top:8px;left:8px;right:8px;background:#1B5E20;color:#fff;border-radius:12px;padding:10px 12px;font:700 17px sans-serif;box-shadow:0 2px 6px rgba(0,0,0,.35);display:none}
 #nav small{display:block;font:500 13px sans-serif;opacity:.9;margin-top:2px}
 #voz{position:absolute;z-index:999;bottom:12px;left:12px;background:#fff;color:#1B5E20;border:2px solid #1B5E20;border-radius:20px;padding:9px 14px;font:700 14px sans-serif}
 #seg{position:absolute;z-index:999;bottom:12px;right:12px;background:#EA1D2C;color:#fff;border:0;border-radius:20px;padding:10px 14px;font:600 14px sans-serif;display:none}
</style></head><body>
<div id="m"></div><div id="info"></div><div id="nav"></div><button id="voz" onclick="ligarVoz()">🔇 Ligar voz</button><button id="seg" onclick="seguir=true;this.style.display='none';if(moto)mapa.setView(moto.getLatLng(),17)">📍 Seguir a moto</button>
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
 var passos=[],ip=1,falou={},voz=false;
 function falar(s){if(!voz)return;if(window.ReactNativeWebView){window.ReactNativeWebView.postMessage(JSON.stringify({tipo:'falar',texto:s}));return;}if(!window.speechSynthesis)return;try{speechSynthesis.cancel();var u=new SpeechSynthesisUtterance(s);u.lang='pt-BR';u.rate=1;speechSynthesis.speak(u);}catch(e){}}
 window.ligarVoz=function(){voz=!voz;document.getElementById('voz').textContent=voz?'🔊 Voz ligada':'🔇 Ligar voz';if(voz)falar('Navegação por voz ligada');else if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify({tipo:'calar'}));else if(window.speechSynthesis)speechSynthesis.cancel();};
 function frase(s){var m=s.maneuver||{},mod=m.modifier||'',ty=m.type||'',rua=s.name?' na '+s.name:'';
  if(ty==='arrive')return 'Você chegou ao destino';
  if(ty==='roundabout'||ty==='rotary')return 'Na rotatória, pegue a '+(m.exit||1)+'ª saída'+rua;
  var a={'right':'Vire à direita','left':'Vire à esquerda','slight right':'Mantenha à direita','slight left':'Mantenha à esquerda','sharp right':'Vire forte à direita','sharp left':'Vire forte à esquerda','uturn':'Faça o retorno','straight':'Siga em frente'}[mod]||'Siga';
  return a+rua;}
 function seta(s){var m=s.maneuver||{},mod=m.modifier||'';if(m.type==='arrive')return '🏁';if(m.type==='roundabout'||m.type==='rotary')return '🔄';return mod.indexOf('right')>=0?'➡️':mod.indexOf('left')>=0?'⬅️':mod==='uturn'?'↩️':'⬆️';}
 function guiar(lat,lng){if(!passos.length)return;var el=document.getElementById('nav');
  while(ip<passos.length-1&&distM([lat,lng],passos[ip].loc)<25)ip++;
  var s=passos[ip],d=distM([lat,lng],s.loc),txt=frase(s);
  if(ip===passos.length-1&&d<30){el.innerHTML='🏁 Você chegou!';el.style.display='block';if(!falou['c'])falar('Você chegou ao destino');falou['c']=1;return;}
  var dt=d>=1000?(d/1000).toFixed(1).replace('.',',')+' km':(Math.round(d/10)*10)+' m';
  el.innerHTML=seta(s)+' '+txt+'<small>em '+dt+'</small>';el.style.display='block';document.getElementById('info').style.top='70px';
  var k=ip+'';if(d<220&&d>70&&!falou[k+'a']){falou[k+'a']=1;falar('Em '+(Math.round(d/50)*50)+' metros, '+txt.toLowerCase());}
  if(d<=60&&!falou[k+'b']){falou[k+'b']=1;falar(txt);}}
 function rota(lat,lng){
  if(!D.cliente) return;
  var agora=Date.now();
  if(ultimaRota && distM(ultimaRota,[lat,lng])<120 && agora-ultimaHora<60000) return;
  ultimaRota=[lat,lng]; ultimaHora=agora;
  fetch('https://router.project-osrm.org/route/v1/driving/'+lng+','+lat+';'+D.cliente.lng+','+D.cliente.lat+'?overview=full&geometries=geojson&steps=true')
  .then(function(r){return r.json();}).then(function(j){
   if(!j.routes||!j.routes.length) return;
   var r=j.routes[0], pts=r.geometry.coordinates.map(function(c){return [c[1],c[0]];});
   if(linha) linha.setLatLngs(pts); else linha=L.polyline(pts,{color:'#1E88E5',weight:6,opacity:.85}).addTo(mapa);
   passos=(r.legs&&r.legs[0]?r.legs[0].steps:[]).map(function(s){return {maneuver:s.maneuver,name:s.name,loc:[s.maneuver.location[1],s.maneuver.location[0]]};});ip=1;falou={};guiar(lat,lng);
   var i=document.getElementById('info'); i.style.display='block';
   i.textContent='🏠 Faltam '+(r.distance/1000).toFixed(1).replace('.',',')+' km • cerca de '+Math.max(1,Math.round(r.duration/60))+' min';
  }).catch(function(){});
 }
 window.receberPos=function(p){
  if(!p||p.tipo!=='pos') return;
  if(!moto) moto=L.marker([p.lat,p.lng],{icon:icone('🛵'),zIndexOffset:1000}).addTo(mapa); else moto.setLatLng([p.lat,p.lng]);
  if(seguir) mapa.setView([p.lat,p.lng],Math.max(mapa.getZoom(),16));
  rota(p.lat,p.lng); guiar(p.lat,p.lng);
 };
 window.addEventListener('message',function(e){ window.receberPos(e.data); });
 if(!D.cliente){var i=document.getElementById('info');i.style.display='block';i.textContent='Sem o ponto do GPS do cliente. Use o Google Maps com o endereço.';}
</script></body></html>`;
}

export default function RotaNavegador({ destino, pos }) {
  const frame = useRef(null);
  const web = useRef(null);
  const [html, setHtml] = useState(null);

  useEffect(() => {
    if (!destino) return;
    const ok = (a, b) => a !== null && a !== undefined && b !== null && b !== undefined;
    setHtml(htmlMapa({
      cliente: ok(destino.cliente_lat, destino.cliente_lng) ? { lat: Number(destino.cliente_lat), lng: Number(destino.cliente_lng) } : null,
      loja: ok(destino.loja_lat, destino.loja_lng) ? { lat: Number(destino.loja_lat), lng: Number(destino.loja_lng) } : null,
    }));
  }, [destino]);

  function mandarPos(p) {
    if (!p) return;
    const msg = { tipo: 'pos', lat: p.lat, lng: p.lng };
    if (Platform.OS === 'web') frame.current?.contentWindow?.postMessage(msg, '*');
    else web.current?.injectJavaScript(`window.receberPos&&window.receberPos(${JSON.stringify(msg)});true;`);
  }

  useEffect(() => { mandarPos(pos); }, [pos]);

  // App: a voz vem do próprio celular (expo-speech)
  useEffect(() => () => { if (Platform.OS !== 'web') Speech.stop(); }, []);
  function doMapa(e) {
    try {
      const m = JSON.parse(e.nativeEvent.data);
      if (m.tipo === 'falar') { Speech.stop(); Speech.speak(m.texto, { language: 'pt-BR' }); }
      if (m.tipo === 'calar') Speech.stop();
    } catch (er) { /* ignora */ }
  }

  if (!destino) return null;

  const alvo = destino.cliente_lat ? `${destino.cliente_lat},${destino.cliente_lng}` : encodeURIComponent(destino.endereco_entrega || '');
  return (
    <View style={st.caixa}>
      {destino.endereco_entrega ? <Text style={st.end}>🏠 {destino.endereco_entrega}</Text> : null}
      {html ? (Platform.OS === 'web'
        ? React.createElement('iframe', {
          ref: frame, srcDoc: html, title: 'Rota da entrega',
          onLoad: () => mandarPos(pos),
          style: { width: '100%', height: 380, border: 0, borderRadius: 10 },
        })
        : (
          <View style={st.mapaApp}>
            <WebView
              ref={web}
              originWhitelist={['*']}
              source={{ html, baseUrl: 'https://sambafood.app/' }}
              onMessage={doMapa}
              onLoadEnd={() => mandarPos(pos)}
              nestedScrollEnabled
              style={{ flex: 1 }}
            />
          </View>
        )) : null}
      <TouchableOpacity style={st.btn} onPress={() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${alvo}&travelmode=driving`)}>
        <Text style={st.btnTxt}>🗺️ Abrir no Google Maps (opcional)</Text>
      </TouchableOpacity>
      <Text style={st.dica}>{Platform.OS === 'web'
        ? 'Toque em "Ligar voz" no mapa para ouvir as instruções. Fique nesta página para o cliente ver você ao vivo; se abrir o Google Maps, a localização pausa até você voltar.'
        : 'Toque em "Ligar voz" no mapa para ouvir as instruções. Se preferir, use o Google Maps: sua localização continua indo para o cliente.'}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  caixa: { alignSelf: 'stretch', marginBottom: 20 },
  mapaApp: { height: 380, borderRadius: 10, overflow: 'hidden' },
  end: { fontSize: 15, color: '#222', marginBottom: 8, fontWeight: '600' },
  btn: { marginTop: 10, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#1E88E5', paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  btnTxt: { color: '#1E88E5', fontWeight: 'bold', fontSize: 15 },
  dica: { fontSize: 13, color: '#777', marginTop: 8, textAlign: 'center' },
});
