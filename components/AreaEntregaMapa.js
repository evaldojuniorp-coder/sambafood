import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, Platform, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PASSO_AREA, PASSOS_GRADE } from '../lib/calculos';

// v41/v43: mapa da área de entrega da loja (Leaflet + OpenStreetMap).
// Mostra a loja e os anéis de km. v43: pincel/borracha para pintar onde entrega (grade ajustável),
// bloquear pedaços (~550 m, como na v41) e testar um ponto.
// A lista devolvida mistura bloqueios "i:j" e pintura "a<passo>:i:j" (campo lojas.areas_bloqueadas).

function html(ini) {
  return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body{height:100%;margin:0;padding:0;background:#EEE;font-family:sans-serif}
#m{position:absolute;top:0;left:0;right:0;bottom:0}
.rot{background:#fff;border:1px solid #999;border-radius:8px;padding:1px 5px;font:bold 11px sans-serif;color:#333;white-space:nowrap}
#bar{position:absolute;z-index:1000;left:6px;right:6px;top:6px;display:flex;flex-wrap:wrap;gap:4px}
#bar button,#bar select{border:1px solid #bbb;background:#fff;border-radius:16px;padding:6px 10px;font-size:13px;font-weight:600;color:#333}
#bar button.on{background:#EA1D2C;color:#fff;border-color:#EA1D2C}
#msg{position:absolute;z-index:1000;left:6px;bottom:18px;background:rgba(255,255,255,.95);border-radius:10px;padding:6px 10px;font-size:13px;color:#222;max-width:80%}
.pintando{touch-action:none}</style>
</head><body><div id="m"></div>
<div id="bar">
<button data-f="mover">✋ Mover</button><button data-f="pincel">🖌️ Pincel</button><button data-f="borracha">🧽 Borracha</button><button data-f="bloquear">⛔ Bloquear</button><button data-f="testar">📍 Testar ponto</button>
<select id="grade"></select><select id="tam"><option value="0">Pincel fino</option><option value="1">Pincel médio</option><option value="2">Pincel grosso</option></select>
<button id="limpar">Apagar pintura</button>
</div><div id="msg"></div>
<script>
var PB=${PASSO_AREA};
var ini=${JSON.stringify(ini)};
function enviar(){ var o={lista:Object.keys(blq).concat(Object.keys(pin))}; var s=JSON.stringify(o); if(window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s); else if(window.parent) window.parent.postMessage({sambaArea:s},'*'); }
var m=L.map('m',{zoomControl:false}).setView([ini.lat,ini.lng],ini.zoom);
L.control.zoom({position:'bottomright'}).addTo(m);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(m);
L.marker([ini.lat,ini.lng]).addTo(m).bindTooltip('Sua loja');
var cores=['#2E7D32','#1565C0','#EF6C00','#6A1B9A','#00838F','#AD1457'];
var maxKm=0;
ini.aneis.forEach(function(a,i){
  maxKm=Math.max(maxKm,a.km);
  L.circle([ini.lat,ini.lng],{radius:a.km*1000,color:cores[i%cores.length],weight:2,fill:i===0&&!ini.lista.some(function(k){return k[0]==='a';}),fillOpacity:0.06,interactive:false}).addTo(m);
  L.marker([ini.lat+a.km/111.2,ini.lng],{icon:L.divIcon({className:'',html:'<span class="rot">'+a.rotulo+'</span>',iconSize:null}),interactive:false}).addTo(m);
});
var gBlq=L.layerGroup().addTo(m), gPin=L.layerGroup().addTo(m), gGrade=L.layerGroup().addTo(m);
var blq={}, pin={}, cBlq={}, cPin={}, passo=200, ferr='mover', tam=0, teste=null;
ini.lista.forEach(function(k){ if(k[0]==='a'){ var p=k.split(':'); passo=parseInt(p[0].slice(1),10)||200; pin[k]=1; } else blq[k]=1; });
function ret(i,j,P){ return [[i/P,j/P],[(i+1)/P,(j+1)/P]]; }
function desBlq(k){ var p=k.split(':'); cBlq[k]=L.rectangle(ret(+p[0],+p[1],PB),{color:'#C62828',weight:1,fillColor:'#E53935',fillOpacity:0.45,interactive:false}).addTo(gBlq); }
function desPin(k){ var p=k.split(':'); cPin[k]=L.rectangle(ret(+p[1],+p[2],passo),{stroke:false,fillColor:'#2E7D32',fillOpacity:0.35,interactive:false}).addTo(gPin); }
function redesenha(){ gBlq.clearLayers(); gPin.clearLayers(); cBlq={}; cPin={}; Object.keys(blq).forEach(desBlq); Object.keys(pin).forEach(desPin); grade(); info(); }
function grade(){
  gGrade.clearLayers(); if(ferr!=='pincel'&&ferr!=='borracha') return;
  var b=m.getBounds(), i0=Math.floor(b.getSouth()*passo), i1=Math.floor(b.getNorth()*passo), j0=Math.floor(b.getWest()*passo), j1=Math.floor(b.getEast()*passo);
  if((i1-i0)>70||(j1-j0)>70) return;
  for(var i=i0;i<=i1+1;i++) L.polyline([[i/passo,b.getWest()],[i/passo,b.getEast()]],{color:'#555',weight:0.5,opacity:0.5,interactive:false}).addTo(gGrade);
  for(var j=j0;j<=j1+1;j++) L.polyline([[b.getSouth(),j/passo],[b.getNorth(),j/passo]],{color:'#555',weight:0.5,opacity:0.5,interactive:false}).addTo(gGrade);
}
m.on('moveend zoomend',grade);
function info(t){ var n=Object.keys(pin).length, nb=Object.keys(blq).length;
  document.getElementById('msg').innerHTML=t||((n?'<b style="color:#2E7D32">Área pintada: '+n+' quadradinho(s)</b> (só entrega no verde)':'Sem pintura: entrega em todo o círculo')+(nb?' • '+nb+' bloqueado(s)':'')); }
function km(a,b,c,d){ var R=6371,x=(c-a)*Math.PI/180,y=(d-b)*Math.PI/180,h=Math.sin(x/2)*Math.sin(x/2)+Math.cos(a*Math.PI/180)*Math.cos(c*Math.PI/180)*Math.sin(y/2)*Math.sin(y/2); return 2*R*Math.atan2(Math.sqrt(h),Math.sqrt(1-h)); }
function pintarEm(ll){
  var ci=Math.floor(ll.lat*passo), cj=Math.floor(ll.lng*passo), mudou=false;
  for(var di=-tam;di<=tam;di++) for(var dj=-tam;dj<=tam;dj++){
    var k='a'+passo+':'+(ci+di)+':'+(cj+dj);
    if(ferr==='pincel'&&!pin[k]){ pin[k]=1; desPin(k); mudou=true; }
    if(ferr==='borracha'&&pin[k]){ delete pin[k]; gPin.removeLayer(cPin[k]); delete cPin[k]; mudou=true; }
  }
  if(mudou){ info(); enviar(); }
}
function clicou(ll){
  if(ferr==='bloquear'){
    var k=Math.floor(ll.lat*PB)+':'+Math.floor(ll.lng*PB);
    if(blq[k]){ delete blq[k]; gBlq.removeLayer(cBlq[k]); delete cBlq[k]; } else { blq[k]=1; desBlq(k); }
    info(); enviar();
  } else if(ferr==='testar'){
    var d=km(ini.lat,ini.lng,ll.lat,ll.lng), motivo='';
    if(maxKm&&d>maxKm) motivo='fora do raio ('+maxKm+' km)';
    else if(blq[Math.floor(ll.lat*PB)+':'+Math.floor(ll.lng*PB)]) motivo='lugar bloqueado';
    else if(Object.keys(pin).length&&!pin['a'+passo+':'+Math.floor(ll.lat*passo)+':'+Math.floor(ll.lng*passo)]) motivo='fora da área pintada';
    if(teste) m.removeLayer(teste);
    teste=L.marker(ll).addTo(m);
    info(motivo?'❌ Não entrega aqui ('+d.toFixed(1)+' km): '+motivo:'✅ Entrega aqui ('+d.toFixed(1)+' km)');
  }
}
m.on('click',function(e){ clicou(e.latlng); });
var el=m.getContainer(), arrastando=false;
function llDe(ev){ return m.mouseEventToLatLng(ev); }
el.addEventListener('pointerdown',function(ev){ if(ferr!=='pincel'&&ferr!=='borracha') return; arrastando=true; pintarEm(llDe(ev)); ev.preventDefault(); },true);
el.addEventListener('pointermove',function(ev){ if(arrastando){ pintarEm(llDe(ev)); ev.preventDefault(); } },true);
['pointerup','pointercancel','pointerleave'].forEach(function(n){ el.addEventListener(n,function(){ arrastando=false; },true); });
function usar(f){
  ferr=f; var p=(f==='pincel'||f==='borracha');
  if(p){ m.dragging.disable(); m.touchZoom.disable(); m.doubleClickZoom.disable(); el.classList.add('pintando'); }
  else { m.dragging.enable(); m.touchZoom.enable(); m.doubleClickZoom.enable(); el.classList.remove('pintando'); }
  document.querySelectorAll('#bar button[data-f]').forEach(function(b){ b.className=b.getAttribute('data-f')===f?'on':''; });
  grade();
  var dicas={mover:'Arraste para mover o mapa.',pincel:'Arraste o dedo para pintar onde você entrega (verde).',borracha:'Arraste o dedo sobre o verde para apagar.',bloquear:'Toque para bloquear/liberar um pedaço (~550 m, vermelho).',testar:'Toque num lugar para ver se a loja entrega lá.'};
  info(dicas[f]);
}
document.querySelectorAll('#bar button[data-f]').forEach(function(b){ b.onclick=function(ev){ ev.stopPropagation(); usar(b.getAttribute('data-f')); }; });
L.DomEvent.disableClickPropagation(document.getElementById('bar'));
var sel=document.getElementById('grade');
ini.passos.forEach(function(g){ var o=document.createElement('option'); o.value=g.passo; o.text='Grade '+g.rotulo; if(g.passo===passo) o.selected=true; sel.appendChild(o); });
sel.onchange=function(){
  var novo=parseInt(sel.value,10), velho=passo, nv={};
  Object.keys(pin).forEach(function(k){ var p=k.split(':'), i=+p[1], j=+p[2];
    if(novo>=velho){ var f=novo/velho; for(var a=Math.floor(i*f);a<Math.ceil((i+1)*f);a++) for(var b=Math.floor(j*f);b<Math.ceil((j+1)*f);b++){
        var la=(a+0.5)/novo, ln=(b+0.5)/novo; if(Math.floor(la*velho)===i&&Math.floor(ln*velho)===j) nv['a'+novo+':'+a+':'+b]=1; } }
    else nv['a'+novo+':'+Math.floor((i+0.5)/velho*novo)+':'+Math.floor((j+0.5)/velho*novo)]=1; });
  passo=novo; pin=nv; redesenha(); enviar();
};
document.getElementById('tam').onchange=function(){ tam=parseInt(this.value,10)||0; };
document.getElementById('limpar').onclick=function(ev){ ev.stopPropagation(); if(confirm('Apagar toda a área pintada?')){ pin={}; redesenha(); enviar(); } };
redesenha(); usar(Object.keys(pin).length?'mover':'pincel');
</script></body></html>`;
}

export default function AreaEntregaMapa({ visivel, lat, lng, aneis, bloqueadas, onFechar, onConfirmar }) {
  const insets = useSafeAreaInsets();
  const atual = useRef(bloqueadas || []);
  const contar = (l) => ({ b: l.filter((k) => k[0] !== 'a').length, p: l.filter((k) => k[0] === 'a').length });
  const [qtd, setQtd] = useState(contar(bloqueadas || []));

  const pagina = useMemo(() => {
    const maior = Math.max(1, ...(aneis || []).map((a) => a.km));
    const zoom = maior <= 2 ? 14 : maior <= 5 ? 13 : maior <= 10 ? 12 : 11;
    return html({ lat, lng, zoom, aneis: aneis || [], lista: bloqueadas || [], passos: PASSOS_GRADE });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visivel]);

  useEffect(() => { if (visivel) { atual.current = bloqueadas || []; setQtd(contar(bloqueadas || [])); } }, [visivel]);

  function recebeu(texto) {
    try { const o = JSON.parse(texto); atual.current = o.lista || []; setQtd(contar(atual.current)); } catch (e) { /* ignora */ }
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
        <Text style={st.dica}>Os círculos são as suas faixas de km. Use o pincel para pintar onde você entrega (verde) e a borracha para apagar. Com pintura, só entrega no verde. "Bloquear" marca pedaços em vermelho.</Text>
        <View style={{ flex: 1 }}>
          {Platform.OS === 'web'
            ? React.createElement('iframe', { srcDoc: pagina, style: { border: 0, width: '100%', height: '100%' }, title: 'Área de entrega' })
            : <WebView originWhitelist={['*']} source={{ html: pagina }} onMessage={(e) => recebeu(e.nativeEvent.data)} style={{ flex: 1 }} />}
        </View>
        <View style={[st.rodape, { paddingBottom: 14 + insets.bottom }]}>
          <Text style={st.info}>{qtd.p ? `Área pintada: ${qtd.p} quadradinho(s)` : 'Sem pintura (entrega em todo o círculo)'}{qtd.b ? ` • ${qtd.b} bloqueado(s)` : ''}</Text>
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
