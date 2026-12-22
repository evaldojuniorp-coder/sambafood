import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet, Platform } from 'react-native';
import { WebView } from 'react-native-webview';
import { supabase } from '../lib/supabase';

// Formulário de cartão do Mercado Pago (Card Payment Brick) dentro do app.
// Os dados do cartão vão direto para o Mercado Pago, que devolve um token.
// O app só manda o token para a função criar-pagamento-split, que cobra na conta da loja.
//
// props: pedidoId, chavePublica, valor, email, onResultado({ status, status_detail }), onFechar()
export default function CartaoMercadoPago({ pedidoId, chavePublica, valor, email, onResultado, onFechar }) {
  const web = useRef(null);
  const [pronto, setPronto] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<script src="https://sdk.mercadopago.com/js/v2"></script>
<style>body{margin:0;padding:12px;font-family:sans-serif;background:#fff}</style></head><body>
<div id="cartao"></div>
<script>
  function enviar(o){ var t = JSON.stringify(o); if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(t); else window.parent.postMessage({ sambafoodCartao: t }, '*'); }
  var resolver = null;
  window.terminar = function(ok){ if(!resolver) return; ok ? resolver.resolve() : resolver.reject(); resolver = null; };
  try {
    var mp = new MercadoPago(${JSON.stringify(chavePublica)}, { locale: 'pt-BR' });
    mp.bricks().create('cardPayment', 'cartao', {
      initialization: { amount: ${Number(valor)}, payer: { email: ${JSON.stringify(email || '')} } },
      customization: { paymentMethods: { maxInstallments: 1 }, visual: { style: { theme: 'default' } } },
      callbacks: {
        onReady: function(){ enviar({ tipo: 'pronto' }); },
        onSubmit: function(dados){
          return new Promise(function(resolve, reject){ resolver = { resolve: resolve, reject: reject }; enviar({ tipo: 'pagar', dados: dados }); });
        },
        onError: function(e){ enviar({ tipo: 'erro', msg: String((e && e.message) || e) }); }
      }
    });
  } catch (e) { enviar({ tipo: 'erro', msg: String(e.message || e) }); }
</script></body></html>`;

  async function aoReceber(ev) {
    let m = {};
    try { m = JSON.parse(ev.nativeEvent.data); } catch (e) { return; }
    if (m.tipo === 'pronto') setPronto(true);
    if (m.tipo === 'erro') console.log('Brick MP:', m.msg);
    if (m.tipo !== 'pagar') return;

    setEnviando(true);
    const { data, error } = await supabase.functions.invoke('criar-pagamento-split', {
      body: { pedidoId, acao: 'pagar_cartao', cartao: m.dados },
    });
    setEnviando(false);
    const status = error ? 'rejected' : data?.status;
    const ok = status === 'approved' || status === 'in_process';
    if (Platform.OS === 'web') { try { web.current?.contentWindow?.terminar?.(ok); } catch (e) {} }
    else web.current?.injectJavaScript(`window.terminar(${ok}); true;`);
    onResultado({ status: status || 'rejected', status_detail: data?.status_detail || error?.message });
  }

  // Navegador: o formulário fica num iframe e conversa com a página por postMessage
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
    const ouvir = (e) => {
      if (!e.data || typeof e.data.sambafoodCartao !== 'string') return;
      if (web.current && e.source !== web.current.contentWindow) return;
      aoReceber({ nativeEvent: { data: e.data.sambafoodCartao } });
    };
    window.addEventListener('message', ouvir);
    return () => window.removeEventListener('message', ouvir);
  });

  return (
    <View style={st.fundo}>
      <View style={st.caixa}>
        <Text style={st.titulo}>💳 Pagar com cartão</Text>
        <Text style={st.valor}>R$ {Number(valor).toFixed(2).replace('.', ',')}</Text>
        <View style={{ flex: 1 }}>
          {Platform.OS === 'web' ? (
            React.createElement('iframe', {
              ref: web,
              srcDoc: html,
              title: 'Pagamento com cartão',
              allow: 'payment',
              style: { width: '100%', height: '100%', border: 0 },
            })
          ) : (
            <WebView
              ref={web}
              originWhitelist={['*']}
              source={{ html, baseUrl: 'https://evaldojuniorp-coder.github.io' }}
              onMessage={aoReceber}
              javaScriptEnabled
              domStorageEnabled
            />
          )}
          {(!pronto || enviando) && (
            <View style={st.carregando}>
              <ActivityIndicator size="large" color="#EA1D2C" />
              <Text style={{ marginTop: 8, color: '#555' }}>{enviando ? 'Processando pagamento...' : 'Carregando formulário seguro...'}</Text>
            </View>
          )}
        </View>
        <Text style={st.seguro}>🔒 Os dados do cartão vão direto para o Mercado Pago.</Text>
        <TouchableOpacity style={st.cancelar} onPress={onFechar} disabled={enviando}>
          <Text style={{ color: '#EA1D2C', fontWeight: 'bold' }}>Cancelar</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  fundo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  caixa: { height: '88%', backgroundColor: '#FFF', borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 14 },
  titulo: { fontSize: 18, fontWeight: 'bold', color: '#222' },
  valor: { fontSize: 22, fontWeight: 'bold', color: '#EA1D2C', marginBottom: 6 },
  carregando: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center' },
  seguro: { fontSize: 12, color: '#777', textAlign: 'center', marginTop: 6 },
  cancelar: { padding: 12, alignItems: 'center' },
});
