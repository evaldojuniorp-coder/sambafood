import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, Alert, ActivityIndicator, Linking, Switch,
} from 'react-native';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';

export default function LojistaScreen() {
  const router = useRouter();
  const [aba, setAba] = useState('pedidos');
  const [carregando, setCarregando] = useState(true);
  const [userId, setUserId] = useState(null);
  const [loja, setLoja] = useState(null);

  const [nomeLoja, setNomeLoja] = useState('');
  const [categoriaLoja, setCategoriaLoja] = useState('Lanches');
  const [chavePix, setChavePix] = useState('');
  const [latLoja, setLatLoja] = useState(null);
  const [lngLoja, setLngLoja] = useState(null);
  const [aberta, setAberta] = useState(true);

  const [tipoFrete, setTipoFrete] = useState('fixo');
  const [freteFixoValor, setFreteFixoValor] = useState('5.00');
  const [freteGratisAcima, setFreteGratisAcima] = useState('');
  const [freteBaseValor, setFreteBaseValor] = useState('4.00');
  const [freteBaseKm, setFreteBaseKm] = useState('2.0');
  const [freteAdicionalKm, setFreteAdicionalKm] = useState('1.50');
  const [raioMaximoKm, setRaioMaximoKm] = useState('10.0');

  const [produtos, setProdutos] = useState([]);
  const [editandoId, setEditandoId] = useState(null);
  const [prodNome, setProdNome] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodPreco, setProdPreco] = useState('');
  const [prodCategoria, setProdCategoria] = useState('Lanches');
  const [pedidos, setPedidos] = useState([]);

  useEffect(() => { iniciar(); }, []);

  async function iniciar() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return router.replace('/');
    setUserId(user.id);
    await carregarLoja(user.id);
    setCarregando(false);
  }

  async function carregarLoja(uid) {
    const { data } = await supabase.from('lojas').select('*').eq('dono_id', uid).single();
    if (data) {
      setLoja(data);
      setNomeLoja(data.nome);
      setCategoriaLoja(data.categoria || 'Lanches');
      setChavePix(data.chave_pix || '');
      setLatLoja(data.latitude);
      setLngLoja(data.longitude);
      setAberta(data.aberta);
      setTipoFrete(data.tipo_frete || 'fixo');
      setFreteFixoValor(String(data.frete_fixo_valor ?? '5.00'));
      setFreteGratisAcima(data.frete_gratis_acima ? String(data.frete_gratis_acima) : '');
      setFreteBaseValor(String(data.frete_base_valor ?? '4.00'));
      setFreteBaseKm(String(data.frete_base_km ?? '2.0'));
      setFreteAdicionalKm(String(data.frete_adicional_km ?? '1.50'));
      setRaioMaximoKm(String(data.raio_maximo_km ?? '10.0'));
      carregarProdutos(data.id);
      carregarPedidos(data.id);
      escutarPedidos(data.id, uid);
    } else {
      setAba('config');
    }
  }

  function escutarPedidos(lojaId, uid) {
    supabase.channel(`pedidos-loja-${Date.now()}`).on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pedidos', filter: `loja_id=eq.${lojaId}` },
      () => { carregarPedidos(lojaId); carregarLoja(uid); }
    ).subscribe();
  }

  async function carregarProdutos(lojaId) {
    const { data } = await supabase.from('produtos').select('*').eq('loja_id', lojaId).order('criado_em', { ascending: false });
    if (data) setProdutos(data);
  }

  async function carregarPedidos(lojaId) {
    const { data } = await supabase.from('pedidos').select('*, pedido_itens(*), perfis(nome, telefone)').eq('loja_id', lojaId).order('criado_em', { ascending: false });
    if (data) setPedidos(data);
  }

  async function capturarGpsLoja() {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return Alert.alert('Permissão negada', 'Ative o GPS.');
    const loc = await Location.getCurrentPositionAsync({});
    setLatLoja(loc.coords.latitude);
    setLngLoja(loc.coords.longitude);
    Alert.alert('Sucesso', 'Localização GPS da loja capturada!');
  }

  async function salvarLoja() {
    if (!nomeLoja || !latLoja) return Alert.alert('Atenção', 'Preencha o nome e capture o GPS da loja.');
    const dados = {
      dono_id: userId, nome: nomeLoja.trim(), categoria: categoriaLoja.trim(),
      chave_pix: chavePix.trim(), latitude: latLoja, longitude: lngLoja, aberta,
      tipo_frete: tipoFrete,
      frete_fixo_valor: parseFloat(freteFixoValor.replace(',', '.')) || 0,
      frete_gratis_acima: freteGratisAcima ? parseFloat(freteGratisAcima.replace(',', '.')) : null,
      frete_base_valor: parseFloat(freteBaseValor.replace(',', '.')) || 0,
      frete_base_km: parseFloat(freteBaseKm.replace(',', '.')) || 2,
      frete_adicional_km: parseFloat(freteAdicionalKm.replace(',', '.')) || 0,
      raio_maximo_km: parseFloat(raioMaximoKm.replace(',', '.')) || 10,
    };
    const res = loja
      ? await supabase.from('lojas').update(dados).eq('id', loja.id)
      : await supabase.from('lojas').insert(dados);

    if (res.error) Alert.alert('Erro', res.error.message);
    else {
      Alert.alert('Salvo!', 'Dados da loja atualizados.');
      carregarLoja(userId);
      if (!loja) setAba('cardapio');
    }
  }

  async function salvarProduto() {
    if (!prodNome || !prodPreco) return Alert.alert('Atenção', 'Informe nome e preço.');
    const payload = {
      loja_id: loja.id, nome: prodNome.trim(), descricao: prodDesc.trim(),
      preco: parseFloat(prodPreco.replace(',', '.')), categoria: prodCategoria.trim() || 'Geral',
    };
    if (editandoId) {
      await supabase.from('produtos').update(payload).eq('id', editandoId);
      setEditandoId(null);
    } else {
      await supabase.from('produtos').insert(payload);
    }
    setProdNome(''); setProdDesc(''); setProdPreco('');
    carregarProdutos(loja.id);
  }

  function enviarParaMotoboy(p) {
    const mapa = `https://google.com{p.cliente_lat},${p.cliente_lng}`;
    const rastreio = `sambafood://entregador?token=${p.token_entregador}`;
    const msg = `🛵 *ENTREGA - ${loja.nome}*\n👤 Cliente: ${p.perfis?.nome}\n📍 Endereço: ${p.endereco_entrega}\n🗺️ GPS: ${mapa}\n💰 ${p.metodo_pagamento === 'entrega' ? `COBRAR: R$ ${Number(p.total_cliente).toFixed(2)}` : 'PAGO NO APP'}\n📡 Rastreio: ${rastreio}`;
    Linking.openURL(`https://wa.me{encodeURIComponent(msg)}`);
  }

  function conectarMercadoPago() {
    const clientId = '7641405556616639';
    const redirectUri = encodeURIComponent('https://jpitwlosmrvkgdlveawt.supabase.co/functions/v1/mp-oauth');
    const baseAuth = 'https://' + 'https://mercadopago.com.br/authorization';
    const url = `${baseAuth}?client_id=${clientId}&response_type=code&platform_id=mp&state=${loja.id}&redirect_uri=${redirectUri}`;
    Linking.openURL(url);
  }

  
  if (carregando) return <View style={s.centro}><ActivityIndicator size="large" color="#EA1D2C" /></View>;

  return (
    <View style={s.container}>
      <View style={s.tabs}>
        {['pedidos', 'cardapio', 'config'].map((t) => (
          <TouchableOpacity key={t} style={[s.tab, aba === t && s.tabAtiva]} onPress={() => setAba(t)}>
            <Text style={[s.tabTxt, aba === t && s.tabTxtAtiva]}>
              {t === 'pedidos' ? 'Pedidos' : t === 'cardapio' ? 'Cardápio' : 'Loja & Frete'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView contentContainerStyle={s.scroll}>
        {aba === 'pedidos' && (
          !loja ? <Text style={s.aviso}>Cadastre sua loja na aba "Loja & Frete".</Text> :
          pedidos.length === 0 ? <Text style={s.aviso}>Nenhum pedido recebido.</Text> :
          pedidos.map((p) => (
            <View key={p.id} style={s.card}>
              <View style={s.rowBetween}>
                <Text style={s.titulo}>Pedido #{p.id.slice(0, 6).toUpperCase()}</Text>
                <Text style={s.badge}>{p.status.toUpperCase()}</Text>
              </View>
              <Text style={s.txt}>👤 {p.perfis?.nome} ({p.perfis?.telefone})</Text>
              <Text style={s.txt}>📍 {p.endereco_entrega}</Text>
              <Text style={s.txt}>💳 {p.metodo_pagamento === 'entrega' ? 'Na Entrega' : 'Pago Online'} | Total: R$ {Number(p.total_cliente).toFixed(2)}</Text>
              <Text style={s.verde}>✅ Seu ganho líquido: R$ {Number(p.repasse_lojista).toFixed(2)}</Text>
              <View style={s.boxItens}>
                {p.pedido_itens?.map((i) => (
                  <Text key={i.id} style={s.txt}>{i.quantidade}x {i.nome_produto} (R$ {Number(i.preco_unitario).toFixed(2)})</Text>
                ))}
              </View>
              <View style={s.rowGap}>
                {p.status === 'pendente' && (
                  <TouchableOpacity style={s.btnAcao} onPress={() => supabase.from('pedidos').update({ status: 'preparo' }).eq('id', p.id).then(() => carregarPedidos(loja.id))}>
                    <Text style={s.txtBranco}>Aceitar Pedido</Text>
                  </TouchableOpacity>
                )}
                {p.status === 'preparo' && (
                  <TouchableOpacity style={s.btnAcao} onPress={() => supabase.from('pedidos').update({ status: 'saiu_entrega' }).eq('id', p.id).then(() => carregarPedidos(loja.id))}>
                    <Text style={s.txtBranco}>Saiu p/ Entrega</Text>
                  </TouchableOpacity>
                )}
                {p.status === 'saiu_entrega' && (
                  <>
                    <TouchableOpacity style={[s.btnAcao, { backgroundColor: '#25D366' }]} onPress={() => enviarParaMotoboy(p)}>
                      <Text style={s.txtBranco}>📲 Motoboy</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btnAcao, { backgroundColor: '#1E88E5' }]} onPress={() => supabase.from('pedidos').update({ status: 'entregue' }).eq('id', p.id).then(() => { carregarPedidos(loja.id); carregarLoja(userId); })}>
                      <Text style={s.txtBranco}>Concluir</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            </View>
          ))
        )}

        {aba === 'cardapio' && (
          !loja ? <Text style={s.aviso}>Cadastre sua loja primeiro.</Text> : (
            <>
              <View style={s.card}>
                <Text style={s.titulo}>{editandoId ? 'Editar Produto' : 'Novo Produto'}</Text>
                <TextInput style={s.input} placeholder="Nome do produto" value={prodNome} onChangeText={setProdNome} />
                <TextInput style={s.input} placeholder="Descrição" value={prodDesc} onChangeText={setProdDesc} />
                <View style={s.rowGap}>
                  <TextInput style={[s.input, { flex: 1 }]} placeholder="Preço (ex: 25.00)" keyboardType="decimal-pad" value={prodPreco} onChangeText={setProdPreco} />
                  <TextInput style={[s.input, { flex: 1 }]} placeholder="Categoria" value={prodCategoria} onChangeText={setProdCategoria} />
                </View>
                <TouchableOpacity style={s.btnPrincipal} onPress={salvarProduto}>
                  <Text style={s.txtBranco}>{editandoId ? 'Salvar Alterações' : '+ Adicionar Produto'}</Text>
                </TouchableOpacity>
              </View>

              {produtos.map((prod) => (
                <View key={prod.id} style={s.card}>
                  <View style={s.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.titulo}>{prod.nome}</Text>
                      <Text style={s.txt}>{prod.descricao}</Text>
                      <Text style={s.preco}>R$ {Number(prod.preco).toFixed(2)}</Text>
                    </View>
                    <Switch value={prod.disponivel} onValueChange={() => supabase.from('produtos').update({ disponivel: !prod.disponivel }).eq('id', prod.id).then(() => carregarProdutos(loja.id))} />
                  </View>
                  <View style={s.rowGap}>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#555' }]} onPress={() => { setEditandoId(prod.id); setProdNome(prod.nome); setProdDesc(prod.descricao || ''); setProdPreco(String(prod.preco)); setProdCategoria(prod.categoria || 'Geral'); }}>
                      <Text style={s.txtBranco}>Editar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#C62828' }]} onPress={() => supabase.from('produtos').delete().eq('id', prod.id).then(() => carregarProdutos(loja.id))}>
                      <Text style={s.txtBranco}>Excluir</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </>
          )
        )}

        {aba === 'config' && (
          <>
            {loja && (
              <View style={[s.card, { borderLeftWidth: 5, borderLeftColor: Number(loja.saldo_carteira) >= 0 ? '#2E7D32' : '#C62828' }]}>
                <Text style={s.titulo}>💰 Carteira Virtual (Compensação)</Text>
                <Text style={s.saldo}>R$ {Number(loja.saldo_carteira).toFixed(2)}</Text>
                <Text style={s.txt}>{Number(loja.saldo_carteira) >= 0 ? 'Saldo disponível para repasse via Pix.' : 'Comissões de vendas na entrega a abater nas próximas vendas online.'}</Text>
              </View>
            )}

            <View style={s.card}>
              <Text style={s.titulo}>🏪 Dados da Loja</Text>
              <View style={s.rowBetween}>
                <Text style={s.txt}>Loja Aberta:</Text>
                <Switch value={aberta} onValueChange={setAberta} />
              </View>
              <TextInput style={s.input} placeholder="Nome do Estabelecimento" value={nomeLoja} onChangeText={setNomeLoja} />
              <TextInput style={s.input} placeholder="Categoria (Lanches, Pizzaria, Açaí...)" value={categoriaLoja} onChangeText={setCategoriaLoja} />
              <TextInput style={s.input} placeholder="Sua Chave Pix para receber" value={chavePix} onChangeText={setChavePix} />
                           <TouchableOpacity style={s.btnGps} onPress={capturarGpsLoja}>
                <Text style={s.txtBranco}>{latLoja ? '📍 GPS Salvo (Atualizar)' : '📍 Marcar GPS da Loja'}</Text>
              </TouchableOpacity>

              {loja && (
                <TouchableOpacity
                  style={[s.btnGps, { backgroundColor: loja.mp_access_token ? '#2E7D32' : '#009EE3', marginTop: 8 }]}
                  onPress={conectarMercadoPago}
                >
                  <Text style={s.txtBranco}>
                    {loja.mp_access_token ? '✅ Mercado Pago Conectado (Split Ativo)' : '💳 Conectar Conta Mercado Pago'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>


            <View style={s.card}>
              <Text style={s.titulo}>🛵 Entrega (100% do Lojista)</Text>
              <View style={s.rowGap}>
                <TouchableOpacity style={[s.btnTipo, tipoFrete === 'fixo' && s.btnTipoAtivo]} onPress={() => setTipoFrete('fixo')}>
                  <Text style={tipoFrete === 'fixo' ? s.txtBranco : s.txtEscuro}>Taxa Fixa</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.btnTipo, tipoFrete === 'distancia' && s.btnTipoAtivo]} onPress={() => setTipoFrete('distancia')}>
                  <Text style={tipoFrete === 'distancia' ? s.txtBranco : s.txtEscuro}>Por Distância</Text>
                </TouchableOpacity>
              </View>

              {tipoFrete === 'fixo' ? (
                <>
                  <TextInput style={s.input} placeholder="Valor fixo (R$)" keyboardType="decimal-pad" value={freteFixoValor} onChangeText={setFreteFixoValor} />
                  <TextInput style={s.input} placeholder="Frete grátis acima de R$ (opcional)" keyboardType="decimal-pad" value={freteGratisAcima} onChangeText={setFreteGratisAcima} />
                </>
              ) : (
                <>
                  <View style={s.rowGap}>
                    <TextInput style={[s.input, { flex: 1 }]} placeholder="Taxa Base (R$)" keyboardType="decimal-pad" value={freteBaseValor} onChangeText={setFreteBaseValor} />
                    <TextInput style={[s.input, { flex: 1 }]} placeholder="Até quantos KM" keyboardType="decimal-pad" value={freteBaseKm} onChangeText={setFreteBaseKm} />
                  </View>
                  <View style={s.rowGap}>
                    <TextInput style={[s.input, { flex: 1 }]} placeholder="R$ por KM extra" keyboardType="decimal-pad" value={freteAdicionalKm} onChangeText={setFreteAdicionalKm} />
                    <TextInput style={[s.input, { flex: 1 }]} placeholder="Raio Máx (KM)" keyboardType="decimal-pad" value={raioMaximoKm} onChangeText={setRaioMaximoKm} />
                  </View>
                </>
              )}
              <TouchableOpacity style={s.btnPrincipal} onPress={salvarLoja}>
                <Text style={s.txtBranco}>Salvar Configurações</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity style={s.btnSair} onPress={() => supabase.auth.signOut().then(() => router.replace('/'))}>
              <Text style={s.txtSair}>Sair da Conta</Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F5F5' },
  centro: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  tabs: { flexDirection: 'row', backgroundColor: '#FFF', elevation: 2 },
  tab: { flex: 1, padding: 14, alignItems: 'center', borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabAtiva: { borderBottomColor: '#EA1D2C' },
  tabTxt: { fontWeight: '600', color: '#666' },
  tabTxtAtiva: { color: '#EA1D2C', fontWeight: 'bold' },
  scroll: { padding: 16, paddingBottom: 40 },
  aviso: { textAlign: 'center', marginTop: 40, color: '#666', fontSize: 16 },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 16, marginBottom: 14, elevation: 2 },
  titulo: { fontSize: 17, fontWeight: 'bold', color: '#222', marginBottom: 6 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  rowGap: { flexDirection: 'row', gap: 10, marginTop: 8 },
  badge: { backgroundColor: '#FFE5E7', color: '#EA1D2C', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, fontWeight: 'bold', fontSize: 12 },
  txt: { color: '#555', fontSize: 14, marginBottom: 4 },
  verde: { color: '#2E7D32', fontWeight: 'bold', fontSize: 14, marginTop: 4 },
  preco: { color: '#EA1D2C', fontWeight: 'bold', fontSize: 16, marginTop: 4 },
  saldo: { fontSize: 28, fontWeight: 'bold', color: '#222', marginVertical: 6 },
  boxItens: { backgroundColor: '#F9F9F9', padding: 10, borderRadius: 8, marginTop: 8 },
  btnAcao: { flex: 1, backgroundColor: '#EA1D2C', padding: 12, borderRadius: 8, alignItems: 'center' },
  btnPeq: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
  input: { backgroundColor: '#F2F2F2', borderRadius: 8, padding: 12, marginBottom: 10, fontSize: 15 },
  btnPrincipal: { backgroundColor: '#EA1D2C', padding: 14, borderRadius: 10, alignItems: 'center', marginTop: 6 },
  btnGps: { backgroundColor: '#1E88E5', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 4 },
  btnTipo: { flex: 1, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: '#CCC', alignItems: 'center' },
  btnTipoAtivo: { backgroundColor: '#EA1D2C', borderColor: '#EA1D2C' },
  txtBranco: { color: '#FFF', fontWeight: 'bold' },
  txtEscuro: { color: '#444', fontWeight: 'bold' },
  btnSair: { padding: 14, alignItems: 'center' },
  txtSair: { color: '#C62828', fontWeight: 'bold' },
});
