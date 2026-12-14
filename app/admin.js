import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, Alert, ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';
import { avisar } from '../lib/avisar';

export default function AdminScreen() {
  const router = useRouter();
  const [carregando, setCarregando] = useState(true);
  const [lojas, setLojas] = useState([]);
  const [cupons, setCupons] = useState([]);
  const [lucroTotal, setLucroTotal] = useState(0);

  const [codigo, setCodigo] = useState('');
  const [desconto, setDesconto] = useState('');
  const [minimo, setMinimo] = useState('');
  const [verba, setVerba] = useState('');

  useEffect(() => { carregarDados(); }, []);

  async function carregarDados() {
    setCarregando(true);
    const { data: listaLojas } = await supabase.from('lojas').select('*').order('nome');
    if (listaLojas) setLojas(listaLojas);

    const { data: listaCupons } = await supabase.from('cupons').select('*').order('codigo');
    if (listaCupons) setCupons(listaCupons);

    const { data: pedidosEntregues } = await supabase
      .from('pedidos')
      .select('comissao_app')
      .eq('status', 'entregue');

    if (pedidosEntregues) {
      const soma = pedidosEntregues.reduce((acc, p) => acc + Number(p.comissao_app), 0);
      setLucroTotal(soma);
    }
    setCarregando(false);
  }

  async function criarCupom() {
    if (!codigo || !desconto || !verba) {
      return avisar('Atenção', 'Preencha código, valor do desconto e sua verba máxima.');
    }
    const { error } = await supabase.from('cupons').insert({
      codigo: codigo.trim().toUpperCase(),
      valor_desconto: parseFloat(desconto.replace(',', '.')),
      pedido_minimo: parseFloat(minimo.replace(',', '.')) || 0,
      limite_verba: parseFloat(verba.replace(',', '.')),
    });
    if (error) avisar('Erro', error.message);
    else {
      avisar('Cupom criado!', 'Já está disponível para os clientes.');
      setCodigo(''); setDesconto(''); setMinimo(''); setVerba('');
      carregarDados();
    }
  }

  async function zerarCarteiraLoja(loja) {
    avisar(
      'Confirmar Acerto',
      `Deseja zerar o saldo de R$ ${Number(loja.saldo_carteira).toFixed(2)} da loja ${loja.nome}?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Confirmar',
          onPress: async () => {
            await supabase.from('lojas').update({ saldo_carteira: 0 }).eq('id', loja.id);
            carregarDados();
          },
        },
      ]
    );
  }
  if (carregando) return <View style={s.centro}><ActivityIndicator size="large" color="#EA1D2C" /></View>;

  return (
    <ScrollView contentContainerStyle={s.scroll}>
      <View style={[s.card, { backgroundColor: '#1B5E20' }]}>
        <Text style={{ color: '#C8E6C9', fontWeight: 'bold' }}>💵 SEU LUCRO ACUMULADO (COMISSÕES)</Text>
        <Text style={{ color: '#FFF', fontSize: 32, fontWeight: 'bold', marginTop: 4 }}>
          R$ {lucroTotal.toFixed(2)}
        </Text>
      </View>

      <View style={s.card}>
        <Text style={s.titulo}>🎟️ Criar Cupom Pago por Você</Text>
        <TextInput style={s.input} placeholder="Código (ex: SAMBA10)" autoCapitalize="characters" value={codigo} onChangeText={setCodigo} />
        <View style={s.rowGap}>
          <TextInput style={[s.input, { flex: 1 }]} placeholder="Desconto (R$)" keyboardType="decimal-pad" value={desconto} onChangeText={setDesconto} />
          <TextInput style={[s.input, { flex: 1 }]} placeholder="Pedido Mín (R$)" keyboardType="decimal-pad" value={minimo} onChangeText={setMinimo} />
        </View>
        <TextInput style={s.input} placeholder="Seu orçamento máximo para este cupom (R$)" keyboardType="decimal-pad" value={verba} onChangeText={setVerba} />
        <TouchableOpacity style={s.btnPrincipal} onPress={criarCupom}>
          <Text style={s.txtBranco}>Ativar Cupom</Text>
        </TouchableOpacity>
      </View>

      <Text style={s.secao}>Cupons Ativos</Text>
      {cupons.map((c) => (
        <View key={c.id} style={s.card}>
          <Text style={s.titulo}>{c.codigo} — Desconto R$ {Number(c.valor_desconto).toFixed(2)}</Text>
          <Text style={s.txt}>Verba usada: R$ {Number(c.verba_utilizada).toFixed(2)} / R$ {Number(c.limite_verba).toFixed(2)}</Text>
        </View>
      ))}

      <Text style={s.secao}>Comissões a Receber (Vendas na Entrega)</Text>
      {lojas.map((l) => (
        <View key={l.id} style={s.card}>
          <Text style={s.titulo}>{l.nome}</Text>
          <Text style={s.txt}>Mercado Pago: {l.mp_conectado ? 'Conectado' : 'Não conectado'}</Text>
          <Text style={{ fontSize: 18, fontWeight: 'bold', color: Number(l.saldo_carteira) >= 0 ? '#2E7D32' : '#C62828', marginVertical: 6 }}>
            Saldo: R$ {Number(l.saldo_carteira).toFixed(2)}
          </Text>
          <TouchableOpacity style={s.btnZerar} onPress={() => zerarCarteiraLoja(l)}>
            <Text style={s.txtBranco}>Zerar Saldo da Loja</Text>
          </TouchableOpacity>
        </View>
      ))}

      <TouchableOpacity style={s.btnSair} onPress={() => supabase.auth.signOut().then(() => router.replace('/'))}>
        <Text style={{ color: '#C62828', fontWeight: 'bold' }}>Sair do Painel Admin</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  centro: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  scroll: { padding: 16, paddingBottom: 40, backgroundColor: '#F5F5F5' },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 16, marginBottom: 12, elevation: 2 },
  secao: { fontSize: 18, fontWeight: 'bold', color: '#333', marginVertical: 8 },
  titulo: { fontSize: 16, fontWeight: 'bold', color: '#222', marginBottom: 6 },
  txt: { color: '#555', fontSize: 14 },
  rowGap: { flexDirection: 'row', gap: 10 },
  input: { backgroundColor: '#F2F2F2', borderRadius: 8, padding: 12, marginBottom: 10 },
  btnPrincipal: { backgroundColor: '#EA1D2C', padding: 14, borderRadius: 10, alignItems: 'center' },
  btnZerar: { backgroundColor: '#333', padding: 12, borderRadius: 8, alignItems: 'center' },
  txtBranco: { color: '#FFF', fontWeight: 'bold' },
  btnSair: { padding: 16, alignItems: 'center' },
});
