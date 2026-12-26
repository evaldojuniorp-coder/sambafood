import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, Alert, ActivityIndicator, Switch,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';
import { textoPlano } from '../components/PlanoLoja';
import { COLUNAS_LOJA, mensalidadeEmDia, DIAS_TOLERANCIA } from '../lib/lojas';
import { avisar, confirmar } from '../lib/avisar';
import OcorrenciasAdmin from '../components/OcorrenciasAdmin';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';

// Datas no horário de Brasília (UTC-3, sem horário de verão)
const hojeBR = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const br = (d) => (d ? d.slice(0, 10).split('-').reverse().slice(0, 2).join('/') : '');
const diaBR = (iso) => new Date(new Date(iso).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const fmt = (v) => Number(v || 0).toFixed(2).replace('.', ',');
const diasEntre = (de, ate) => Math.round((new Date(`${ate}T12:00:00Z`) - new Date(`${de}T12:00:00Z`)) / 86400000);
const somarDias = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// Início do mês atual e do anterior, à meia-noite de Brasília, em ISO (UTC)
function inicioMeses() {
  const [a, m] = hojeBR().split('-').map(Number);
  const atual = new Date(Date.UTC(a, m - 1, 1, 3));
  const anterior = new Date(Date.UTC(a, m - 2, 1, 3));
  return { atual: atual.toISOString(), anterior: anterior.toISOString() };
}

// Plano pela regra do banco (plano_por_faturamento): primeiro plano cujo teto cobre o valor
function planoPorFaturamento(planos, valor) {
  return planos.find((p) => p.faturamento_ate === null || p.faturamento_ate === undefined || Number(valor) <= Number(p.faturamento_ate)) || null;
}

// Situação da mensalidade para o admin (mesma lógica de mensalidadeEmDia em lib/lojas.js)
function situacaoMensalidade(l, cobrancaLigada) {
  if (!cobrancaLigada) return { texto: 'Cobrança desligada', cor: cores.textoMedio };
  const hoje = hojeBR();
  const status = l.mensalidade_status || 'teste';
  const emDia = mensalidadeEmDia(l, true);
  if (status === 'cancelada') return { texto: 'Cancelada', cor: cores.erro };
  if (status === 'teste') {
    if (!l.teste_ate || l.teste_ate >= hoje) return { texto: l.teste_ate ? `Em teste até ${br(l.teste_ate)}` : 'Em teste', cor: cores.info };
    return { texto: `Teste acabou há ${diasEntre(l.teste_ate, hoje)} dias (fora do app)`, cor: cores.erro };
  }
  if (!l.mensalidade_paga_ate) return { texto: status === 'ativa' ? 'Em dia' : 'Atrasada', cor: status === 'ativa' ? cores.sucesso : cores.erro };
  if (l.mensalidade_paga_ate >= hoje && status === 'ativa') return { texto: `Em dia até ${br(l.mensalidade_paga_ate)}`, cor: cores.sucesso };
  const atraso = Math.max(0, diasEntre(l.mensalidade_paga_ate, hoje));
  return {
    texto: `Atrasada ${atraso} ${atraso === 1 ? 'dia' : 'dias'}${emDia ? ` (ainda no app, tolerância de ${DIAS_TOLERANCIA} dias)` : ' (fora do app)'}`,
    cor: emDia ? cores.alerta : cores.erro,
  };
}

export default function AdminScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [carregando, setCarregando] = useState(true);
  const [lojas, setLojas] = useState([]);
  const [cupons, setCupons] = useState([]);
  const [planos, setPlanos] = useState([]);
  const [faturamento, setFaturamento] = useState({}); // loja_id -> { mes, anterior }
  const [exigirMp, setExigirMp] = useState(false);
  const [cobrarMensalidade, setCobrarMensalidade] = useState(false);
  const [indicacaoAtiva, setIndicacaoAtiva] = useState(true);
  const [indicacaoValor, setIndicacaoValor] = useState(5);
  const [indicacaoMinimo, setIndicacaoMinimo] = useState(20);
  const [indicacaoMax, setIndicacaoMax] = useState(20);
  const [indicacoes, setIndicacoes] = useState({ total: 0, recompensados: 0 });
  const [repasses, setRepasses] = useState([]);

  const [codigo, setCodigo] = useState('');
  const [desconto, setDesconto] = useState('');
  const [minimo, setMinimo] = useState('');
  const [verba, setVerba] = useState('');

  useEffect(() => { carregarDados(); }, []);

  async function carregarDados() {
    setCarregando(true);
    const { data: listaLojas } = await supabase.from('lojas').select(COLUNAS_LOJA).order('nome');
    const { data: saldos } = await supabase.rpc('saldos_lojas');
    const { data: cfg } = await supabase.from('config_app').select('exigir_mp, cobrar_mensalidade, indicacao_ativa, indicacao_valor, indicacao_pedido_minimo, indicacao_max_por_pessoa, repassar_taxa_mp, taxa_mp_pix_percent, taxa_mp_cartao_percent').eq('id', 1).single();
    setExigirMp(!!cfg?.exigir_mp);
    setCobrarMensalidade(!!cfg?.cobrar_mensalidade);
    setIndicacaoAtiva(!!cfg?.indicacao_ativa);
    setIndicacaoValor(Number(cfg?.indicacao_valor ?? 5));
    setIndicacaoMinimo(Number(cfg?.indicacao_pedido_minimo ?? 20));
    setIndicacaoMax(Number(cfg?.indicacao_max_por_pessoa ?? 20));

    const { count: totalIndicacoes } = await supabase.from('indicacoes').select('*', { count: 'exact', head: true });
    const { count: totalRecompensados } = await supabase.from('indicacoes').select('*', { count: 'exact', head: true }).not('recompensado_em', 'is', null);
    setIndicacoes({ total: totalIndicacoes || 0, recompensados: totalRecompensados || 0 });
    const saldoPorLoja = Object.fromEntries((saldos || []).map((x) => [x.id, x.saldo_carteira]));
    if (listaLojas) setLojas(listaLojas.map((l) => ({ ...l, saldo_carteira: saldoPorLoja[l.id] ?? 0 })));

    const { data: listaCupons } = await supabase.from('cupons').select('*, lojas(nome)').is('cliente_id', null).order('ativo', { ascending: false }).order('criado_em', { ascending: false });
    if (listaCupons) setCupons(listaCupons);

    const { data: listaPlanos } = await supabase.from('planos').select('*').order('ordem');
    setPlanos(listaPlanos || []);

    // Faturamento = soma de total_cliente dos pedidos entregues (mesmo campo da aba Extrato do lojista)
    const { atual, anterior } = inicioMeses();
    const porLoja = {};
    const PAGINA = 1000;
    for (let de = 0; de < 100000; de += PAGINA) {
      const { data: pg, error } = await supabase
        .from('pedidos')
        .select('loja_id, total_cliente, criado_em')
        .eq('status', 'entregue')
        .gte('criado_em', anterior)
        .order('criado_em', { ascending: true })
        .range(de, de + PAGINA - 1);
      if (error || !pg) break;
      pg.forEach((p) => {
        const f = porLoja[p.loja_id] || (porLoja[p.loja_id] = { mes: 0, anterior: 0 });
        if (new Date(p.criado_em) >= new Date(atual)) f.mes += Number(p.total_cliente || 0);
        else f.anterior += Number(p.total_cliente || 0);
      });
      if (pg.length < PAGINA) break;
    }
    setFaturamento(porLoja);

    // Repasses por dia: mesma conta que o banco faz na carteira (processar_financeiro_pedido).
    // Positivo = o SambaFood paga a loja; negativo = a loja paga o SambaFood.
    const { data: entregues } = await supabase
      .from('pedidos')
      .select('loja_id, criado_em, metodo_pagamento, total_cliente, valor_entrega, comissao_app, desconto_cupom, cupom_pago_por, taxa_conveniencia')
      .eq('status', 'entregue')
      .order('criado_em', { ascending: true })
      .limit(5000);
    const porLojaDia = {};
    (entregues || []).forEach((p) => {
      const dia = diaBR(p.criado_em);
      const loja = porLojaDia[p.loja_id] || (porLojaDia[p.loja_id] = {});
      const d = loja[dia] || (loja[dia] = { dia, pedidos: 0, cupons: 0, comissao: 0, saldo: 0 });
      d.pedidos += 1;
      const cupomApp = p.cupom_pago_por === 'loja' ? 0 : Number(p.desconto_cupom || 0);
      const comissao = Number(p.comissao_app || 0);
      d.cupons += cupomApp;
      d.comissao += comissao;
      if (p.metodo_pagamento === 'entrega') {
        d.saldo += cupomApp - comissao;
      } else {
        const baseMp = Math.max(Number(p.total_cliente || 0) - Number(p.valor_entrega || 0), 0);
        const percMp = p.metodo_pagamento === 'pix_online'
          ? Number(cfg?.taxa_mp_pix_percent ?? 0.99)
          : Number(cfg?.taxa_mp_cartao_percent ?? 4.98);
        const taxaMp = cfg?.repassar_taxa_mp ? 0 : Math.round(baseMp * percMp) / 100;
        const parteApp = comissao + Number(p.taxa_conveniencia || 0) - cupomApp - taxaMp;
        if (parteApp < 0) d.saldo += -parteApp;
      }
    });
    const corteRepasses = somarDias(hojeBR(), -7);
    const listaRepasses = (listaLojas || []).map((l) => {
      const dias = Object.values(porLojaDia[l.id] || {})
        .filter((d) => d.dia >= corteRepasses)
        .sort((a, b) => (a.dia < b.dia ? 1 : -1));
      return { loja_id: l.id, nome: l.nome, saldo: Number(saldoPorLoja[l.id]) || 0, dias };
    });
    setRepasses(listaRepasses);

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
    if (error) {
      if (error.code === '23505') return avisar('Código já existe', 'Já existe um cupom com esse código. Escolha outro.');
      return avisar('Erro ao criar cupom', error.message);
    }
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

  async function trocarIndicacao(valor) {
    const texto = valor
      ? `Cada vizinho indicado ganha R$ ${indicacaoValor.toFixed(2)} de cupom no primeiro pedido (mínimo R$ ${indicacaoMinimo.toFixed(2)}). Quando o pedido for entregue, quem indicou ganha outro cupom de R$ ${indicacaoValor.toFixed(2)}. Quem paga é o SambaFood.`
      : 'Ninguém mais consegue usar um código de indicação. Os cupons já gerados continuam valendo até serem usados.';
    if (!(await confirmar(valor ? 'Ligar o Indique um vizinho?' : 'Pausar o Indique um vizinho?', texto, valor ? 'Ligar' : 'Pausar'))) return;
    const { error } = await supabase.from('config_app').update({ indicacao_ativa: valor }).eq('id', 1);
    if (error) return avisar('Erro', 'Não foi possível mudar. Tente de novo.');
    setIndicacaoAtiva(valor);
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

  async function darMaisDias(loja, dias = 7) {
    const hoje = hojeBR();
    const status = loja.mensalidade_status || 'teste';
    const emTeste = status === 'teste';
    const campo = emTeste ? 'teste_ate' : 'mensalidade_paga_ate';
    const base = loja[campo] && loja[campo] > hoje ? loja[campo] : hoje;
    const nova = somarDias(base, dias);
    const mudancas = { [campo]: nova, ativa: true };
    if (emTeste && !loja.mensalidade_status) mudancas.mensalidade_status = 'teste';
    if (!emTeste && status !== 'ativa') mudancas.mensalidade_status = 'ativa';
    const texto = `${emTeste ? 'Teste grátis' : 'Mensalidade paga'} de ${loja.nome} vai até ${br(nova)}/${nova.slice(0, 4)}.`
      + (mudancas.mensalidade_status === 'ativa' ? ' A situação passa para "em dia".' : '')
      + (!loja.ativa ? ' A loja volta a aparecer no app.' : '');
    if (!(await confirmar(`Dar mais ${dias} dias?`, texto, `Dar ${dias} dias`))) return;
    const { error } = await supabase.from('lojas').update(mudancas).eq('id', loja.id);
    if (error) return avisar('Erro', `Não foi possível dar mais dias: ${error.message}`);
    avisar('Pronto!', texto);
    carregarDados();
  }

  async function registrarAcerto(loja) {
    const saldo = Number(loja.saldo_carteira);
    const texto = saldo > 0
      ? `Confirme que você JÁ FEZ o Pix de R$ ${saldo.toFixed(2)} para ${loja.nome}.`
      : `Confirme que ${loja.nome} JÁ TE PAGOU R$ ${Math.abs(saldo).toFixed(2)} por Pix.`;
    if (!(await confirmar('Marcar acerto como pago?', texto + ' O saldo volta a zero e fica no histórico da loja.', 'Marcar como pago'))) return;
    const { error } = await supabase.rpc('registrar_acerto', { p_loja: loja.id });
    if (error) return avisar('Erro', `Não foi possível registrar o acerto: ${error.message}`);
    avisar('Acerto registrado', `R$ ${Math.abs(saldo).toFixed(2)} ${saldo > 0 ? 'pago à' : 'recebido da'} ${loja.nome}.`);
    carregarDados();
  }

  if (carregando) return <View style={s.centro}><ActivityIndicator size="large" color={cores.primaria} /></View>;

  return (
    <ScrollView style={s.tela} contentContainerStyle={[s.scroll, { paddingBottom: 40 + insets.bottom }]}>
      <OcorrenciasAdmin />
      <View style={s.destaque}>
        <Text style={s.destaqueRotulo}>FATURAMENTO DAS LOJAS NO MÊS</Text>
        <Text style={s.destaqueValor}>
          R$ {fmt(Object.values(faturamento).reduce((a, f) => a + f.mes, 0))}
        </Text>
        <Text style={s.destaqueSub}>
          Mês passado: R$ {fmt(Object.values(faturamento).reduce((a, f) => a + f.anterior, 0))} • pedidos entregues
        </Text>
      </View>

      <View style={s.card}>
        <Text style={s.titulo}>Criar Cupom do SambaFood (você paga)</Text>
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
          <Text style={[s.titulo, { flex: 1 }]}>Indique um vizinho</Text>
          <Switch value={indicacaoAtiva} onValueChange={trocarIndicacao} />
        </View>
        <Text style={s.txt}>
          {indicacaoAtiva
            ? `Ligado: o vizinho ganha R$ ${fmt(indicacaoValor)} no primeiro pedido (mínimo R$ ${fmt(indicacaoMinimo)}); quem indicou ganha R$ ${fmt(indicacaoValor)} quando o pedido é entregue. Quem paga é o SambaFood.`
            : 'Desligado: ninguém consegue usar um código novo. Os cupons já gerados continuam valendo.'}
        </Text>
        <Text style={[s.txt, { marginTop: 6 }]}>
          {indicacoes.total} indicado(s) • {indicacoes.recompensados} já renderam o cupom • limite de {indicacaoMax} por pessoa
        </Text>
      </View>

      <Text style={s.secao}>Repasses por dia (Pix)</Text>
      {repasses.length === 0 ? (
        <Text style={s.txt}>Nenhuma loja cadastrada.</Text>
      ) : repasses.map((r) => (
        <View key={r.loja_id} style={s.card}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[s.titulo, { flex: 1 }]}>{r.nome}</Text>
            <Text style={{ fontWeight: fonte.peso.extra, color: r.saldo > 0 ? cores.erro : r.saldo < 0 ? cores.sucesso : cores.textoMedio }}>
              {r.saldo > 0 ? `Você paga R$ ${fmt(r.saldo)}` : r.saldo < 0 ? `A loja te paga R$ ${fmt(Math.abs(r.saldo))}` : 'Tudo acertado'}
            </Text>
          </View>
          {r.dias.length === 0 ? (
            <Text style={s.txt}>Sem pedidos entregues nos últimos 7 dias.</Text>
          ) : r.dias.map((d) => (
            <View key={d.dia} style={s.linhaDia}>
              <Text style={s.txt}>{br(d.dia)} • {d.pedidos} pedido(s)</Text>
              <Text style={s.txt}>
                cupons R$ {fmt(d.cupons)} • comissão R$ {fmt(d.comissao)} • saldo R$ {fmt(d.saldo)}
              </Text>
            </View>
          ))}
        </View>
      ))}

      <Text style={s.secao}>Cupons</Text>
      {cupons.map((c) => (
        <View key={c.id} style={[s.card, !c.ativo && { opacity: 0.55 }]}>
          <Text style={s.titulo}>{c.codigo} — Desconto R$ {Number(c.valor_desconto).toFixed(2)} {c.ativo ? '' : '(cancelado)'}</Text>
          <Text style={s.txt}>{c.loja_id ? `Cupom da loja ${c.lojas?.nome || ''} (a loja paga)` : 'Cupom do SambaFood (você paga)'}</Text>
          <Text style={s.txt}>Pedido mínimo R$ {Number(c.pedido_minimo).toFixed(2)} • Usado R$ {Number(c.verba_utilizada).toFixed(2)} / R$ {Number(c.limite_verba).toFixed(2)}</Text>
          {c.ativo && (
            <TouchableOpacity style={[s.btnContorno, { marginTop: espaco.sm, alignSelf: 'flex-start' }]} onPress={() => cancelarCupom(c)}>
              <Text style={s.txtContorno}>Cancelar cupom</Text>
            </TouchableOpacity>
          )}
        </View>
      ))}

      <Text style={s.secao}>Lojas: faturamento, plano e acerto (Pix)</Text>
      {lojas.map((l) => {
        const saldo = Number(l.saldo_carteira) || 0;
        return (
          <View key={l.id} style={s.card}>
            <Text style={s.titulo}>{l.nome}</Text>
            {(() => {
              const f = faturamento[l.id] || { mes: 0, anterior: 0 };
              const plano = planos.find((p) => p.id === (l.plano_id || 'bairro'));
              const proximo = l.plano_proximo ? planos.find((p) => p.id === l.plano_proximo) : null;
              return (
                <View style={s.boxMensal}>
                  <Text style={s.txt}>Faturamento do mês: <Text style={{ fontWeight: fonte.peso.negrito, color: cores.texto }}>R$ {fmt(f.mes)}</Text></Text>
                  <Text style={s.txt}>Mês passado: R$ {fmt(f.anterior)}</Text>
                  <Text style={[s.txt, { marginTop: 4 }]}>
                    Plano: <Text style={{ fontWeight: fonte.peso.negrito, color: cores.texto }}>{plano ? `${plano.nome} (${textoPlano(plano)})` : (l.plano_id || '—')}</Text>
                  </Text>
                  {proximo && proximo.id !== l.plano_id && (
                    <Text style={[s.txt, { fontSize: fonte.tamanho.sm, color: cores.alerta }]}>Muda para {proximo.nome} no dia 1.</Text>
                  )}
                </View>
              );
            })()}
            <Text style={s.txt}>Mercado Pago: {l.mp_conectado ? 'Conectado' : 'Não conectado'}</Text>
            {!l.ativa && <Text style={[s.selo, { color: cores.erro, backgroundColor: cores.primariaClara }]}>Removida do app</Text>}
            {l.entrega_bloqueada && <Text style={[s.selo, { color: cores.erro, backgroundColor: cores.primariaClara }]}>Pagamento na entrega bloqueado</Text>}
            <Text style={{ fontSize: fonte.tamanho.lg + 1, fontWeight: fonte.peso.extra, color: saldo > 0 ? cores.erro : saldo < 0 ? cores.sucesso : cores.textoMedio, marginVertical: espaco.sm - 2 }}>
              {saldo > 0 ? `Você paga R$ ${saldo.toFixed(2)} à loja` : saldo < 0 ? `A loja te paga R$ ${Math.abs(saldo).toFixed(2)}` : 'Tudo acertado'}
            </Text>
            <Text style={s.txt}>{saldo > 0 ? 'Cupons do SambaFood usados nos pedidos dela.' : saldo < 0 ? 'Comissão dos pedidos pagos na entrega e mensalidade do Parceiro (abatida sozinha nas vendas online).' : ''}</Text>
            {saldo !== 0 && (
              <TouchableOpacity style={s.btnZerar} onPress={() => registrarAcerto(l)}>
                <Text style={s.txtBranco}>Pix feito — marcar como pago</Text>
              </TouchableOpacity>
            )}
            <View style={[s.rowGap, { marginTop: 8 }]}>
              <TouchableOpacity style={[s.btnZerar, { flex: 1, backgroundColor: l.entrega_bloqueada ? cores.sucesso : cores.alerta }]} onPress={() => trocarEntrega(l)}>
                <Text style={s.txtBranco}>{l.entrega_bloqueada ? 'Liberar pagar na entrega' : 'Bloquear pagar na entrega'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.btnZerar, { flex: 1, backgroundColor: l.ativa ? cores.erro : cores.sucesso }]} onPress={() => trocarAtiva(l)}>
                <Text style={s.txtBranco}>{l.ativa ? 'Remover loja' : 'Trazer loja de volta'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );
      })}

      <TouchableOpacity style={s.btnSair} onPress={() => supabase.auth.signOut().then(() => router.replace('/'))}>
        <Text style={{ color: cores.erro, fontWeight: fonte.peso.negrito }}>Sair do Painel Admin</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  tela: { flex: 1, backgroundColor: cores.fundo },
  centro: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: cores.fundo },
  scroll: { padding: espaco.lg, paddingBottom: 40, width: '100%', maxWidth: 860, alignSelf: 'center' },
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg - 2, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave },
  destaque: { backgroundColor: cores.sucessoEscuro, borderRadius: raio.xl, padding: espaco.xl, marginBottom: espaco.md, ...sombras.media },
  destaqueRotulo: { color: '#C8E6C9', fontWeight: fonte.peso.extra, fontSize: fonte.tamanho.sm, letterSpacing: 0.6 },
  destaqueValor: { color: cores.branco, fontSize: fonte.tamanho.titulo + 4, fontWeight: fonte.peso.extra, marginTop: espaco.xs, letterSpacing: -0.5 },
  destaqueSub: { color: '#C8E6C9', marginTop: espaco.xs, fontSize: fonte.tamanho.md },
  secao: { fontSize: fonte.tamanho.xl - 1, fontWeight: fonte.peso.extra, color: cores.texto, marginTop: espaco.md, marginBottom: espaco.md, letterSpacing: -0.2 },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: espaco.sm - 2 },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, lineHeight: 20 },
  selo: { alignSelf: 'flex-start', paddingHorizontal: espaco.sm + 2, paddingVertical: 4, borderRadius: raio.pill, overflow: 'hidden', fontWeight: fonte.peso.extra, fontSize: fonte.tamanho.xs, marginTop: espaco.xs },
  linhaDia: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: espaco.sm, marginTop: espaco.xs, paddingTop: espaco.xs, borderTopWidth: 1, borderTopColor: cores.borda },
  rowGap: { flexDirection: 'row', gap: espaco.sm },
  input: { minWidth: 0, backgroundColor: cores.superficieAlt, borderRadius: raio.md, paddingVertical: espaco.md + 1, paddingHorizontal: espaco.lg - 2, marginBottom: espaco.sm + 2, fontSize: fonte.tamanho.base, color: cores.texto, borderWidth: 1, borderColor: cores.borda },
  btnPrincipal: { backgroundColor: cores.primaria, paddingVertical: espaco.lg, borderRadius: raio.pill, alignItems: 'center', ...sombras.suave },
  btnZerar: { backgroundColor: cores.escuro, paddingVertical: espaco.md + 1, paddingHorizontal: espaco.md, borderRadius: raio.pill, alignItems: 'center' },
  btnContorno: { paddingVertical: espaco.sm, paddingHorizontal: espaco.md, borderRadius: raio.pill, borderWidth: 1, borderColor: cores.erro, backgroundColor: cores.superficie },
  txtContorno: { color: cores.erro, fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.sm + 1 },
  txtBranco: { color: cores.branco, fontWeight: fonte.peso.negrito, textAlign: 'center' },
  btnSair: { padding: espaco.lg, alignItems: 'center' },
  boxMensal: { backgroundColor: cores.superficieAlt, borderRadius: raio.md, padding: espaco.md, marginBottom: espaco.sm, borderWidth: 1, borderColor: cores.borda },
});
