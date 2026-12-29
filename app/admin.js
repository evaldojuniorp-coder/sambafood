import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, Alert, ActivityIndicator, Switch, Image,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';
import { textoPlano } from '../components/PlanoLoja';
import { COLUNAS_LOJA, mensalidadeEmDia, DIAS_TOLERANCIA } from '../lib/lojas';
import { avisar, confirmar } from '../lib/avisar';
import OcorrenciasAdmin from '../components/OcorrenciasAdmin';
import NotasAdmin from '../components/NotasAdmin';
import IndicacoesSuspeitasAdmin from '../components/IndicacoesSuspeitasAdmin';
import { Ionicons } from '@expo/vector-icons';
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

// Cartão com chave liga/desliga (só visual)
function Interruptor({ icone, titulo, valor, onMudar, children }) {
  return (
    <View style={s.card}>
      <View style={s.linhaEntre}>
        <View style={s.iconeCaixa}><Ionicons name={icone} size={20} color={cores.primaria} /></View>
        <Text style={[s.titulo, { flex: 1, marginBottom: 0 }]}>{titulo}</Text>
        <Switch value={valor} onValueChange={onMudar} />
      </View>
      <View style={{ marginTop: espaco.sm }}>{children}</View>
    </View>
  );
}

export default function AdminScreen() {
  const router = useRouter();
  const [carregando, setCarregando] = useState(true);
  const [aba, setAba] = useState('geral');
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
  const [indicacaoMinPago, setIndicacaoMinPago] = useState('25');
  const [indicacaoValidade, setIndicacaoValidade] = useState('30');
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
    const { data: cfg } = await supabase.from('config_app').select('exigir_mp, cobrar_mensalidade, indicacao_ativa, indicacao_valor, indicacao_pedido_minimo, indicacao_max_por_pessoa, indicacao_valor_minimo_pago, indicacao_cupom_validade_dias, repassar_taxa_mp, taxa_mp_pix_percent, taxa_mp_cartao_percent').eq('id', 1).single();
    setExigirMp(!!cfg?.exigir_mp);
    setCobrarMensalidade(!!cfg?.cobrar_mensalidade);
    setIndicacaoAtiva(!!cfg?.indicacao_ativa);
    setIndicacaoValor(Number(cfg?.indicacao_valor ?? 5));
    setIndicacaoMinimo(Number(cfg?.indicacao_pedido_minimo ?? 20));
    setIndicacaoMax(Number(cfg?.indicacao_max_por_pessoa ?? 20));
    setIndicacaoMinPago(String(Number(cfg?.indicacao_valor_minimo_pago ?? 25)).replace('.', ','));
    setIndicacaoValidade(String(cfg?.indicacao_cupom_validade_dias ?? 30));

    const { count: totalIndicacoes } = await supabase.from('indicacoes').select('*', { count: 'exact', head: true });
    const { count: totalRecompensados } = await supabase.from('indicacoes').select('*', { count: 'exact', head: true }).eq('status', 'recompensada');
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
      ? `Cada vizinho indicado ganha R$ ${indicacaoValor.toFixed(2)} de cupom no primeiro pedido (mínimo R$ ${indicacaoMinimo.toFixed(2)}). Quem indicou ganha outro cupom de R$ ${indicacaoValor.toFixed(2)} quando o primeiro pedido do vizinho for entregue e pago pelo app (Pix ou cartão), a partir de R$ ${indicacaoMinPago}. Quem paga é o SambaFood.`
      : 'Ninguém mais consegue usar um código de indicação. Os cupons já gerados continuam valendo até serem usados.';
    if (!(await confirmar(valor ? 'Ligar o Indique um vizinho?' : 'Pausar o Indique um vizinho?', texto, valor ? 'Ligar' : 'Pausar'))) return;
    const { error } = await supabase.from('config_app').update({ indicacao_ativa: valor }).eq('id', 1);
    if (error) return avisar('Erro', 'Não foi possível mudar. Tente de novo.');
    setIndicacaoAtiva(valor);
  }

  async function salvarRegrasIndicacao() {
    const minimoPago = Number(String(indicacaoMinPago).replace(',', '.'));
    const dias = parseInt(indicacaoValidade, 10);
    if (!(minimoPago >= 0)) return avisar('Valor mínimo', 'Digite um valor válido, por exemplo 25.');
    if (!(dias >= 1 && dias <= 365)) return avisar('Validade', 'Digite de 1 a 365 dias.');
    const { error } = await supabase.from('config_app').update({ indicacao_valor_minimo_pago: minimoPago, indicacao_cupom_validade_dias: dias }).eq('id', 1);
    if (error) return avisar('Erro', 'Não foi possível salvar. Tente de novo.');
    avisar('Salvo', 'Regras da indicação atualizadas.');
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
    // v36: com crédito da loja, parte pode estar reservada em pedidos online em andamento (abatida na entrega)
    let valor = saldo;
    if (saldo > 0) {
      const { data: livre, error: e1 } = await supabase.rpc('admin_credito_livre', { p_loja: loja.id });
      if (!e1 && livre != null) valor = Number(livre);
    }
    if (saldo > 0 && valor <= 0) return avisar('Nada para pagar agora', `O crédito de R$ ${saldo.toFixed(2)} está reservado em pedidos online em andamento e será abatido na entrega.`);
    const reservado = saldo > 0 ? saldo - valor : 0;
    const texto = saldo > 0
      ? `Confirme que você JÁ FEZ o Pix de R$ ${valor.toFixed(2)} para ${loja.nome}.` + (reservado > 0.004 ? ` R$ ${reservado.toFixed(2)} ficam reservados em pedidos online em andamento.` : '')
      : `Confirme que ${loja.nome} JÁ TE PAGOU R$ ${Math.abs(saldo).toFixed(2)} por Pix.`;
    if (!(await confirmar('Marcar acerto como pago?', texto + ' O valor sai do saldo e fica no histórico da loja.', 'Marcar como pago'))) return;
    const { data: pago, error } = await supabase.rpc('registrar_acerto', { p_loja: loja.id });
    if (error) return avisar('Erro', `Não foi possível registrar o acerto: ${error.message}`);
    const v = pago != null ? Number(pago) : valor;
    avisar('Acerto registrado', `R$ ${Math.abs(v).toFixed(2)} ${v > 0 ? 'pago à' : 'recebido da'} ${loja.nome}.`);
    carregarDados();
  }

  if (carregando) return <View style={s.centro}><ActivityIndicator size="large" color={cores.primaria} /></View>;

  const totalMes = Object.values(faturamento).reduce((a, f) => a + f.mes, 0);
  const totalAnterior = Object.values(faturamento).reduce((a, f) => a + f.anterior, 0);
  const lojasAtivas = lojas.filter((l) => l.ativa).length;
  const acertosAbertos = lojas.filter((l) => Number(l.saldo_carteira)).length;
  const cuponsAtivos = cupons.filter((c) => c.ativo).length;
  const ABAS = [
    { id: 'geral', rotulo: 'Geral', icone: 'speedometer-outline', iconeAtivo: 'speedometer' },
    { id: 'lojas', rotulo: 'Lojas', icone: 'storefront-outline', iconeAtivo: 'storefront', badge: acertosAbertos },
    { id: 'repasses', rotulo: 'Repasses', icone: 'swap-horizontal-outline', iconeAtivo: 'swap-horizontal' },
    { id: 'cupons', rotulo: 'Cupons', icone: 'pricetag-outline', iconeAtivo: 'pricetag' },
    { id: 'notas', rotulo: 'Notas', icone: 'document-text-outline', iconeAtivo: 'document-text' },
  ];
  const corSaldo = (v) => (v > 0 ? cores.erro : v < 0 ? cores.sucesso : cores.textoMedio);
  return (
    <View style={s.container}>
      <View style={s.tabs}>
        <View style={s.tabsInner}>
          {ABAS.map((t) => {
            const ativa = aba === t.id;
            return (
              <TouchableOpacity key={t.id} style={[s.tab, ativa && s.tabAtiva]} onPress={() => setAba(t.id)}>
                <View>
                  <Ionicons name={ativa ? t.iconeAtivo : t.icone} size={21} color={ativa ? cores.primaria : cores.textoSuave} />
                  {t.badge > 0 && <View style={s.bolha}><Text style={s.bolhaTxt}>{t.badge}</Text></View>}
                </View>
                <Text style={[s.tabTxt, ativa && s.tabTxtAtiva]}>{t.rotulo}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <ScrollView contentContainerStyle={s.scroll}>
        {aba === 'geral' && (
          <>
            <View style={s.destaque}>
              <Text style={s.destaqueRotulo}>FATURAMENTO DAS LOJAS NO MÊS</Text>
              <Text style={s.destaqueValor}>R$ {fmt(totalMes)}</Text>
              <Text style={s.destaqueSub}>Mês passado: R$ {fmt(totalAnterior)} • pedidos entregues</Text>
            </View>
            <View style={s.metricas}>
              <TouchableOpacity style={s.metrica} onPress={() => setAba('lojas')}>
                <Text style={s.metricaValor}>{lojasAtivas}<Text style={s.metricaDe}>/{lojas.length}</Text></Text>
                <Text style={s.metricaRotulo}>lojas no app</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.metrica} onPress={() => setAba('lojas')}>
                <Text style={[s.metricaValor, acertosAbertos > 0 && { color: cores.alerta }]}>{acertosAbertos}</Text>
                <Text style={s.metricaRotulo}>acertos abertos</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.metrica} onPress={() => setAba('cupons')}>
                <Text style={s.metricaValor}>{cuponsAtivos}</Text>
                <Text style={s.metricaRotulo}>cupons ativos</Text>
              </TouchableOpacity>
            </View>

            <OcorrenciasAdmin />

            <IndicacoesSuspeitasAdmin />

            <Text style={s.secao}>Configurações do app</Text>
            <Interruptor icone="card-outline" titulo="Só mostrar lojas com Mercado Pago" valor={exigirMp} onMudar={trocarExigirMp}>
              <Text style={s.txt}>{exigirMp ? 'Ligado: loja sem Mercado Pago não aparece para os clientes.' : 'Desligado: bom para testes. Ligue quando começar o piloto.'}</Text>
            </Interruptor>
            <Interruptor icone="people-outline" titulo="Indique um vizinho" valor={indicacaoAtiva} onMudar={trocarIndicacao}>
              <Text style={s.txt}>
                {indicacaoAtiva
                  ? `Ligado: o vizinho ganha R$ ${fmt(indicacaoValor)} no primeiro pedido (mínimo R$ ${fmt(indicacaoMinimo)}); quem indicou ganha um cupom de R$ ${fmt(indicacaoValor)} quando o primeiro pedido do vizinho é entregue e pago pelo app. Quem paga é o SambaFood.`
                  : 'Desligado: ninguém consegue usar um código novo. Os cupons já gerados continuam valendo.'}
              </Text>
              <Text style={[s.txt, { marginTop: 6 }]}>
                {indicacoes.total} indicado(s) • {indicacoes.recompensados} já renderam o cupom • limite de {indicacaoMax} por pessoa
              </Text>
              <Text style={[s.txt, { marginTop: 10, fontWeight: '700' }]}>Regras contra fraude</Text>
              <Text style={s.txt}>Quem indicou só ganha se o primeiro pedido entregue do vizinho foi pago pelo app (Pix ou cartão), em outro aparelho e outro cartão. Mesmo endereço vai para análise abaixo.</Text>
              <Text style={[s.txt, { marginTop: 8 }]}>Valor mínimo pago no primeiro pedido (R$)</Text>
              <TextInput style={s.input} keyboardType="decimal-pad" value={indicacaoMinPago} onChangeText={setIndicacaoMinPago} />
              <Text style={[s.txt, { marginTop: 8 }]}>Validade dos cupons da indicação (dias)</Text>
              <TextInput style={s.input} keyboardType="number-pad" value={indicacaoValidade} onChangeText={setIndicacaoValidade} />
              <TouchableOpacity style={[s.btnPrincipal, { marginTop: 4 }]} onPress={salvarRegrasIndicacao}>
                <Text style={s.txtBranco}>Salvar regras</Text>
              </TouchableOpacity>
            </Interruptor>
          </>
        )}

        {aba === 'cupons' && (
          <>
            <View style={[s.card, { borderTopWidth: 4, borderTopColor: cores.primaria }]}>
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

            <Text style={s.secao}>Cupons</Text>
            {cupons.length === 0 && <Text style={s.txt}>Nenhum cupom ainda.</Text>}
            {cupons.map((c) => (
              <View key={c.id} style={[s.card, !c.ativo && { opacity: 0.55 }]}>
                <View style={s.linhaEntre}>
                  <Text style={[s.titulo, { flex: 1, marginBottom: 0 }]}>{c.codigo} • R$ {Number(c.valor_desconto).toFixed(2)} off</Text>
                  <Text style={[s.selo, c.ativo ? { color: cores.sucesso, backgroundColor: cores.sucessoClaro } : { color: cores.textoSuave, backgroundColor: cores.superficieAlt }]}>{c.ativo ? 'ATIVO' : 'CANCELADO'}</Text>
                </View>
                <Text style={s.txt}>{c.loja_id ? `Cupom da loja ${c.lojas?.nome || ''} (a loja paga)` : 'Cupom do SambaFood (você paga)'}</Text>
                <Text style={s.txt}>Pedido mínimo R$ {Number(c.pedido_minimo).toFixed(2)} • Usado R$ {Number(c.verba_utilizada).toFixed(2)} / R$ {Number(c.limite_verba).toFixed(2)}</Text>
                {c.ativo && (
                  <TouchableOpacity style={[s.btnZerar, { backgroundColor: cores.erro, marginTop: 10, alignSelf: 'flex-start', paddingHorizontal: espaco.lg }]} onPress={() => cancelarCupom(c)}>
                    <Text style={s.txtBranco}>Cancelar cupom</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}
          </>
        )}

        {aba === 'notas' && (
          <>
            <Text style={s.secao}>Notas fiscais</Text>
            <Text style={[s.txt, { marginBottom: espaco.md }]}>Uma nota por loja no mês: comissão, mensalidade e estornos.</Text>
            <NotasAdmin />
          </>
        )}

        {aba === 'repasses' && (
          <>
            <Text style={s.secao}>Repasses por dia (Pix)</Text>
            <Text style={[s.txt, { marginBottom: espaco.md }]}>Últimos 7 dias de pedidos entregues, por loja.</Text>
            {repasses.length === 0 ? (
              <Text style={s.txt}>Nenhuma loja cadastrada.</Text>
            ) : repasses.map((r) => (
              <View key={r.loja_id} style={s.card}>
                <View style={s.linhaEntre}>
                  <Text style={[s.titulo, { flex: 1, marginBottom: 0 }]}>{r.nome}</Text>
                  <Text style={[s.selo, { color: corSaldo(r.saldo), backgroundColor: r.saldo > 0 ? '#FDECEC' : r.saldo < 0 ? cores.sucessoClaro : cores.superficieAlt }]}>
                    {r.saldo > 0 ? `Você paga R$ ${fmt(r.saldo)}` : r.saldo < 0 ? `A loja te paga R$ ${fmt(Math.abs(r.saldo))}` : 'Tudo acertado'}
                  </Text>
                </View>
                {r.dias.length === 0 ? (
                  <Text style={[s.txt, { marginTop: 6 }]}>Sem pedidos entregues nos últimos 7 dias.</Text>
                ) : r.dias.map((d) => (
                  <View key={d.dia} style={s.linhaDia}>
                    <Text style={[s.txt, { fontWeight: fonte.peso.semi, color: cores.texto }]}>{br(d.dia)} • {d.pedidos} pedido(s)</Text>
                    <Text style={[s.txt, { fontSize: fonte.tamanho.sm }]}>
                      cupons R$ {fmt(d.cupons)} • comissão R$ {fmt(d.comissao)} • saldo R$ {fmt(d.saldo)}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
          </>
        )}

        {aba === 'lojas' && (
          <>
            <Text style={s.secao}>Lojas: faturamento, plano e acerto (Pix)</Text>
            {lojas.map((l) => {
              const saldo = Number(l.saldo_carteira) || 0;
              return (
                <View key={l.id} style={[s.card, !l.ativa && { opacity: 0.8, borderColor: '#F3C1C1' }]}>
                  <View style={s.linhaEntre}>
                    {l.logo_url ? <Image source={{ uri: l.logo_url }} style={s.lojaLetra} /> : <View style={s.lojaLetra}><Text style={s.lojaLetraTxt}>{String(l.nome || 'L').trim().charAt(0).toUpperCase()}</Text></View>}
                    <Text style={[s.titulo, { flex: 1, marginBottom: 0 }]}>{l.nome}</Text>
                    <Text style={[s.selo, l.mp_conectado ? { color: cores.info, backgroundColor: cores.infoClaro } : { color: cores.textoSuave, backgroundColor: cores.superficieAlt }]}>{l.mp_conectado ? 'MP conectado' : 'Sem MP'}</Text>
                  </View>
                  {(() => {
                    const f = faturamento[l.id] || { mes: 0, anterior: 0 };
                    const plano = planos.find((p) => p.id === (l.plano_id || 'bairro'));
                    const proximo = l.plano_proximo ? planos.find((p) => p.id === l.plano_proximo) : null;
                    return (
                      <View style={s.boxMensal}>
                        <Text style={s.txt}>Faturamento do mês: <Text style={{ fontWeight: 'bold', color: cores.texto }}>R$ {fmt(f.mes)}</Text></Text>
                        <Text style={s.txt}>Mês passado: R$ {fmt(f.anterior)}</Text>
                        <Text style={[s.txt, { marginTop: 4 }]}>
                          Plano: <Text style={{ fontWeight: 'bold', color: cores.texto }}>{plano ? `${plano.nome} (${textoPlano(plano)})` : (l.plano_id || '—')}</Text>
                        </Text>
                        {proximo && proximo.id !== l.plano_id && (
                          <Text style={[s.txt, { fontSize: 12, color: cores.alerta }]}>Muda para {proximo.nome} no dia 1.</Text>
                        )}
                      </View>
                    );
                  })()}
                  {!l.ativa && <Text style={[s.txt, { color: cores.erro, fontWeight: 'bold' }]}>Removida do app</Text>}
                  {l.entrega_bloqueada && <Text style={[s.txt, { color: cores.erro, fontWeight: 'bold' }]}>Pagamento na entrega bloqueado</Text>}
                  <Text style={{ fontSize: fonte.tamanho.lg, fontWeight: fonte.peso.extra, color: corSaldo(saldo), marginVertical: 6 }}>
                    {saldo > 0 ? `Você paga R$ ${saldo.toFixed(2)} à loja` : saldo < 0 ? `A loja te paga R$ ${Math.abs(saldo).toFixed(2)}` : 'Tudo acertado'}
                  </Text>
                  {saldo !== 0 && <Text style={s.txt}>{saldo > 0 ? 'Cupons do SambaFood usados nos pedidos dela.' : 'Comissão dos pedidos pagos na entrega e mensalidade do Parceiro (abatida sozinha nas vendas online).'}</Text>}
                  {saldo !== 0 && (
                    <TouchableOpacity style={[s.btnZerar, { marginTop: 8 }]} onPress={() => registrarAcerto(l)}>
                      <Text style={s.txtBranco}>Pix feito — marcar como pago</Text>
                    </TouchableOpacity>
                  )}
                  <View style={[s.rowGap, { marginTop: 8 }]}>
                    <TouchableOpacity style={[s.btnContorno, { borderColor: l.entrega_bloqueada ? cores.sucesso : cores.alerta }]} onPress={() => trocarEntrega(l)}>
                      <Text style={[s.btnContornoTxt, { color: l.entrega_bloqueada ? cores.sucesso : cores.alerta }]}>{l.entrega_bloqueada ? 'Liberar pagar na entrega' : 'Bloquear pagar na entrega'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btnContorno, { borderColor: l.ativa ? cores.erro : cores.sucesso }]} onPress={() => trocarAtiva(l)}>
                      <Text style={[s.btnContornoTxt, { color: l.ativa ? cores.erro : cores.sucesso }]}>{l.ativa ? 'Remover loja' : 'Trazer loja de volta'}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </>
        )}

        <TouchableOpacity style={s.btnSair} onPress={() => supabase.auth.signOut().then(() => router.replace('/'))}>
          <Text style={{ color: cores.erro, fontWeight: 'bold' }}>Sair do Painel Admin</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: cores.fundo },
  centro: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: cores.fundo },
  tabs: { backgroundColor: cores.superficie, borderBottomWidth: 1, borderBottomColor: cores.borda, ...sombras.suave, zIndex: 2 },
  tabsInner: { flexDirection: 'row', paddingHorizontal: espaco.xs, width: '100%', maxWidth: 860, alignSelf: 'center' },
  tab: { flex: 1, paddingTop: espaco.sm + 2, paddingBottom: espaco.sm, alignItems: 'center', gap: 3, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabAtiva: { borderBottomColor: cores.primaria },
  tabTxt: { fontWeight: fonte.peso.semi, color: cores.textoSuave, fontSize: fonte.tamanho.sm },
  tabTxtAtiva: { color: cores.primaria, fontWeight: fonte.peso.extra },
  bolha: { position: 'absolute', top: -6, right: -12, backgroundColor: cores.alerta, borderRadius: raio.pill, minWidth: 18, height: 18, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: cores.superficie },
  bolhaTxt: { color: cores.branco, fontSize: fonte.tamanho.xs - 1, fontWeight: fonte.peso.extra },
  scroll: { padding: espaco.lg, paddingBottom: 48, width: '100%', maxWidth: 860, alignSelf: 'center' },
  destaque: { backgroundColor: '#14532D', borderRadius: raio.xl, padding: espaco.xl, marginBottom: espaco.md, ...sombras.media },
  destaqueRotulo: { color: '#BBF7D0', fontWeight: fonte.peso.extra, fontSize: fonte.tamanho.xs, letterSpacing: 0.8 },
  destaqueValor: { color: cores.branco, fontSize: 34, fontWeight: fonte.peso.extra, marginTop: espaco.xs, letterSpacing: -0.5 },
  destaqueSub: { color: '#BBF7D0', marginTop: espaco.xs, fontSize: fonte.tamanho.sm },
  metricas: { flexDirection: 'row', gap: espaco.sm + 2, marginBottom: espaco.md },
  metrica: { flex: 1, backgroundColor: cores.superficie, borderRadius: raio.lg, paddingVertical: espaco.md, paddingHorizontal: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave },
  metricaValor: { fontSize: fonte.tamanho.xxl, fontWeight: fonte.peso.extra, color: cores.texto },
  metricaDe: { fontSize: fonte.tamanho.md, color: cores.textoSuave, fontWeight: fonte.peso.semi },
  metricaRotulo: { fontSize: fonte.tamanho.xs, color: cores.textoSuave, fontWeight: fonte.peso.semi, marginTop: 2 },
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave },
  secao: { fontSize: fonte.tamanho.xl - 1, fontWeight: fonte.peso.extra, color: cores.texto, marginTop: espaco.sm, marginBottom: espaco.sm + 2, letterSpacing: -0.2 },
  titulo: { fontSize: fonte.tamanho.base + 1, fontWeight: fonte.peso.extra, color: cores.texto, marginBottom: espaco.sm - 2 },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, lineHeight: 20 },
  linhaEntre: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: espaco.sm + 2 },
  linhaDia: { marginTop: espaco.sm, paddingTop: espaco.sm, borderTopWidth: 1, borderTopColor: cores.borda },
  iconeCaixa: { width: 36, height: 36, borderRadius: raio.md, backgroundColor: cores.primariaClara, alignItems: 'center', justifyContent: 'center' },
  selo: { fontSize: fonte.tamanho.xs, fontWeight: fonte.peso.extra, paddingHorizontal: espaco.sm + 2, paddingVertical: 4, borderRadius: raio.pill, overflow: 'hidden' },
  lojaLetra: { width: 38, height: 38, borderRadius: raio.md, backgroundColor: cores.primariaClara, alignItems: 'center', justifyContent: 'center' },
  lojaLetraTxt: { fontSize: fonte.tamanho.lg, fontWeight: fonte.peso.extra, color: cores.primaria },
  rowGap: { flexDirection: 'row', gap: espaco.sm + 2, flexWrap: 'wrap' },
  input: { backgroundColor: cores.superficieAlt, borderRadius: raio.md, paddingVertical: espaco.md + 1, paddingHorizontal: espaco.lg - 2, marginBottom: espaco.sm + 2, fontSize: fonte.tamanho.base, color: cores.texto, borderWidth: 1, borderColor: cores.borda },
  btnPrincipal: { backgroundColor: cores.primaria, paddingVertical: espaco.lg - 1, borderRadius: raio.pill, alignItems: 'center', ...sombras.suave },
  btnZerar: { backgroundColor: cores.escuro, paddingVertical: espaco.md, paddingHorizontal: espaco.md, borderRadius: raio.pill, alignItems: 'center' },
  btnContorno: { flex: 1, minWidth: 150, paddingVertical: espaco.md - 1, paddingHorizontal: espaco.md, borderRadius: raio.pill, alignItems: 'center', borderWidth: 1.5, backgroundColor: cores.superficie },
  btnContornoTxt: { fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.sm },
  txtBranco: { color: cores.branco, fontWeight: fonte.peso.negrito },
  btnSair: { padding: espaco.lg, alignItems: 'center' },
  boxMensal: { backgroundColor: cores.superficieAlt, borderRadius: raio.md, padding: espaco.md, marginVertical: espaco.sm },
});
