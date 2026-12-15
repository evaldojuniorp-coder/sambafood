import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, Alert, ActivityIndicator, Switch,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';
import { COLUNAS_LOJA } from '../lib/lojas';
import { avisar, confirmar } from '../lib/avisar';

export default function AdminScreen() {
  const router = useRouter();
  const [carregando, setCarregando] = useState(true);
  const [lojas, setLojas] = useState([]);
  const [cupons, setCupons] = useState([]);
  const [lucroTotal, setLucroTotal] = useState(0);
  const [exigirMp, setExigirMp] = useState(false);
  const [cobrarMensalidade, setCobrarMensalidade] = useState(false);

  const [codigo, setCodigo] = useState('');
  const [desconto, setDesconto] = useState('');
  const [minimo, setMinimo] = useState('');
  const [verba, setVerba] = useState('');

  useEffect(() => { carregarDados(); }, []);

  async function carregarDados() {
    setCarregando(true);
    const { data: listaLojas } = await supabase.from('lojas').select(COLUNAS_LOJA).order('nome');
    const { data: saldos } = await supabase.rpc('saldos_lojas');
    const { data: cfg } = await supabase.from('config_app').select('exigir_mp, cobrar_mensalidade').eq('id', 1).single();
    setExigirMp(!!cfg?.exigir_mp);
    setCobrarMensalidade(!!cfg?.cobrar_mensalidade);
    const saldoPorLoja = Object.fromEntries((saldos || []).map((x) => [x.id, x.saldo_carteira]));
    if (listaLojas) setLojas(listaLojas.map((l) => ({ ...l, saldo_carteira: saldoPorLoja[l.id] ?? 0 })));

    const { data: listaCupons } = await supabase.from('cupons').select('*, lojas(nome)').order('ativo', { ascending: false }).order('criado_em', { ascending: false });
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

  async function cancelarCupom(c) {
    if (!(await confirmar(`Cancelar o cupom ${c.codigo}?`, 'Os clientes não vão mais conseguir usar. Pedidos já feitos não mudam.', 'Cancelar cupom'))) return;
    const { error } = await supabase.from('cupons').update({ ativo: false }).eq('id', c.id);
    if (error) return avisar('Erro', 'Não foi possível cancelar o cupom. Tente de novo.');
    avisar('Cupom cancelado', `${c.codigo} não aparece mais para os clientes.`);
    carregarDados();
  }

  async function trocarExigirMp(valor) {
    const texto = valor
      ? 'Lojas sem Mercado Pago somem para os clientes e não recebem pedidos novos.'
      : 'Lojas sem Mercado Pago voltam a aparecer (só com pagamento na entrega). Bom para testes.';
    if (!(await confirmar(valor ? 'Exigir Mercado Pago?' : 'Liberar lojas sem Mercado Pago?', texto, valor ? 'Exigir' : 'Liberar'))) return;
    const { error } = await supabase.from('config_app').update({ exigir_mp: valor }).eq('id', 1);
    if (error) return avisar('Erro', 'Não foi possível mudar. Tente de novo.');
    setExigirMp(valor);
  }

  async function trocarCobranca(valor) {
    const texto = valor
      ? 'Os planos começam a valer. Toda loja que ainda não assinou ganha 30 dias, a partir de hoje, para assinar. Depois disso, quem não pagar sai do app.'
      : 'O app fica de graça para todas as lojas. Ninguém sai do app por falta de pagamento.';
    if (!(await confirmar(valor ? 'Ligar a mensalidade?' : 'Deixar o app grátis?', texto, valor ? 'Ligar' : 'Deixar grátis'))) return;
    const { error } = await supabase.rpc('ligar_cobranca_mensalidade', { p_ligar: valor });
    if (error) return avisar('Erro', 'Não foi possível mudar. Tente de novo.');
    setCobrarMensalidade(valor);
  }

  async function trocarEntrega(loja) {
    const bloquear = !loja.entrega_bloqueada;
    const texto = bloquear
      ? `${loja.nome} não vai mais poder receber pedidos pagos na entrega, só pelo app.`
      : `${loja.nome} volta a receber pedidos pagos na entrega.`;
    if (!(await confirmar(bloquear ? 'Bloquear pagamento na entrega?' : 'Liberar pagamento na entrega?', texto, bloquear ? 'Bloquear' : 'Liberar'))) return;
    const { error } = await supabase.from('lojas').update({ entrega_bloqueada: bloquear }).eq('id', loja.id);
    if (error) return avisar('Erro', 'Não foi possível mudar. Tente de novo.');
    carregarDados();
  }

  async function trocarAtiva(loja) {
    const remover = loja.ativa;
    const texto = remover
      ? `${loja.nome} some do app e não recebe pedidos novos. O histórico e o saldo continuam guardados, e você pode trazer a loja de volta depois.`
      : `${loja.nome} volta a aparecer para os clientes.`;
    if (!(await confirmar(remover ? 'Remover loja do app?' : 'Trazer loja de volta?', texto, remover ? 'Remover' : 'Trazer de volta'))) return;
    const { error } = await supabase.from('lojas').update({ ativa: !remover }).eq('id', loja.id);
    if (error) return avisar('Erro', 'Não foi possível mudar. Tente de novo.');
    carregarDados();
  }

  async function registrarAcerto(loja) {
    const saldo = Number(loja.saldo_carteira);
    const texto = saldo > 0
      ? `Confirme que você JÁ FEZ o Pix de R$ ${saldo.toFixed(2)} para ${loja.nome}.`
      : `Confirme que ${loja.nome} JÁ TE PAGOU R$ ${Math.abs(saldo).toFixed(2)} por Pix.`;
    if (!(await confirmar('Marcar acerto como pago?', texto + ' O saldo volta a zero.', 'Marcar como pago'))) return;
    const { error } = await supabase.from('lojas').update({ saldo_carteira: 0 }).eq('id', loja.id);
    if (error) return avisar('Erro', 'Não foi possível registrar o acerto.');
    carregarDados();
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
        <Text style={s.titulo}>🎟️ Criar Cupom do SambaFood (você paga)</Text>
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

      <View style={s.card}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={[s.titulo, { flex: 1 }]}>Só mostrar lojas com Mercado Pago</Text>
          <Switch value={exigirMp} onValueChange={trocarExigirMp} />
        </View>
        <Text style={s.txt}>{exigirMp ? 'Ligado: loja sem Mercado Pago não aparece para os clientes.' : 'Desligado: bom para testes. Ligue quando começar o piloto.'}</Text>
      </View>

      <View style={s.card}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={[s.titulo, { flex: 1 }]}>Cobrar mensalidade das lojas</Text>
          <Switch value={cobrarMensalidade} onValueChange={trocarCobranca} />
        </View>
        <Text style={s.txt}>{cobrarMensalidade ? 'Ligado: os planos estão valendo. Loja sem pagamento sai do app.' : 'Desligado: o app está grátis para todas as lojas.'}</Text>
      </View>

      <Text style={s.secao}>Cupons</Text>
      {cupons.map((c) => (
        <View key={c.id} style={[s.card, !c.ativo && { opacity: 0.55 }]}>
          <Text style={s.titulo}>{c.codigo} — Desconto R$ {Number(c.valor_desconto).toFixed(2)} {c.ativo ? '' : '(cancelado)'}</Text>
          <Text style={s.txt}>{c.loja_id ? `Cupom da loja ${c.lojas?.nome || ''} (a loja paga)` : 'Cupom do SambaFood (você paga)'}</Text>
          <Text style={s.txt}>Pedido mínimo R$ {Number(c.pedido_minimo).toFixed(2)} • Usado R$ {Number(c.verba_utilizada).toFixed(2)} / R$ {Number(c.limite_verba).toFixed(2)}</Text>
          {c.ativo && (
            <TouchableOpacity style={[s.btnZerar, { backgroundColor: '#C62828', marginTop: 8 }]} onPress={() => cancelarCupom(c)}>
              <Text style={s.txtBranco}>Cancelar cupom</Text>
            </TouchableOpacity>
          )}
        </View>
      ))}

      <Text style={s.secao}>Acerto do fim do dia (Pix)</Text>
      {lojas.map((l) => {
        const saldo = Number(l.saldo_carteira) || 0;
        return (
          <View key={l.id} style={s.card}>
            <Text style={s.titulo}>{l.nome}</Text>
            <Text style={s.txt}>Mercado Pago: {l.mp_conectado ? 'Conectado' : 'Não conectado'}</Text>
            {!l.ativa && <Text style={[s.txt, { color: '#C62828', fontWeight: 'bold' }]}>Removida do app</Text>}
            {l.entrega_bloqueada && <Text style={[s.txt, { color: '#C62828', fontWeight: 'bold' }]}>Pagamento na entrega bloqueado</Text>}
            <Text style={{ fontSize: 18, fontWeight: 'bold', color: saldo > 0 ? '#C62828' : saldo < 0 ? '#2E7D32' : '#555', marginVertical: 6 }}>
              {saldo > 0 ? `Você paga R$ ${saldo.toFixed(2)} à loja` : saldo < 0 ? `A loja te paga R$ ${Math.abs(saldo).toFixed(2)}` : 'Tudo acertado'}
            </Text>
            <Text style={s.txt}>{saldo > 0 ? 'Cupons do SambaFood usados nos pedidos dela.' : saldo < 0 ? 'Comissão dos pedidos pagos na entrega.' : ''}</Text>
            {saldo !== 0 && (
              <TouchableOpacity style={s.btnZerar} onPress={() => registrarAcerto(l)}>
                <Text style={s.txtBranco}>Pix feito — marcar como pago</Text>
              </TouchableOpacity>
            )}
            <View style={[s.rowGap, { marginTop: 8 }]}>
              <TouchableOpacity style={[s.btnZerar, { flex: 1, backgroundColor: l.entrega_bloqueada ? '#2E7D32' : '#E65100' }]} onPress={() => trocarEntrega(l)}>
                <Text style={s.txtBranco}>{l.entrega_bloqueada ? 'Liberar pagar na entrega' : 'Bloquear pagar na entrega'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.btnZerar, { flex: 1, backgroundColor: l.ativa ? '#C62828' : '#2E7D32' }]} onPress={() => trocarAtiva(l)}>
                <Text style={s.txtBranco}>{l.ativa ? 'Remover loja' : 'Trazer loja de volta'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );
      })}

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
