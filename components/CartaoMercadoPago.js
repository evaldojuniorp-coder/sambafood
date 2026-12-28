import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet, Platform, Switch, ScrollView } from 'react-native';
import { WebView } from 'react-native-webview';
import { supabase } from '../lib/supabase';
import { avisar, confirmar } from '../lib/avisar';

// Pagamento com cartão do Mercado Pago dentro do app.
// - Cartão novo: Card Payment Brick. Os dados do cartão vão direto para o Mercado Pago, que devolve um token.
// - Cartão salvo (v35): o cliente escolhe o cartão (bandeira + final) e digita só o CVV. O token é gerado
//   pelo SDK do Mercado Pago com o id do cartão + CVV (mp.fields.createCardToken).
// O app só manda o token para a função criar-pagamento-split, que cobra na conta da loja (split).
// O cartão salvo fica no Mercado Pago; o SambaFood não guarda número, validade nem CVV.
//
// props: pedidoId, lojaId, chavePublica, valor, email, cartoes (salvos), onResultado({ status, status_detail }), onFechar()
export default function CartaoMercadoPago({ pedidoId, lojaId, chavePublica, valor, email, cartoes: cartoesIniciais, onResultado, onFechar }) {
  const web = useRef(null);
  const [cartoes, setCartoes] = useState(cartoesIniciais || []);
  const [modo, setModo] = useState((cartoesIniciais || []).length ? 'salvo' : 'novo');
  const [selecionado, setSelecionado] = useState((cartoesIniciais || [])[0]?.id || null);
  const [salvar, setSalvar] = useState(true);
  const [pronto, setPronto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [removendo, setRemovendo] = useState(null);

  const cartaoSel = cartoes.find((c) => c.id === selecionado) || null;
  const valorTxt = Number(valor).toFixed(2).replace('.', ',');

  const enviarJs = `function enviar(o){ var t = JSON.stringify(o); if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(t); else window.parent.postMessage({ sambafoodCartao: t }, '*'); }`;

  const htmlNovo = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<script src="https://sdk.mercadopago.com/js/v2"></script>
<style>body{margin:0;padding:12px;font-family:sans-serif;background:#fff}</style></head><body>
<div id="cartao"></div>
<script>
  ${enviarJs}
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

  // Só o campo do CVV (do próprio Mercado Pago) + botão Pagar
  const htmlCvv = cartaoSel ? `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<script src="https://sdk.mercadopago.com/js/v2"></script>
<style>
  body{margin:0;padding:4px 2px;font-family:sans-serif;background:#fff;color:#222}
  label{font-size:14px;color:#555}
  .campo{height:46px;border:1px solid #D9D9DE;border-radius:12px;padding:0 12px;margin-top:6px;box-sizing:border-box}
  #erro{color:#C62828;font-size:13px;min-height:18px;margin-top:6px}
  button{width:100%;padding:14px;border:0;border-radius:999px;background:#EA1D2C;color:#fff;font-weight:bold;font-size:16px;margin-top:4px}
  button:disabled{opacity:.6}
</style></head><body>
<label>Código de segurança (CVV) do cartão final ${String(cartaoSel.final || '')}</label>
<div id="cvv" class="campo"></div>
<div id="erro"></div>
<button id="pagar">Pagar R$ ${valorTxt}</button>
<script>
  ${enviarJs}
  var btn = document.getElementById('pagar'), erro = document.getElementById('erro');
  window.terminar = function(ok){ if (!ok) { btn.disabled = false; erro.textContent = 'Pagamento não aprovado. Confira o CVV ou use outro cartão.'; } };
  try {
    var mp = new MercadoPago(${JSON.stringify(chavePublica)}, { locale: 'pt-BR' });
    var campo = mp.fields.create('securityCode', { placeholder: 'CVV' }).mount('cvv');
    campo.on('ready', function(){ enviar({ tipo: 'pronto' }); });
    btn.onclick = function(){
      erro.textContent = ''; btn.disabled = true;
      mp.fields.createCardToken({ cardId: ${JSON.stringify(cartaoSel.id)} })
        .then(function(t){ enviar({ tipo: 'pagar', dados: { token: t.id, cartao_id: ${JSON.stringify(cartaoSel.id)} } }); })
        .catch(function(){ btn.disabled = false; erro.textContent = 'Confira o código de segurança.'; });
    };
  } catch (e) { enviar({ tipo: 'erro', msg: String(e.message || e) }); }
</script></body></html>` : '';

  const html = modo === 'salvo' ? htmlCvv : htmlNovo;
  const chaveFrame = modo === 'salvo' ? `cvv-${selecionado}` : 'novo';

  function trocarModo(novo, idCartao) {
    setPronto(false);
    setModo(novo);
    if (idCartao !== undefined) setSelecionado(idCartao);
  }

  async function aoReceber(ev) {
    let m = {};
    try { m = JSON.parse(ev.nativeEvent.data); } catch (e) { return; }
    if (m.tipo === 'pronto') setPronto(true);
    if (m.tipo === 'erro') console.log('Cartão MP:', m.msg);
    if (m.tipo !== 'pagar') return;

    setEnviando(true);
    const cartao = m.dados?.cartao_id ? m.dados : { ...m.dados, salvar };
    const { data, error } = await supabase.functions.invoke('criar-pagamento-split', {
      body: { pedidoId, acao: 'pagar_cartao', cartao },
    });
    setEnviando(false);
    const status = error ? 'rejected' : data?.status;
    const ok = status === 'approved' || status === 'in_process';
    if (Platform.OS === 'web') { try { web.current?.contentWindow?.terminar?.(ok); } catch (e) {} }
    else web.current?.injectJavaScript(`window.terminar(${ok}); true;`);
    onResultado({ status: status || 'rejected', status_detail: data?.status_detail || error?.message, cartao_salvo: !!data?.cartao_salvo });
  }

  async function remover(c) {
    if (!(await confirmar('Remover cartão?', `${c.bandeira} final ${c.final} sai dos seus cartões salvos nesta loja.`, 'Remover'))) return;
    setRemovendo(c.id);
    const { data, error } = await supabase.functions.invoke('cartoes-salvos', { body: { lojaId, acao: 'remover', cartaoId: c.id } });
    setRemovendo(null);
    if (error || !data?.ok) return avisar('Não foi possível remover', data?.erro || 'Tente de novo em alguns instantes.');
    const resto = data.cartoes || cartoes.filter((x) => x.id !== c.id);
    setCartoes(resto);
    if (!resto.length) trocarModo('novo', null);
    else if (selecionado === c.id) trocarModo('salvo', resto[0].id);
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

  const quadro = Platform.OS === 'web' ? (
    React.createElement('iframe', {
      key: chaveFrame,
      ref: web,
      srcDoc: html,
      title: 'Pagamento com cartão',
      allow: 'payment',
      style: { width: '100%', height: '100%', border: 0 },
    })
  ) : (
    <WebView
      key={chaveFrame}
      ref={web}
      originWhitelist={['*']}
      source={{ html, baseUrl: 'https://evaldojuniorp-coder.github.io' }}
      onMessage={aoReceber}
      javaScriptEnabled
      domStorageEnabled
    />
  );

  return (
    <View style={st.fundo}>
      <View style={st.caixa}>
        <Text style={st.titulo}>Pagar com cartão</Text>
        <Text style={st.valor}>R$ {valorTxt}</Text>

        {modo === 'salvo' && (
          <ScrollView style={{ maxHeight: 210, flexGrow: 0 }}>
            <Text style={st.sub}>Seus cartões salvos nesta loja</Text>
            {cartoes.map((c) => {
              const ativo = c.id === selecionado;
              return (
                <View key={c.id} style={[st.cartao, ativo && st.cartaoAtivo]}>
                  <TouchableOpacity style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }} onPress={() => ativo || trocarModo('salvo', c.id)} disabled={enviando}>
                    <View style={[st.radio, ativo && st.radioAtivo]} />
                    <View>
                      <Text style={st.cartaoNome}>{String(c.bandeira).toUpperCase()} final {c.final}</Text>
                      {c.validade ? <Text style={st.cartaoInfo}>Validade {c.validade}</Text> : null}
                    </View>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => remover(c)} disabled={!!removendo || enviando} style={{ padding: 6 }}>
                    <Text style={st.remover}>{removendo === c.id ? 'Removendo...' : 'Remover'}</Text>
                  </TouchableOpacity>
                </View>
              );
            })}
            <TouchableOpacity style={st.outro} onPress={() => trocarModo('novo')} disabled={enviando}>
              <Text style={st.outroTxt}>Usar outro cartão</Text>
            </TouchableOpacity>
          </ScrollView>
        )}

        {modo === 'novo' && (
          <View style={st.linhaSalvar}>
            <Text style={st.txtSalvar}>Salvar este cartão para as próximas compras nesta loja</Text>
            <Switch value={salvar} onValueChange={setSalvar} trackColor={{ true: '#EA1D2C' }} />
          </View>
        )}

        <View style={{ flex: 1, marginTop: 6 }}>
          {quadro}
          {(!pronto || enviando) && (
            <View style={st.carregando}>
              <ActivityIndicator size="large" color="#EA1D2C" />
              <Text style={{ marginTop: 8, color: '#555' }}>{enviando ? 'Processando pagamento...' : 'Carregando formulário seguro...'}</Text>
            </View>
          )}
        </View>

        {modo === 'novo' && cartoes.length > 0 && (
          <TouchableOpacity style={st.outro} onPress={() => trocarModo('salvo', selecionado || cartoes[0].id)} disabled={enviando}>
            <Text style={st.outroTxt}>Voltar para os cartões salvos</Text>
          </TouchableOpacity>
        )}
        <Text style={st.seguro}>Os dados do cartão ficam no Mercado Pago. O SambaFood não guarda o número nem o CVV.</Text>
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
  sub: { fontSize: 14, color: '#4A4A52', fontWeight: '600', marginBottom: 6 },
  cartao: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#ECECEF', borderRadius: 12, padding: 10, marginBottom: 8 },
  cartaoAtivo: { borderColor: '#EA1D2C', backgroundColor: '#FFEDEE' },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: '#A3A3AD', marginRight: 10 },
  radioAtivo: { borderColor: '#EA1D2C', backgroundColor: '#EA1D2C' },
  cartaoNome: { fontSize: 15, fontWeight: '700', color: '#1A1A1A' },
  cartaoInfo: { fontSize: 12, color: '#7A7A85' },
  remover: { color: '#C62828', fontWeight: '600', fontSize: 13 },
  outro: { paddingVertical: 10, alignItems: 'center' },
  outroTxt: { color: '#1E88E5', fontWeight: '700' },
  linhaSalvar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 4 },
  txtSalvar: { flex: 1, fontSize: 14, color: '#4A4A52' },
  carregando: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center' },
  seguro: { fontSize: 12, color: '#777', textAlign: 'center', marginTop: 6 },
  cancelar: { padding: 12, alignItems: 'center' },
});
