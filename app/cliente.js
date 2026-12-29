import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, Alert, ActivityIndicator, Linking, Clipboard, Image, Modal, Share,
} from 'react-native';
import * as Location from 'expo-location';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { supabase } from '../lib/supabase';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { copiar, compartilhar } from '../lib/compartilhar';
import { avisar, confirmar } from '../lib/avisar';
import ChatPedido from '../components/ChatPedido';
import CartaoMercadoPago from '../components/CartaoMercadoPago';
import MapaEntregador from '../components/MapaEntregador';
import ContaLegal from '../components/ContaLegal';
import CarrosselCupons from '../components/CarrosselCupons';
import AjudaPedido from '../components/AjudaPedido';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';

import EscolherNoMapa, { enderecoDoPonto } from '../components/EscolherNoMapa';
import { EMAIL_SUPORTE } from '../lib/contato';
import { CHAVE_LOJA_PENDENTE } from '../lib/links';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { obterDispositivoId, registrarDispositivo } from '../lib/dispositivo';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLUNAS_LOJA, definirCobranca, lojaVisivel, textoAdicionais, setorProduto, categoriaLoja, categoriasDaLoja, iconeCategoria, fazEntrega, soRetirada, FORMAS_ENTREGA, formasDaLoja, textoPagEntrega } from '../lib/lojas';
import { mapaGrupos, calcularOpcoes, precoAPartirDe, temOpcoes, tamanhoEscolhido, maxDoGrupo, precoOpcao, fracao, saborDoAnuncio } from '../lib/opcoes';
import { registrarAvisosCliente, desligarAvisosCliente } from '../lib/notificacoes';
import { calcularDistanciaKm, calcularFreteLoja, calcularResumoPedido, comAbertaAgora, tempoEstimado, areaBloqueada, raioDaLoja } from '../lib/calculos';

const STATUS_LABEL = {
  aguardando_pagamento: 'Aguardando pagamento',
  pendente: 'Recebido',
  preparo: 'Em preparo',
  saiu_entrega: 'Saiu para entrega',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

function rotuloStatus(status, tipo) {
  if (tipo === 'retirada') {
    if (status === 'saiu_entrega') return 'Pronto p/ retirar';
    if (status === 'entregue') return 'Retirado';
  }
  return STATUS_LABEL[status] || status;
}

function ocorrenciaDe(p) {
  const r = p?.reclamacoes;
  return Array.isArray(r) ? r[0] || null : r || null;
}

function horaCurta(t) {
  return t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
}

// Etapas do pedido com a hora de cada uma (as horas vêm do banco, v11).
// Pedidos antigos, sem as horas, mostram só as etapas.
function etapasPedido(p) {
  const retirada = p.tipo_entrega === 'retirada';
  const online = p.metodo_pagamento !== 'entrega';
  const ordem = ['aguardando_pagamento', 'pendente', 'preparo', 'saiu_entrega', 'entregue'];
  const cancelado = p.status === 'cancelado';
  // Até onde o pedido chegou (no cancelado, pela última hora marcada)
  let nivel = ordem.indexOf(p.status);
  if (cancelado) {
    nivel = p.entregue_em ? 4 : p.saiu_em ? 3 : p.preparo_em ? 2 : p.recebido_em ? 1 : 0;
  }
  const lista = [
    { chave: 'feito', titulo: 'Pedido feito', hora: p.criado_em, n: 0 },
  ];
  if (online) {
    lista.push({ chave: 'pago', titulo: nivel >= 1 ? 'Pagamento aprovado' : 'Aguardando pagamento', hora: p.recebido_em, n: 1, sub: nivel >= 1 ? 'A loja recebeu seu pedido' : null });
  } else {
    lista.push({ chave: 'recebido', titulo: 'Loja recebeu o pedido', hora: p.recebido_em, n: 1 });
  }
  lista.push({ chave: 'preparo', titulo: 'Em preparo', hora: p.preparo_em, n: 2, sub: 'A loja aceitou e está preparando' });
  lista.push({ chave: 'saiu', titulo: retirada ? 'Pronto para retirar' : 'Saiu para entrega', hora: p.saiu_em, n: 3 });
  lista.push({ chave: 'fim', titulo: retirada ? 'Retirado' : 'Entregue', hora: p.entregue_em, n: 4 });

  const etapas = lista.map((e) => {
    // No pagamento online, "feito" e "aguardando pagamento" contam juntos até pagar
    const feito = e.n === 0 || (online ? e.n <= nivel : e.n <= Math.max(nivel, 1));
    return { ...e, feito, atual: false };
  });
  if (cancelado) {
    const ult = etapas.filter((e) => e.feito).pop();
    const corte = etapas.indexOf(ult);
    const ficou = etapas.slice(0, corte + 1);
    ficou.push({ chave: 'cancelado', titulo: 'Cancelado', hora: p.cancelado_em, feito: true, atual: true, cancelado: true });
    return ficou;
  }
  const proxima = etapas.find((e) => !e.feito);
  if (proxima) proxima.atual = true;
  else etapas[etapas.length - 1].atual = true;
  return etapas;
}

function LinhaDoTempo({ p }) {
  const etapas = etapasPedido(p);
  return (
    <View style={s.linha}>
      {etapas.map((e, i) => {
        const ultima = i === etapas.length - 1;
        const cor = e.cancelado ? '#C62828' : e.feito ? '#EA1D2C' : '#CCC';
        const proximaFeita = !ultima && etapas[i + 1].feito;
        return (
          <View key={e.chave} style={{ flexDirection: 'row' }}>
            <View style={{ width: 22, alignItems: 'center' }}>
              <View style={[s.ponto, { borderColor: cor, backgroundColor: e.feito ? cor : '#FFF' }, e.atual && !e.feito && { borderWidth: 3 }]}>
                {e.feito ? <Text style={s.pontoTxt}>{e.cancelado ? '✕' : '✓'}</Text> : null}
              </View>
              {!ultima && <View style={[s.traco, { backgroundColor: proximaFeita ? '#EA1D2C' : '#DDD' }]} />}
            </View>
            <View style={{ flex: 1, paddingLeft: 10, paddingBottom: ultima ? 0 : 14 }}>
              <View style={s.rowBetween}>
                <Text style={[s.etapaTitulo, !e.feito && !e.atual && { color: '#999', fontWeight: '600' }, e.cancelado && { color: '#C62828' }]}>
                  {e.titulo}{e.atual && !e.feito ? ' • próximo' : ''}
                </Text>
                {e.feito && e.hora ? <Text style={s.etapaHora}>{horaCurta(e.hora)}</Text> : null}
              </View>
              {e.sub && e.feito ? <Text style={s.etapaSub}>{e.sub}</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

// Avisos já mostrados (id da mensagem/cupom). Fica fora da tela: se a tela montar de novo
// ou o tempo real entregar o mesmo evento duas vezes, o aviso aparece uma vez só.
const avisosMostrados = new Set();
function avisarUmaVez(chave, titulo, texto) {
  if (chave) {
    if (avisosMostrados.has(chave)) return;
    avisosMostrados.add(chave);
  }
  avisar(titulo, texto);
}
const ESPERA_MOTOBOY_MS = 6 * 60 * 1000; // espera depois do "Cheguei" (a mesma do banco, v31)
function horaBrasilia(ms) {
  const d = new Date(ms - 3 * 3600 * 1000); // Brasília: UTC-3, sem horário de verão
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}

export default function ClienteScreen() {
  const router = useRouter();
  const { loja: lojaDoLink } = useLocalSearchParams(); // sambafood://cliente?loja=<id>
  const linkAberto = useRef(null);
  const [aba, setAba] = useState('lojas'); // 'lojas' | 'pedidos' | 'conta'
  const [carregando, setCarregando] = useState(true);
  const [userId, setUserId] = useState(null);
  const [configApp, setConfigApp] = useState({ taxa_pix_entrega: 5, taxa_cartao_online: 5, taxa_conveniencia_cartao: 1 });
  const exigirMp = useRef(false); // admin ligou "só lojas com Mercado Pago"

  // Lojas, Cardápio e Carrinho
  const [lojas, setLojas] = useState([]);
  const [favoritos, setFavoritos] = useState([]); // ids das lojas favoritas
  const [lojaSelecionada, setLojaSelecionada] = useState(null);
  const [produtos, setProdutos] = useState([]);
  const [carrinho, setCarrinho] = useState([]);
  // Barra fixa do carrinho: leva direto ao "Finalizar Pedido" sem rolar o cardápio todo
  const insets = useSafeAreaInsets();
  const scrollRef = useRef(null);
  const yCheckout = useRef(null);
  const [checkoutNaTela, setCheckoutNaTela] = useState(false);
  useEffect(() => { if (carrinho.length === 0) { yCheckout.current = null; setCheckoutNaTela(false); } }, [carrinho.length, lojaSelecionada?.id]);
  const [adicionaisPorProduto, setAdicionaisPorProduto] = useState({}); // produto_id -> [adicionais]
  const [modalProd, setModalProd] = useState(null);
  const [cartaoPedido, setCartaoPedido] = useState(null); // { id, chave, valor, email } com o formulário de cartão aberto
  const [selAdicionais, setSelAdicionais] = useState({}); // adicional_id -> quantidade
  const [gruposPorProduto, setGruposPorProduto] = useState({}); // produto_id -> [grupos de opções]
  const [selOpcoes, setSelOpcoes] = useState({}); // grupo_id -> [opcao_id]
  const [passo, setPasso] = useState(0); // passo da montagem (pizza): 1 grupo por tela, depois o resumo
  const [setorAtivo, setSetorAtivo] = useState('Todos');
  const [avaliacoes, setAvaliacoes] = useState([]);
  const [verTodasAval, setVerTodasAval] = useState(false);
  const [indicacao, setIndicacao] = useState(null);
  const [codigoVizinho, setCodigoVizinho] = useState('');
  const [usandoCodigo, setUsandoCodigo] = useState(false);
  const [categoriaAtiva, setCategoriaAtiva] = useState('Todas'); // filtro de categoria na tela inicial
  const [vistoChat, setVistoChat] = useState({}); // pedido_id -> última vez que o cliente abriu a conversa
  const ordemSorteio = useRef({}); // loja_id -> número sorteado (ordem aleatória, fixa enquanto o app está aberto)
  const [obsItem, setObsItem] = useState('');

  // Endereço, GPS, Cupom e Pagamento
  const [endereco, setEndereco] = useState('');
  const [tipoEntrega, setTipoEntrega] = useState('entrega'); // 'entrega' | 'retirada'
  const [latCliente, setLatCliente] = useState(null);
  const [lngCliente, setLngCliente] = useState(null);
  const [mapaAberto, setMapaAberto] = useState(false);
  const [inicialMapa, setInicialMapa] = useState(null);
  const [usandoSalvo, setUsandoSalvo] = useState(false);
  // Onde a pessoa quer receber (topo da tela inicial): filtra as lojas que entregam ali
  const [localVer, setLocalVer] = useState(null); // { lat, lng, rotulo }
  const [escolherLocal, setEscolherLocal] = useState(false);
  const [mapaLocalAberto, setMapaLocalAberto] = useState(false);
  const [buscandoLocal, setBuscandoLocal] = useState(false);
  const [metodoPagamento, setMetodoPagamento] = useState('pix_online'); // 'pix_online' | 'cartao_online' | 'entrega'
  const [pagEntrega, setPagEntrega] = useState(null); // 'dinheiro' | 'pix' | 'credito' | 'debito' | 'vale'
  const [bandeiraEntrega, setBandeiraEntrega] = useState(null);
  const [semTroco, setSemTroco] = useState(false);
  const [trocoPara, setTrocoPara] = useState('');
  const [codigoCupom, setCodigoCupom] = useState('');
  const [cupomAplicado, setCupomAplicado] = useState(null);

  // Pedidos do Cliente
  const [meusPedidos, setMeusPedidos] = useState([]);
  const [cancelando, setCancelando] = useState(null); // id do pedido sendo cancelado
  const [cuponsAtivos, setCuponsAtivos] = useState([]);
  const [enviandoPedido, setEnviandoPedido] = useState(false);

  // Busca (lupa)
  const [busca, setBusca] = useState('');
  const [resultado, setResultado] = useState(null); // { lojas: [], produtos: [] }
  const ultimaBusca = useRef('');

  const [pedidoExpandido, setPedidoExpandido] = useState(null);
  const [notas, setNotas] = useState({}); // pedido_id -> { nota, comentario }

  // Conversa do pedido e Minha Conta
  const [chatPedido, setChatPedido] = useState(null);
  const [perfil, setPerfil] = useState(null);
  const [novoTelefone, setNovoTelefone] = useState('');
  const [salvandoTel, setSalvandoTel] = useState(false);

  // Canais de tempo real desta tela: um de cada, removidos ao sair da tela
  const canalPedidos = useRef(null);
  const canalCupons = useRef(null);
  useEffect(() => {
    iniciar();
    return () => {
      if (canalPedidos.current) { supabase.removeChannel(canalPedidos.current); canalPedidos.current = null; }
      if (canalCupons.current) { supabase.removeChannel(canalCupons.current); canalCupons.current = null; }
    };
  }, []);

  // Relógio do "O motoboy chegou" (só roda enquanto há pedido com chegada marcada)
  const [agoraRelogio, setAgoraRelogio] = useState(Date.now());
  const temChegada = meusPedidos.some((p) => p.status === 'saiu_entrega' && p.chegou_em);
  useEffect(() => {
    if (!temChegada) return undefined;
    setAgoraRelogio(Date.now());
    const t = setInterval(() => setAgoraRelogio(Date.now()), 1000);
    return () => clearInterval(t);
  }, [temChegada]);

  // Link da loja chegou com o app já aberto
  useEffect(() => {
    if (!carregando && lojaDoLink && linkAberto.current !== String(lojaDoLink)) abrirLojaDoLink(String(lojaDoLink));
  }, [carregando, lojaDoLink]);

  async function iniciar() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      // Guarda a loja do link para abrir depois do login
      if (lojaDoLink) {
        try { await AsyncStorage.setItem(CHAVE_LOJA_PENDENTE, JSON.stringify({ id: String(lojaDoLink), em: Date.now() })); } catch (e) { /* ok */ }
      }
      return router.replace('/');
    }
    setUserId(user.id);
    carregarEnderecoSalvo(user.id);
    iniciarLocalVer(user.id);

    const { data: cfg } = await supabase.from('config_app').select('*').eq('id', 1).single();
    if (cfg) setConfigApp(cfg);
    exigirMp.current = !!cfg?.exigir_mp;
    definirCobranca(cfg?.cobrar_mensalidade);

    await carregarLojas();
    await carregarCupons();
    escutarCupons();
    carregarIndicacao();
    registrarDispositivo();
    await carregarMeusPedidos(user.id);
    await carregarFavoritos();
    await carregarPerfil(user.id);
    escutarMeusPedidos(user.id);
    setCarregando(false);
    registrarAvisosCliente();
    if (!lojaDoLink) abrirLojaPendente();
  }

  // Loja de um link aberto antes do login (vale por 1 dia)
  async function abrirLojaPendente() {
    try {
      const salvo = JSON.parse((await AsyncStorage.getItem(CHAVE_LOJA_PENDENTE)) || 'null');
      if (!salvo?.id) return;
      await AsyncStorage.removeItem(CHAVE_LOJA_PENDENTE);
      if (Date.now() - Number(salvo.em || 0) < 24 * 3600 * 1000) abrirLojaDoLink(salvo.id);
    } catch (e) { /* sem problema: só não abre a loja */ }
  }

  // Busca a loja direto no banco (pode não estar na lista) e já abre o cardápio
  async function buscarLojaVisivel(lojaId) {
    if (!/^[0-9a-fA-F-]{36}$/.test(String(lojaId || ''))) return null;
    const { data } = await supabase.from('lojas').select(COLUNAS_LOJA).eq('id', lojaId).maybeSingle();
    if (!data || !lojaVisivel(data, exigirMp.current)) return null;
    const [l] = await abertasDoBanco([comAbertaAgora(data)]);
    return l;
  }

  async function abrirLojaDoLink(lojaId) {
    linkAberto.current = lojaId;
    try { await AsyncStorage.removeItem(CHAVE_LOJA_PENDENTE); } catch (e) { /* ok */ }
    const loja = await buscarLojaVisivel(lojaId);
    if (!loja) return avisar('Loja indisponível', 'Esta loja não está recebendo pedidos pelo SambaFood agora. Veja as outras lojas do bairro!');
    setAba('lojas'); setChatPedido(null); setBusca(''); setResultado(null);
    await abrirLoja(loja);
    if (!loja.aberta) avisar(`${loja.nome} está fechada agora`, 'Você já pode ver o cardápio. Volte no horário de funcionamento para pedir.');
  }

  function escutarMeusPedidos(uid) {
    if (canalPedidos.current) supabase.removeChannel(canalPedidos.current);
    canalPedidos.current = supabase.channel(`pedidos-cliente-${Date.now()}`).on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'pedidos', filter: `cliente_id=eq.${uid}` },
      () => carregarMeusPedidos(uid)
    ).on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'reclamacoes', filter: `cliente_id=eq.${uid}` },
      () => carregarMeusPedidos(uid)
    ).on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'mensagens_pedido' },
      (ev) => {
        const quem = ev.new?.autor_tipo;
        if (quem && quem !== 'cliente') {
          carregarMeusPedidos(uid);
          avisarUmaVez(ev.new.id ? 'msg-' + ev.new.id : null, quem === 'entregador' ? 'Mensagem do motoboy' : 'Mensagem da loja', `${ev.new.texto || ''}\n\nVeja em "Meus Pedidos" > Entrar em contato com a loja.`);
        }
      }
    ).subscribe();
  }

  async function carregarPerfil(uid) {
    const { data } = await supabase.from('perfis').select('nome, telefone, so_online_restantes').eq('id', uid).single();
    if (data) { setPerfil(data); setNovoTelefone(data.telefone || ''); }
  }

  async function salvarTelefone() {
    const digitos = novoTelefone.replace(/\D/g, '');
    if (digitos.length < 10 || digitos.length > 13) return avisar('Número inválido', 'Digite o DDD e o número, ex.: 21 99999-9999.');
    setSalvandoTel(true);
    const { data, error } = await supabase.rpc('atualizar_meu_telefone', { p_telefone: novoTelefone.trim() });
    setSalvandoTel(false);
    if (error || !data) return avisar('Não foi possível salvar', error?.message || 'Tente de novo em alguns instantes.');
    avisar('Telefone atualizado!', 'Número atualizado.');
    carregarPerfil(userId);
  }


  async function carregarIndicacao() {
    const { data } = await supabase.rpc('minha_indicacao');
    if (data) setIndicacao(data);
  }

  async function compartilharIndicacao() {
    if (!indicacao) return;
    const v = Number(indicacao.valor).toFixed(2).replace('.', ',');
    try {
      await compartilhar(`Pede comida aqui no bairro pelo SambaFood! Usa meu código ${indicacao.codigo} em Minha Conta antes do primeiro pedido e ganha R$ ${v} de desconto.`);
    } catch (e) {}
  }

  async function usarCodigoVizinho() {
    const cod = codigoVizinho.trim().toUpperCase();
    if (!cod) return avisar('Digite o código', 'Escreva o código que o seu vizinho te passou.');
    setUsandoCodigo(true);
    const { data, error } = await supabase.rpc('usar_codigo_indicacao', { p_codigo: cod, p_dispositivo: await obterDispositivoId() });
    setUsandoCodigo(false);
    if (error) return avisar('Não deu certo', error.message);
    setCodigoVizinho('');
    avisar('Cupom liberado!', `Use ${data.cupom} e ganhe R$ ${Number(data.valor).toFixed(2)} no seu primeiro pedido a partir de R$ ${Number(data.pedido_minimo).toFixed(2)}.${data.validade_dias ? ` Vale por ${data.validade_dias} dias.` : ''} Ele já aparece na página das lojas.`);
    carregarIndicacao();
    carregarCupons();
  }

  async function carregarCupons() {
    const { data } = await supabase.from('cupons').select('*, lojas(nome)').eq('ativo', true).order('criado_em', { ascending: false });
    if (data) setCuponsAtivos(data.filter((c) => Number(c.limite_verba) - Number(c.verba_utilizada) >= Number(c.valor_desconto)
      && (!c.valido_ate || new Date(c.valido_ate) > new Date())));
  }

  // Aviso na hora quando o admin cria um cupom novo (com o app aberto)
  function escutarCupons() {
    if (canalCupons.current) supabase.removeChannel(canalCupons.current);
    canalCupons.current = supabase.channel(`cupons-${Date.now()}`).on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'cupons' },
      (ev) => {
        carregarCupons();
        if (ev.eventType === 'INSERT' && ev.new?.ativo) {
          avisarUmaVez(ev.new.id ? 'cupom-' + ev.new.id : null, 'Cupom novo!', `${ev.new.loja_id ? 'Uma loja criou um cupom: ' : ''}Use ${ev.new.codigo} e ganhe R$ ${Number(ev.new.valor_desconto).toFixed(2)} de desconto em pedidos a partir de R$ ${Number(ev.new.pedido_minimo).toFixed(2)}.`);
        }
      }
    ).subscribe();
  }

  async function pesquisar(texto) {
    setBusca(texto);
    const t = texto.trim().replace(/[,()%*]/g, ' ').trim();
    ultimaBusca.current = t;
    if (t.length < 2) return setResultado(null);
    const termo = `%${t}%`;
    const [{ data: ls }, { data: ps }] = await Promise.all([
      supabase.from('lojas').select(COLUNAS_LOJA).eq('ativa', true).or(`nome.ilike.${termo},categoria.ilike.${termo}`).limit(20),
      supabase.from('produtos').select('*, lojas(id, nome, aberta, ativa, mp_conectado, entrega_bloqueada, horario_auto, horario_abre, horario_fecha, horarios, pausada_ate, mensalidade_status, teste_ate, mensalidade_paga_ate)').eq('disponivel', true)
        .or(`nome.ilike.${termo},descricao.ilike.${termo},categoria.ilike.${termo}`).limit(40),
    ]);
    if (ultimaBusca.current !== t) return; // chegou resposta de uma busca antiga
    let lojasRes = (ls || []).filter((l) => lojaVisivel(l, exigirMp.current)).map(comAbertaAgora);
    let produtosBase = (ps || []).filter((p) => lojaVisivel(p.lojas, exigirMp.current)).map((p) => ({ ...p, lojas: comAbertaAgora(p.lojas) }));
    const lojasProd = await abertasDoBanco(produtosBase.map((p) => p.lojas));
    lojasRes = await abertasDoBanco(lojasRes);
    if (ultimaBusca.current !== t) return;
    ordenarLojas(lojasRes);
    const produtosRes = produtosBase.map((p, i) => ({ ...p, lojas: lojasProd[i] }))
      .sort((a, b) => Number(b.lojas.aberta) - Number(a.lojas.aberta) || Number(a.preco) - Number(b.preco));
    setResultado({ lojas: lojasRes, produtos: produtosRes });
  }

  function abrirLojaPorId(lojaId) {
    const loja = lojas.find((l) => l.id === lojaId);
    if (!loja) return avisar('Loja indisponível', 'Esta loja não está aceitando pedidos agora.');
    setBusca(''); setResultado(null);
    abrirLoja(loja);
  }

  async function confirmarRecebimento(p) {
    if (!(await confirmar('Recebeu o pedido?', 'Confirme só se o pedido já chegou nas suas mãos.', 'Recebi'))) return;
    const { data, error } = await supabase.rpc('confirmar_recebimento', { p_pedido: p.id });
    if (error || !data) return avisar('Não foi possível confirmar', 'Tente de novo em alguns instantes.');
    avisar('Bom apetite!', 'Pedido marcado como entregue.');
    carregarMeusPedidos(userId);
  }

  async function enviarNota(p) {
    const n = notas[p.id] || {};
    if (!n.nota) return avisar('Escolha a nota', 'Toque nas estrelas de 1 a 5.');
    const { data, error } = await supabase.rpc('avaliar_pedido', { p_pedido: p.id, p_nota: n.nota, p_comentario: n.comentario || null });
    if (error || !data) return avisar('Não foi possível enviar', 'Tente de novo em alguns instantes.');
    avisar('Obrigado!', 'Sua nota foi enviada para a loja.');
    carregarMeusPedidos(userId);
  }


  // Abertas primeiro; entre elas, ordem sorteada (ninguém fica sempre no topo)
  function sorteio(id) {
    if (ordemSorteio.current[id] === undefined) ordemSorteio.current[id] = Math.random();
    return ordemSorteio.current[id];
  }
  function ordenarLojas(lista) {
    return lista.sort((a, b) => Number(b.aberta) - Number(a.aberta) || sorteio(a.id) - sorteio(b.id));
  }

  // Etiqueta ABERTA/FECHADA: o banco decide (horário, pausa, trava do acerto, dados fiscais).
  // Se a consulta falhar, fica o cálculo local.
  async function abertasDoBanco(lista) {
    const ids = [...new Set((lista || []).map((l) => l && l.id).filter(Boolean))];
    if (!ids.length) return lista;
    const { data, error } = await supabase.rpc('lojas_abertas_agora', { p_ids: ids });
    if (error || !Array.isArray(data)) return lista;
    const abertas = new Set(data.map((r) => (typeof r === 'string' ? r : r.lojas_abertas_agora)));
    return lista.map((l) => (l ? { ...l, aberta: !!l.aberta && abertas.has(l.id) } : l));
  }

  async function carregarLojas() {
    const { data } = await supabase.from('lojas').select(COLUNAS_LOJA).eq('ativa', true);
    if (data) setLojas(ordenarLojas(await abertasDoBanco(data.filter((l) => lojaVisivel(l, exigirMp.current)).map(comAbertaAgora))));
  }

  async function abrirLoja(loja) {
    setLojaSelecionada(loja);
    if (userId) carregarPerfil(userId);
    setCarrinho([]);
    setCupomAplicado(null);
    setSetorAtivo('Todos');
    setMetodoPagamento(loja.mp_conectado || (perfil && perfil.so_online_restantes > 0) ? 'pix_online' : 'entrega');
    setPagEntrega(null); setBandeiraEntrega(null); setSemTroco(false); setTrocoPara('');
    setTipoEntrega(soRetirada(loja) ? 'retirada' : 'entrega');
    setAvaliacoes([]); setVerTodasAval(false);
    supabase.rpc('avaliacoes_loja', { p_loja: loja.id }).then(({ data: av }) => { if (av) setAvaliacoes(av); });
    const { data } = await supabase.from('produtos').select('*').eq('loja_id', loja.id).eq('disponivel', true);
    if (data) setProdutos(data);
    const { data: adds } = await supabase.from('produto_adicionais').select('*').eq('loja_id', loja.id).eq('ativo', true).order('criado_em');
    const mapa = {};
    (adds || []).forEach((a) => { (mapa[a.produto_id] = mapa[a.produto_id] || []).push(a); });
    setAdicionaisPorProduto(mapa);
    const { data: grs } = await supabase.from('produto_grupos').select('*, grupo_opcoes(*)').eq('loja_id', loja.id);
    const grupos = mapaGrupos(grs);
    setGruposPorProduto(grupos);
    return { produtos: data || [], adicionais: mapa, grupos };
  }

  // "Pedir de novo": monta o carrinho com os itens do pedido antigo, pelos preços de hoje
  async function pedirDeNovo(p) {
    const itens = p.pedido_itens || [];
    if (itens.length === 0) return avisar('Pedido sem itens', 'Não encontramos os itens deste pedido.');
    if (carrinho.length > 0) {
      const outra = lojaSelecionada && lojaSelecionada.id !== p.loja_id;
      const ok = await confirmar('Trocar o carrinho?',
        outra ? `Seu carrinho tem itens de ${lojaSelecionada.nome}. Para pedir de novo em ${p.lojas?.nome || 'outra loja'}, ele será esvaziado.` : 'Os itens que estão no carrinho agora serão trocados pelos deste pedido.',
        'Trocar');
      if (!ok) return;
    }
    const loja = await buscarLojaVisivel(p.loja_id);
    if (!loja) return avisar('Loja indisponível', `${p.lojas?.nome || 'Esta loja'} não está recebendo pedidos pelo SambaFood agora.`);

    const { produtos: prods, adicionais, grupos } = await abrirLoja(loja);
    const novo = [];
    const fora = [];
    itens.forEach((i) => {
      const prod = prods.find((x) => x.id === i.produto_id);
      if (!prod) return fora.push(i.nome_produto);
      const adds = [];
      // Opções (pizza): refaz a escolha e confere com o cardápio de hoje
      const gruposProd = grupos[prod.id] || [];
      const selAnt = {};
      (i.adicionais || []).filter((a) => a.grupo_id).forEach((a) => { (selAnt[a.grupo_id] = selAnt[a.grupo_id] || []).push(a.id); });
      const calc = calcularOpcoes(gruposProd, selAnt);
      const opcoesOk = gruposProd.length === 0 || (!calc.erro && calc.lista.length === (i.adicionais || []).filter((a) => a.grupo_id).length);
      if (!opcoesOk) return fora.push(prod.nome);
      (i.adicionais || []).filter((a) => !a.grupo_id).forEach((a) => {
        const atual = (adicionais[prod.id] || []).find((x) => x.id === a.id);
        if (!atual) return fora.push(`${a.nome} (adicional de ${prod.nome})`);
        adds.push({ id: atual.id, nome: atual.nome, preco: Number(atual.preco), qtd: Number(a.qtd) || 1 });
      });
      const obs = String(i.observacao || '').trim();
      const opcoes = calc.lista.map((o) => o.id);
      const chave = `${prod.id}|${opcoes.join(',')}|${adds.map((a) => `${a.id}x${a.qtd}`).sort().join(',')}|${obs}`;
      const preco = Number(prod.preco) + calc.preco + adds.reduce((acc, a) => acc + a.preco * a.qtd, 0);
      const qtd = Math.max(1, Number(i.quantidade) || 1);
      const igual = novo.find((x) => x.chave === chave);
      if (igual) igual.qtd += qtd;
      else novo.push({ ...prod, chave, preco, adicionais: [...calc.lista, ...adds], opcoes, observacao: obs, qtd });
    });
    setCarrinho(novo);
    setAba('lojas'); setChatPedido(null); setBusca(''); setResultado(null);
    if (p.tipo_entrega === 'retirada' && loja.aceita_retirada) setTipoEntrega('retirada');
    if (p.tipo_entrega !== 'retirada' && !endereco.trim() && p.endereco_entrega) setEndereco(p.endereco_entrega);

    const avisos = [];
    if (novo.length === 0) avisos.push('Nenhum item deste pedido está disponível hoje. Escolha outros no cardápio.');
    else avisos.push('Confira o carrinho no fim do cardápio: os preços são os de hoje.');
    if (novo.length > 0 && fora.length > 0) avisos.push(`Ficaram de fora (indisponíveis): ${fora.join(', ')}.`);
    if (!loja.aberta) avisos.push('A loja está fechada agora. Você pode finalizar quando ela abrir.');
    avisar(novo.length > 0 ? 'Carrinho pronto!' : 'Itens indisponíveis', avisos.join('\n\n'));
  }

  // Abre a telinha do produto: adicionais + observação (ex.: sem cebola)
  function adicionarAoCarrinho(prod) {
    setModalProd(prod);
    setSelAdicionais({});
    setObsItem('');
    setPasso(0);
    // Já deixa marcada a 1ª opção dos grupos obrigatórios de escolha única (ex.: massa tradicional, sem borda) — menos o tamanho
    const pre = {};
    (gruposPorProduto[prod.id] || []).forEach((g) => {
      if (!g.eh_tamanho && !g.segue_tamanho && g.min === 1 && g.max === 1 && g.opcoes.length > 0 && precoOpcao(g.opcoes[0]) === 0) pre[g.id] = [g.opcoes[0].id];
    });
    // Anúncio que já é um sabor: esse sabor vem marcado e travado (o cliente escolhe só a outra metade)
    const proprio = saborDoAnuncio(prod, gruposPorProduto[prod.id] || []);
    if (proprio) pre[proprio.grupoId] = [proprio.opcaoId];
    setSelOpcoes(pre);
  }

  // Marca/desmarca uma opção respeitando o máximo do grupo (o de sabores segue o tamanho)
  function escolherOpcao(prod, g, o) {
    const grupos = gruposPorProduto[prod.id] || [];
    const proprio = saborDoAnuncio(prod, grupos);
    if (proprio && proprio.opcaoId === o.id) return; // sabor do anúncio não sai
    setSelOpcoes((prev) => {
      const atual = prev[g.id] || [];
      let novo = { ...prev };
      if (proprio && proprio.grupoId === g.id && maxDoGrupo(g, tamanhoEscolhido(grupos, prev)) === 1) {
        return prev; // tamanho de 1 sabor: fica só o do anúncio
      } else if (g.eh_tamanho || maxDoGrupo(g, tamanhoEscolhido(grupos, prev)) === 1) {
        novo[g.id] = atual.includes(o.id) && g.min === 0 ? [] : [o.id];
      } else if (atual.includes(o.id)) {
        novo[g.id] = atual.filter((x) => x !== o.id);
      } else {
        const max = maxDoGrupo(g, tamanhoEscolhido(grupos, prev));
        if (atual.length >= max) {
          // Pizza de 2 sabores com o do anúncio travado: tocar em outro troca a outra metade
          if (proprio && proprio.grupoId === g.id && max === 2) novo[g.id] = [proprio.opcaoId, o.id];
          else return prev;
        } else novo[g.id] = [...atual, o.id];
      }
      // Trocou o tamanho: corta sabores além do novo limite
      if (g.eh_tamanho) {
        const tam = tamanhoEscolhido(grupos, novo);
        grupos.filter((x) => x.segue_tamanho).forEach((x) => {
          let l = novo[x.id] || [];
          if (proprio && proprio.grupoId === x.id) l = [proprio.opcaoId, ...l.filter((id) => id !== proprio.opcaoId)];
          novo[x.id] = l.slice(0, maxDoGrupo(x, tam));
        });
      }
      return novo;
    });
  }

  function confirmarItem() {
    const prod = modalProd;
    const adds = (adicionaisPorProduto[prod.id] || [])
      .filter((a) => (selAdicionais[a.id] || 0) > 0)
      .map((a) => ({ id: a.id, nome: a.nome, preco: Number(a.preco), qtd: selAdicionais[a.id] }));
    const obs = obsItem.trim();
    const calc = calcularOpcoes(gruposPorProduto[prod.id] || [], selOpcoes);
    if (calc.erro) return avisar('Falta escolher', calc.erro + '.');
    const opcoes = calc.lista.map((o) => o.id);
    const chave = `${prod.id}|${opcoes.join(',')}|${adds.map((a) => `${a.id}x${a.qtd}`).sort().join(',')}|${obs}`;
    const preco = Number(prod.preco) + calc.preco + adds.reduce((acc, a) => acc + a.preco * a.qtd, 0);
    setCarrinho((prev) => {
      if (prev.find((i) => i.chave === chave)) return prev.map((i) => (i.chave === chave ? { ...i, qtd: i.qtd + 1 } : i));
      return [...prev, { ...prod, chave, preco, adicionais: [...calc.lista, ...adds], opcoes, observacao: obs, qtd: 1 }];
    });
    setModalProd(null);
  }

  function mudarQtdLinha(chave, delta) {
    setCarrinho((prev) => prev.map((i) => (i.chave === chave ? { ...i, qtd: i.qtd + delta } : i)).filter((i) => i.qtd > 0));
  }

  // "-" no cartão do produto: tira 1 da última linha desse produto
  function removerDoCarrinho(prodId) {
    setCarrinho((prev) => {
      const ult = [...prev].reverse().find((i) => i.id === prodId);
      if (!ult) return prev;
      return prev.map((i) => (i.chave === ult.chave ? { ...i, qtd: i.qtd - 1 } : i)).filter((i) => i.qtd > 0);
    });
  }

  // Endereço salvo neste aparelho (por conta): o próximo pedido já vem preenchido
  const chaveEndereco = (uid) => `sambafood_endereco_${uid}`;
  async function carregarEnderecoSalvo(uid) {
    try {
      const salvo = JSON.parse((await AsyncStorage.getItem(chaveEndereco(uid))) || 'null');
      if (salvo?.endereco && salvo?.lat) {
        setEndereco((e) => e || salvo.endereco);
        setLatCliente((v) => v ?? salvo.lat);
        setLngCliente((v) => v ?? salvo.lng);
        setUsandoSalvo(true);
      }
    } catch (e) { /* ok */ }
  }
  // ===== Local para ver lojas (estilo "Entregar em" do iFood) =====
  const CHAVE_LOCAL_VER = 'sambafood_local_ver';
  async function definirLocalVer(p, comoEntrega = true) {
    const local = { lat: p.lat, lng: p.lng, rotulo: p.rotulo || 'Local marcado no mapa' };
    setLocalVer(local);
    try { await AsyncStorage.setItem(CHAVE_LOCAL_VER, JSON.stringify(local)); } catch (e) { /* ok */ }
    if (comoEntrega) {
      // O pedido já sai para este ponto (dá para ajustar no carrinho)
      setLatCliente(p.lat);
      setLngCliente(p.lng);
      if (p.rotulo) setEndereco(p.rotulo);
      setUsandoSalvo(false);
    }
  }
  async function iniciarLocalVer(uid) {
    try {
      const salvo = JSON.parse((await AsyncStorage.getItem(CHAVE_LOCAL_VER)) || 'null');
      if (salvo?.lat) { setLocalVer(salvo); return; }
      const end = JSON.parse((await AsyncStorage.getItem(chaveEndereco(uid))) || 'null');
      if (end?.lat) { setLocalVer({ lat: end.lat, lng: end.lng, rotulo: end.endereco }); return; }
    } catch (e) { /* ok */ }
    usarLocalAtual(false);
  }
  async function usarLocalAtual(avisarErro = true) {
    setEscolherLocal(false);
    setBuscandoLocal(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        if (avisarErro) avisar('Localização desligada', 'Ative a localização ou escolha o local no mapa.');
        return;
      }
      const loc = await Location.getCurrentPositionAsync({});
      const lat = loc.coords.latitude; const lng = loc.coords.longitude;
      const rua = await enderecoDoPonto(lat, lng);
      await definirLocalVer({ lat, lng, rotulo: rua || 'Minha localização atual' }, avisarErro || !latCliente);
    } catch (e) {
      if (avisarErro) avisar('Não achei sua localização', 'Tente de novo ou escolha o local no mapa.');
    } finally { setBuscandoLocal(false); }
  }
  function confirmarMapaLocal(p) {
    setMapaLocalAberto(false);
    definirLocalVer({ lat: p.lat, lng: p.lng, rotulo: p.rua || '' });
  }
  // Loja entrega neste ponto? (sem coordenadas da loja, não dá para saber: mostra)
  function entregaNoLocal(l) {
    if (!localVer || l.latitude == null || l.longitude == null) return true;
    if (areaBloqueada(l, localVer.lat, localVer.lng)) return false;
    const d = calcularDistanciaKm(l.latitude, l.longitude, localVer.lat, localVer.lng);
    return d <= raioDaLoja(l);
  }

  async function salvarEndereco() {
    if (!userId || !endereco.trim() || !latCliente) return;
    try { await AsyncStorage.setItem(chaveEndereco(userId), JSON.stringify({ endereco: endereco.trim(), lat: latCliente, lng: lngCliente, em: Date.now() })); } catch (e) { /* ok */ }
  }
  function confirmarMapa(p) {
    setLatCliente(p.lat);
    setLngCliente(p.lng);
    if (p.rua && !endereco.trim()) setEndereco(p.rua);
    setUsandoSalvo(false);
    setMapaAberto(false);
  }

  // Abre o mapa já na localização atual da pessoa; ela arrasta até o ponto certo e confirma.
  async function abrirMapa() {
    if (latCliente) {
      setInicialMapa({ lat: latCliente, lng: lngCliente });
      return setMapaAberto(true);
    }
    setInicialMapa(null);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const loc = await Location.getCurrentPositionAsync({});
        setInicialMapa({ lat: loc.coords.latitude, lng: loc.coords.longitude });
      }
    } catch (e) { /* sem GPS: abre no padrão */ }
    setMapaAberto(true);
  }

  async function aplicarCupom() {
    const codigo = codigoCupom.trim().toUpperCase();
    if (!codigo) return avisar('Digite o cupom', 'Escreva o código do cupom antes de tocar em Aplicar.');
    const { data: cupom } = await supabase
      .from('cupons')
      .select('*')
      .eq('codigo', codigo)
      .maybeSingle();

    if (!cupom) return avisar('Cupom não existe', `Não encontramos o cupom "${codigo}". Confira se digitou certo.`);
    if (!cupom.ativo) return avisar('Cupom encerrado', 'Esta promoção já terminou.');
    if (cupom.valido_ate && new Date(cupom.valido_ate) <= new Date()) return avisar('Cupom vencido', 'A validade deste cupom já acabou.');
    if (cupom.loja_id && cupom.loja_id !== lojaSelecionada.id) {
      return avisar('Cupom de outra loja', 'Este cupom só vale na loja que o criou.');
    }
    const verbaRestante = Number(cupom.limite_verba) - Number(cupom.verba_utilizada);
    if (verbaRestante < Number(cupom.valor_desconto)) {
      return avisar('Cupom esgotado', 'Esta promoção já atingiu o limite de usos.');
    }
    const subtotal = carrinho.reduce((acc, i) => acc + Number(i.preco) * i.qtd, 0);
    if (subtotal < Number(cupom.pedido_minimo)) {
      const falta = Number(cupom.pedido_minimo) - subtotal;
      return avisar('Cupom não vale para esta compra', `Este cupom é para pedidos a partir de R$ ${Number(cupom.pedido_minimo).toFixed(2)}. Faltam R$ ${falta.toFixed(2)} em produtos.`);
    }
    setCupomAplicado(cupom);
    avisar('Cupom aplicado!', `Desconto de R$ ${Number(cupom.valor_desconto).toFixed(2)} garantido.`);
  }

  async function carregarMeusPedidos(uid) {
    const { data } = await supabase
      .from('pedidos')
      .select('*, lojas(nome, latitude, longitude), pedido_itens(*), mensagens_pedido(autor_tipo, criado_em), reclamacoes(*)')
      .eq('cliente_id', uid)
      .order('criado_em', { ascending: false });
    if (data) setMeusPedidos(data);
    try {
      const salvo = JSON.parse((await AsyncStorage.getItem(`chat_visto_${uid}`)) || '{}');
      setVistoChat(salvo);
    } catch (e) { /* sem problema: só não marca como lidas */ }
  }


  async function finalizarPedido() {
    if (enviandoPedido) return;
    setEnviandoPedido(true);
    try {
      await enviarPedido();
    } finally {
      setEnviandoPedido(false);
    }
  }

  async function enviarPedido() {
    if (!comAbertaAgora(lojaSelecionada).aberta) return avisar('Loja fechada', 'Esta loja não está recebendo pedidos agora.');
    if (carrinho.length === 0) return avisar('Carrinho vazio', 'Adicione itens antes de pedir.');
    if (metodoPagamento === 'entrega' && perfil && perfil.so_online_restantes > 0) {
      return avisar('Pague pelo app', 'Você não foi encontrado no endereço num pedido anterior. ' + (perfil.so_online_restantes === 1 ? 'Neste pedido' : 'Nos próximos ' + perfil.so_online_restantes + ' pedidos') + ', o pagamento é só pelo app.');
    }
    if (metodoPagamento === 'entrega' && lojaSelecionada.entrega_bloqueada) {
      return avisar('Pagamento na entrega indisponível', 'Esta loja só aceita pagamento pelo app.');
    }
    if (metodoPagamento !== 'entrega' && !lojaSelecionada.mp_conectado) {
      return avisar('Pagamento online indisponível', 'Esta loja ainda só aceita pagamento na entrega.');
    }
    const retirada = (tipoEntrega === 'retirada' || !fazEntrega(lojaSelecionada)) && !!lojaSelecionada.aceita_retirada;
    if (!retirada && !fazEntrega(lojaSelecionada)) return avisar('Entrega indisponível', 'Esta loja não faz entrega no momento.');
    if (!retirada && !endereco.trim()) {
      return avisar('Falta o endereço', 'Digite o endereço de entrega (rua, número e bairro).');
    }
    if (!retirada && !latCliente) {
      return avisar('Falta marcar a localização', 'Toque em "Marcar minha localização no mapa" para o entregador achar você.');
    }
    if (cupomAplicado) {
      const subAtual = carrinho.reduce((acc, i) => acc + Number(i.preco) * i.qtd, 0);
      if (subAtual < Number(cupomAplicado.pedido_minimo)) {
        setCupomAplicado(null);
        return avisar('Cupom removido', `Você tirou itens e o pedido ficou abaixo de R$ ${Number(cupomAplicado.pedido_minimo).toFixed(2)}, mínimo do cupom. Adicione mais itens ou finalize sem cupom.`);
      }
    }

    const subtotal = carrinho.reduce((acc, i) => acc + Number(i.preco) * i.qtd, 0);
    const distKm = retirada ? 0 : calcularDistanciaKm(lojaSelecionada.latitude, lojaSelecionada.longitude, latCliente, lngCliente);
    const freteInfo = retirada ? { valor: 0, dentroDoRaio: true } : calcularFreteLoja(lojaSelecionada, subtotal, distKm, { lat: latCliente, lng: lngCliente });

    if (!freteInfo.dentroDoRaio) {
      return avisar('Fora da área', freteInfo.bloqueada ? 'Esta loja não entrega no seu endereço.' : `Você está a ${distKm} km e esta loja entrega até ${raioDaLoja(lojaSelecionada)} km.`);
    }

    const taxaPercent = metodoPagamento === 'cartao_online' ? configApp.taxa_cartao_online : configApp.taxa_pix_entrega;
    const resumo = calcularResumoPedido({
      subtotalProdutos: subtotal,
      valorEntrega: freteInfo.valor,
      metodoPagamento,
      descontoCupom: cupomAplicado ? cupomAplicado.valor_desconto : 0,
      cupomDaLoja: !!cupomAplicado?.loja_id,
      taxaComissaoPercent: taxaPercent,
      taxaConvenienciaCartao: configApp.taxa_conveniencia_cartao,
    });

    let trocoNum = null;
    if (metodoPagamento === 'entrega') {
      if (!pagEntrega) return avisar('Como vai pagar?', `Escolha se vai pagar ${retirada ? 'na retirada' : 'na entrega'} com dinheiro, Pix, cartão ou vale.`);
      if (['credito', 'debito', 'vale'].includes(pagEntrega) && !bandeiraEntrega) return avisar('Falta a bandeira', pagEntrega === 'vale' ? 'Escolha qual vale-refeição você vai usar.' : 'Escolha a bandeira do seu cartão.');
      if (pagEntrega === 'dinheiro' && !semTroco) {
        trocoNum = parseFloat(String(trocoPara).replace(',', '.'));
        if (!trocoNum) return avisar('Troco', 'Diga com quanto vai pagar, ou marque "Não preciso de troco".');
        if (trocoNum < resumo.totalCliente) return avisar('Troco', `O valor precisa ser maior que o total de R$ ${resumo.totalCliente.toFixed(2)}.`);
        if (trocoNum === resumo.totalCliente) trocoNum = null;
      }
    }

    registrarDispositivo(); // antifraude da indicação (não trava o pedido)
    // Garante que a conta tem perfil (evita o erro pedidos_cliente_id_fkey)
    await supabase.from('perfis').upsert({ id: userId }, { onConflict: 'id', ignoreDuplicates: true });

    // O banco recalcula tudo (preços, adicionais, frete, cupom e total). O app só manda o carrinho.
    const { data: pedidoCriado, error } = await supabase.rpc('criar_pedido', {
      p_loja: lojaSelecionada.id,
      p_metodo: metodoPagamento,
      p_tipo_entrega: retirada ? 'retirada' : 'entrega',
      p_endereco: retirada ? null : endereco.trim(),
      p_lat: retirada ? null : latCliente,
      p_lng: retirada ? null : lngCliente,
      p_cupom: cupomAplicado ? cupomAplicado.codigo : null,
      p_itens: carrinho.map((i) => ({
        produto_id: i.id,
        quantidade: i.qtd,
        observacao: i.observacao || null,
        adicionais: (i.adicionais || []).filter((a) => !a.grupo_id).map((a) => ({ id: a.id, qtd: a.qtd || 1 })),
        opcoes: i.opcoes || [],
      })),
    });

    if (error || !pedidoCriado?.id) {
      const msg = error?.message || '';
      const m = msg.toLowerCase();
      if (m.includes('so_online')) return avisar('Pague pelo app', 'Você não foi encontrado no endereço num pedido anterior. Por enquanto, o pagamento é só pelo app.');
      if (m.includes('não faz entrega')) return avisar('Entrega indisponível', 'Esta loja agora só aceita retirada no local. Abra a loja de novo e escolha retirada.');
      if (m.includes('retirada')) return avisar('Retirada indisponível', 'Esta loja não aceita mais retirada no local. Escolha entrega.');
      if (m.includes('cupom')) { setCupomAplicado(null); return avisar('Problema com o cupom', msg + '. O cupom foi retirado; tente finalizar de novo.'); }
      if (m.includes('fetch') || m.includes('network')) return avisar('Sem conexão', 'Verifique sua internet e tente de novo.');
      if (m.includes('produto') || m.includes('adicional') || m.includes('acabou')) return avisar('Carrinho mudou', msg);
      if (m.includes('fora da área') || m.includes('endereço') || m.includes('gps')) return avisar('Entrega', msg);
      if (m.includes('loja')) return avisar('Loja indisponível', msg);
      if (m.includes('sessão') || m.includes('jwt') || m.includes('permission')) return avisar('Sessão expirada', 'Saia da conta, entre de novo e tente outra vez.');
      return avisar('Não foi possível fazer o pedido', `Tente de novo. Se continuar, mande um print desta mensagem para o suporte.\n\nDetalhe: ${msg || error?.code || 'desconhecido'}`);
    }
    if (metodoPagamento === 'entrega') {
      const { error: erroPag } = await supabase.rpc('definir_pagamento_entrega', {
        p_pedido: pedidoCriado.id, p_forma: pagEntrega,
        p_bandeira: ['credito', 'debito', 'vale'].includes(pagEntrega) ? bandeiraEntrega : null,
        p_troco: pagEntrega === 'dinheiro' ? trocoNum : null,
      });
      if (erroPag) {
        await supabase.functions.invoke('cancelar-pedido', { body: { pedidoId: pedidoCriado.id, motivo: 'Forma de pagamento inválida' } });
        return avisar('Forma de pagamento', `${erroPag.message}. O pedido não foi enviado; confira e tente de novo.`);
      }
    }
    if (!retirada) salvarEndereco();
    if (Math.abs(Number(pedidoCriado.total_cliente) - resumo.totalCliente) >= 0.01) {
      avisar('Valor atualizado', `A loja mudou algum preço. O total certo do seu pedido é R$ ${Number(pedidoCriado.total_cliente).toFixed(2)}.`);
    }
    if (metodoPagamento === 'pix_online') {
      const { data: pgto, error: erroPgto } = await supabase.functions.invoke('criar-pagamento-split', {
        body: { pedidoId: pedidoCriado.id },
      });
      const codigoPix = pgto?.point_of_interaction?.transaction_data?.qr_code;
      if (erroPgto || !codigoPix) {
        await supabase.from('pedidos').update({ status: 'cancelado' }).eq('id', pedidoCriado.id);
        return avisar('Pagamento não iniciado', 'Não foi possível gerar o Pix no Mercado Pago. Tente de novo ou escolha pagar na entrega.');
      }
      copiar(codigoPix);
      avisar('Pix gerado e copiado!', 'Cole no app do seu banco para pagar em até 30 minutos. O código e o QR Code ficam em "Meus Pedidos", mesmo se você fechar o app.');
    }

    if (metodoPagamento === 'cartao_online') {
      // Cartão: abre o formulário do Mercado Pago aqui no app. O carrinho só é limpo quando aprovar.
      const { data: ini, error: erroIni } = await supabase.functions.invoke('criar-pagamento-split', {
        body: { pedidoId: pedidoCriado.id, acao: 'iniciar_cartao' },
      });
      if (erroIni || !ini?.public_key) {
        await supabase.from('pedidos').update({ status: 'cancelado' }).eq('id', pedidoCriado.id);
        return avisar('Cartão indisponível', ini?.erro || 'Não foi possível abrir o pagamento com cartão. Tente Pix ou pagar na entrega.');
      }
      setCartaoPedido({ id: pedidoCriado.id, lojaId: lojaSelecionada.id, chave: ini.public_key, valor: ini.valor, email: ini.email, cartoes: ini.cartoes || [] });
      return;
    }

    // O cupom é gasto no banco só quando o pedido vai pra loja (Pix/cartão: após aprovado).

    if (metodoPagamento === 'entrega') {
      avisar('Pedido enviado!', 'Acompanhe o preparo e a entrega na aba "Meus Pedidos".');
    }
    setCarrinho([]);
    setLojaSelecionada(null);
    setAba('pedidos');
    carregarMeusPedidos(userId);
  }

  // Cliente cancela enquanto a loja não aceitou. Se pagou pelo app, o dinheiro volta (estorno).
  async function cancelarMeuPedido(p) {
    const pago = p.pago_online;
    const ok = await confirmar('Cancelar este pedido?', pago ? 'O valor pago volta para você pelo Mercado Pago.' : 'A loja não vai preparar este pedido.', 'Cancelar pedido');
    if (!ok) return;
    setCancelando(p.id);
    try {
      const { data, error } = await supabase.functions.invoke('cancelar-pedido', { body: { pedidoId: p.id, motivo: 'Cancelado pelo cliente' } });
      let erro = data?.erro;
      if (error && !erro) { try { erro = (await error.context.json())?.erro; } catch (e) { erro = null; } }
      if (error || erro) return avisar('Não deu para cancelar', erro || 'Tente de novo em instantes.');
      avisar('Pedido cancelado', data?.estorno ? 'O valor pago está voltando para você.' : 'Pronto, a loja não vai preparar este pedido.');
    } finally {
      setCancelando(null);
      carregarMeusPedidos(userId);
    }
  }

  // Resultado do formulário de cartão
  const MOTIVOS_CARTAO = {
    cc_rejected_insufficient_amount: 'Saldo ou limite insuficiente.',
    cc_rejected_bad_filled_security_code: 'Código de segurança (CVV) incorreto.',
    cc_rejected_bad_filled_date: 'Data de validade incorreta.',
    cc_rejected_bad_filled_other: 'Confira os dados do cartão.',
    cc_rejected_call_for_authorize: 'O banco pediu autorização. Ligue para o seu banco e tente de novo.',
    cc_rejected_high_risk: 'Pagamento recusado por segurança. Tente outro cartão ou Pix.',
  };
  async function fimCartao({ status, status_detail, cartao_salvo }) {
    const pedidoId = cartaoPedido?.id;
    setCartaoPedido(null);
    if (status === 'approved' || status === 'in_process') {
      avisar(status === 'approved' ? 'Pagamento aprovado!' : 'Pagamento em análise',
        status === 'approved' ? `A loja já recebeu seu pedido. Acompanhe em "Meus Pedidos".${cartao_salvo ? ' Cartão salvo para as próximas compras nesta loja.' : ''}` : 'O Mercado Pago está analisando. A loja recebe o pedido assim que aprovar.');
      setCarrinho([]);
      setLojaSelecionada(null);
      setAba('pedidos');
      carregarMeusPedidos(userId);
      return;
    }
    if (pedidoId) await supabase.from('pedidos').update({ status: 'cancelado' }).eq('id', pedidoId).eq('status', 'aguardando_pagamento');
    avisar('Cartão recusado', `${MOTIVOS_CARTAO[status_detail] || 'O pagamento não foi aprovado.'} Seu carrinho continua aqui: tente outro cartão ou pague com Pix.`);
  }
  async function cancelarCartao() {
    const pedidoId = cartaoPedido?.id;
    setCartaoPedido(null);
    if (pedidoId) await supabase.from('pedidos').update({ status: 'cancelado' }).eq('id', pedidoId).eq('status', 'aguardando_pagamento');
  }

  async function carregarFavoritos() {
    const { data } = await supabase.from('favoritos').select('loja_id');
    if (data) setFavoritos(data.map((f) => f.loja_id));
  }

  async function alternarFavorito(loja) {
    const era = favoritos.includes(loja.id);
    setFavoritos(era ? favoritos.filter((id) => id !== loja.id) : [...favoritos, loja.id]);
    const { error } = era
      ? await supabase.from('favoritos').delete().eq('loja_id', loja.id)
      : await supabase.from('favoritos').insert({ loja_id: loja.id });
    if (error) { setFavoritos(favoritos); avisar('Ops', 'Não deu para salvar o favorito. Tente de novo.'); }
  }

  if (carregando) return <View style={s.centro}><ActivityIndicator size="large" color={cores.primaria} /></View>;

  // Setores da loja aberta, na ordem em que o dono cadastrou (Outros por último)
  // Categorias da tela inicial: só as que têm loja, as com mais lojas primeiro (Outros por último)
  const lojasPerto = lojas.filter(entregaNoLocal);
  const contagemCat = {};
  lojasPerto.forEach((l) => { categoriasDaLoja(l).forEach((c) => { contagemCat[c] = (contagemCat[c] || 0) + 1; }); });
  const categoriasHome = Object.keys(contagemCat).sort((a, b) => (a === 'Outros') - (b === 'Outros') || contagemCat[b] - contagemCat[a] || a.localeCompare(b, 'pt-BR'));
  const temFavoritas = lojasPerto.some((l) => favoritos.includes(l.id));
  const catFiltro = categoriasHome.includes(categoriaAtiva) || (categoriaAtiva === 'Favoritos' && temFavoritas) ? categoriaAtiva : 'Todas';
  const lojasFiltradas = catFiltro === 'Todas' ? lojasPerto
    : catFiltro === 'Favoritos' ? lojasPerto.filter((l) => favoritos.includes(l.id))
    : lojasPerto.filter((l) => categoriasDaLoja(l).includes(catFiltro));

  // Produto com tamanhos e sem setor vai para "Pizzas"; Pizzas aparece primeiro, Outros por último
  const setorDoProduto = (prod) => {
    const st = setorProduto(prod);
    return st === 'Outros' && (gruposPorProduto[prod.id] || []).some((g) => g.eh_tamanho && g.opcoes.length) ? 'Pizzas' : st;
  };
  const setores = [...new Set(produtos.map(setorDoProduto))].sort((a, b) => (a === 'Outros') - (b === 'Outros') || (b === 'Pizzas') - (a === 'Pizzas'));

  // Mensagens novas da loja/motoboy que o cliente ainda não abriu
  function naoLidas(p) {
    const visto = vistoChat[p.id] ? new Date(vistoChat[p.id]) : null;
    return (p.mensagens_pedido || []).filter((m) => m.autor_tipo !== 'cliente' && (!visto || new Date(m.criado_em) > visto)).length;
  }
  const totalNaoLidas = meusPedidos.reduce((acc, p) => acc + naoLidas(p), 0);
  const emAndamento = meusPedidos.filter((p) => ['pendente', 'preparo', 'saiu_entrega'].includes(p.status)).length;
  async function abrirChat(p) {
    setChatPedido(p);
    const novo = { ...vistoChat, [p.id]: new Date().toISOString() };
    setVistoChat(novo);
    try { await AsyncStorage.setItem(`chat_visto_${userId}`, JSON.stringify(novo)); } catch (e) { /* ok */ }
  }

  // Cálculos dinâmicos para exibir no resumo do carrinho
  const subtotalAtual = carrinho.reduce((acc, i) => acc + Number(i.preco) * i.qtd, 0);
  const qtdItensCarrinho = carrinho.reduce((acc, i) => acc + (Number(i.qtd) || 0), 0);
  const barraCarrinho = aba === 'lojas' && !!lojaSelecionada && carrinho.length > 0;
  const retiradaAtual = (tipoEntrega === 'retirada' || !fazEntrega(lojaSelecionada)) && !!lojaSelecionada?.aceita_retirada;
  const distAtual = !retiradaAtual && lojaSelecionada && latCliente ? calcularDistanciaKm(lojaSelecionada.latitude, lojaSelecionada.longitude, latCliente, lngCliente) : 0;
  const freteAtual = retiradaAtual ? { valor: 0, dentroDoRaio: true } : lojaSelecionada ? calcularFreteLoja(lojaSelecionada, subtotalAtual, distAtual, latCliente ? { lat: latCliente, lng: lngCliente } : null) : { valor: 0, dentroDoRaio: true };
  const resumoAtual = calcularResumoPedido({
    subtotalProdutos: subtotalAtual,
    valorEntrega: freteAtual.valor,
    metodoPagamento,
    descontoCupom: cupomAplicado ? cupomAplicado.valor_desconto : 0,
    cupomDaLoja: !!cupomAplicado?.loja_id,
    taxaComissaoPercent: metodoPagamento === 'cartao_online' ? configApp.taxa_cartao_online : configApp.taxa_pix_entrega,
    taxaConvenienciaCartao: configApp.taxa_conveniencia_cartao,
  });

  return (
    <View style={s.container}>
      <View style={s.tabs}>
        <TouchableOpacity style={[s.tab, aba === 'lojas' && s.tabAtiva]} onPress={() => { setAba('lojas'); setLojaSelecionada(null); }}>
          <Text style={[s.tabTxt, aba === 'lojas' && s.tabTxtAtiva]}>Lojas</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.tab, aba === 'pedidos' && s.tabAtiva]} onPress={() => { setAba('pedidos'); setChatPedido(null); }}>
          <Text style={[s.tabTxt, aba === 'pedidos' && s.tabTxtAtiva]}>Meus Pedidos{emAndamento > 0 ? '  (' + emAndamento + ')' : ''}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.tab, aba === 'conta' && s.tabAtiva]} onPress={() => { setAba('conta'); carregarIndicacao(); }}>
          <Text style={[s.tabTxt, aba === 'conta' && s.tabTxtAtiva]}>Minha Conta</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[s.scroll, barraCarrinho && { paddingBottom: 110 + insets.bottom }]}
        scrollEventThrottle={100}
        onScroll={(e) => {
          if (yCheckout.current == null) return;
          const { contentOffset, layoutMeasurement } = e.nativeEvent;
          const naTela = contentOffset.y + layoutMeasurement.height > yCheckout.current + 120;
          if (naTela !== checkoutNaTela) setCheckoutNaTela(naTela);
        }}
      >
        {aba === 'lojas' && !lojaSelecionada && (
          <>
            <TouchableOpacity style={s.localTopo} onPress={() => setEscolherLocal(true)} accessibilityLabel="Escolher onde receber">
              <Text style={s.localRotulo}>Entregar em</Text>
              <Text style={s.localTxt} numberOfLines={1}>
                {buscandoLocal ? 'Procurando sua localização...' : (localVer ? localVer.rotulo : 'Escolha seu local')}
              </Text>
              <Text style={s.localSeta}>▾</Text>
            </TouchableOpacity>
            <Modal visible={escolherLocal} transparent animationType="fade" onRequestClose={() => setEscolherLocal(false)}>
              <TouchableOpacity style={s.localFundo} activeOpacity={1} onPress={() => setEscolherLocal(false)}>
                <View style={s.localCaixa}>
                  <Text style={s.localTitulo}>Onde você quer receber?</Text>
                  <Text style={[s.txt, { marginBottom: 12 }]}>Mostramos só as lojas que entregam nesse local.</Text>
                  <TouchableOpacity style={s.localOpcao} onPress={() => usarLocalAtual(true)}>
                    <Text style={s.localOpcaoTxt}>Usar minha localização atual</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.localOpcao} onPress={() => { setEscolherLocal(false); setMapaLocalAberto(true); }}>
                    <Text style={s.localOpcaoTxt}>Escolher no mapa</Text>
                    <Text style={[s.txt, { marginTop: 2 }]}>Pedindo para outra pessoa ou outro endereço</Text>
                  </TouchableOpacity>
                </View>
              </TouchableOpacity>
            </Modal>
            <EscolherNoMapa visivel={mapaLocalAberto} inicial={localVer} onFechar={() => setMapaLocalAberto(false)} onConfirmar={confirmarMapaLocal} />

            <View style={s.buscaBox}>
              <Ionicons name="search" size={20} color="#888" />
              <TextInput
                style={s.buscaInput}
                placeholder="Buscar loja, produto ou categoria"
                value={busca}
                onChangeText={pesquisar}
                autoCorrect={false}
              />
              {busca !== '' && (
                <TouchableOpacity onPress={() => pesquisar('')}><Text style={{ fontSize: 16, color: '#999' }}>✕</Text></TouchableOpacity>
              )}
            </View>

            {resultado && (
              <>
                {resultado.lojas.filter(entregaNoLocal).length === 0 && resultado.produtos.length === 0 && (
                  <Text style={s.aviso}>Nada encontrado para "{busca.trim()}".</Text>
                )}
                {resultado.lojas.filter(entregaNoLocal).length > 0 && <Text style={s.secao}>Lojas ({resultado.lojas.filter(entregaNoLocal).length})</Text>}
                {resultado.lojas.filter(entregaNoLocal).map((l) => (
                  <TouchableOpacity key={l.id} style={s.card} onPress={() => abrirLojaPorId(l.id)}>
                    <View style={s.rowBetween}>
                      <Text style={s.titulo}>{l.nome}</Text>
                      <Text style={[s.badge, !l.aberta && { backgroundColor: '#EEE', color: '#777' }]}>{l.aberta ? 'ABERTA' : 'FECHADA'}</Text>
                    </View>
                    <Text style={s.txt}>{categoriasDaLoja(l).join(' • ')}</Text>
                  </TouchableOpacity>
                ))}
                {resultado.produtos.length > 0 && <Text style={s.secao}>Produtos ({resultado.produtos.length})</Text>}
                {resultado.produtos.map((p) => (
                  <TouchableOpacity key={p.id} style={s.card} onPress={() => abrirLojaPorId(p.loja_id)}>
                    <View style={s.rowBetween}>
                      {p.imagem_url ? <Image source={{ uri: p.imagem_url }} style={[s.produtoImg, { width: 60, height: 60 }]} /> : null}
                      <View style={{ flex: 1 }}>
                        <Text style={s.titulo}>{p.nome}</Text>
                        <Text style={s.txt}>{p.lojas?.nome}{p.lojas?.aberta ? '' : ' • fechada agora'}</Text>
                      </View>
                      <Text style={s.preco}>R$ {Number(p.preco).toFixed(2)}</Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </>
            )}

            {!resultado && cuponsAtivos.length > 0 && <Text style={s.secao}>Cupons ({cuponsAtivos.length})</Text>}
            {!resultado && <CarrosselCupons cupons={cuponsAtivos} />}
            {!resultado && categoriasHome.length > 0 && (
              <>
                <Text style={s.secao}>Categorias</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }} contentContainerStyle={{ gap: 10, paddingRight: 8 }}>
                  {['Todas', ...(temFavoritas ? ['Favoritos'] : []), ...categoriasHome].map((c) => {
                    const ativa = catFiltro === c;
                    return (
                      <TouchableOpacity key={c} style={s.catItem} onPress={() => setCategoriaAtiva(ativa && c !== 'Todas' ? 'Todas' : c)}>
                        <View style={[s.catIcone, ativa && s.catIconeAtivo]}>
                          <MaterialCommunityIcons name={c === 'Todas' ? 'storefront-outline' : c === 'Favoritos' ? 'heart' : iconeCategoria(c)} size={28} color={ativa ? '#EA1D2C' : '#3F3F3F'} />
                        </View>
                        <Text style={[s.catTxt, ativa && { color: '#EA1D2C' }]} numberOfLines={1}>{c}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </>
            )}
            {!resultado && <Text style={s.secao}>{catFiltro === 'Todas' ? 'Lojas' : `${catFiltro} (${lojasFiltradas.length})`}</Text>}
            {!resultado && lojas.length === 0 && <Text style={[s.aviso, { marginTop: 10 }]}>Nenhuma loja disponível agora.</Text>}
            {!resultado && lojas.length > 0 && lojasPerto.length === 0 && (
              <TouchableOpacity onPress={() => setEscolherLocal(true)}>
                <Text style={[s.aviso, { marginTop: 10 }]}>Ainda não temos lojas que entregam nesse local. Toque para escolher outro endereço.</Text>
              </TouchableOpacity>
            )}
            {!resultado && lojasFiltradas.map((l) => (
              <TouchableOpacity key={l.id} style={[s.card, s.lojaCard, !l.aberta && { opacity: 0.6 }]} onPress={() => abrirLoja(l)}>
                {l.logo_url
                  ? <Image source={{ uri: l.logo_url }} style={s.lojaLogo} />
                  : <View style={s.lojaLogoVazio}><Text style={s.lojaLogoLetra}>{(l.nome || '?').trim().charAt(0).toUpperCase()}</Text></View>}
                <View style={{ flex: 1 }}>
                  <View style={s.rowBetween}>
                    <Text style={[s.titulo, { flex: 1 }]} numberOfLines={1}>{l.nome}</Text>
                    <TouchableOpacity onPress={() => alternarFavorito(l)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={{ marginHorizontal: 8 }} accessibilityLabel={favoritos.includes(l.id) ? 'Tirar dos favoritos' : 'Favoritar loja'}>
                      <Ionicons name={favoritos.includes(l.id) ? 'heart' : 'heart-outline'} size={22} color={favoritos.includes(l.id) ? '#EA1D2C' : '#9E9E9E'} />
                    </TouchableOpacity>
                    <Text style={[s.badge, !l.aberta && { backgroundColor: '#EEE', color: '#777' }]}>
                      {l.aberta ? 'ABERTA' : 'FECHADA'}
                    </Text>
                  </View>
                  <Text style={[s.txt, { marginTop: 2 }]} numberOfLines={1}>{categoriasDaLoja(l).join(' • ')}</Text>
                  <View style={s.chips}>
                    <Text style={s.chip}>{l.nota_qtd > 0 ? `★ ${Number(l.nota_media).toFixed(1).replace('.', ',')} (${l.nota_qtd})` : 'Novo'}</Text>
                    <Text style={s.chip}>{tempoEstimado(l, latCliente ? calcularDistanciaKm(l.latitude, l.longitude, latCliente, lngCliente) : null)}</Text>
                    {soRetirada(l)
                      ? <Text style={s.chip}>{`${latCliente ? `${calcularDistanciaKm(l.latitude, l.longitude, latCliente, lngCliente)} km` : 'Retirar na loja'}`}</Text>
                      : <Text style={s.chip}>{l.tipo_frete === 'fixo' ? `Entrega R$ ${Number(l.frete_fixo_valor).toFixed(2)}` : `Entrega a partir de R$ ${Number(l.frete_base_valor).toFixed(2)}`}</Text>}
                    {!soRetirada(l) && l.aceita_retirada ? <Text style={s.chip}>Retirada</Text> : null}
                  </View>
                  {soRetirada(l) && <Text style={[s.badge, { alignSelf: 'flex-start', marginTop: 4, backgroundColor: '#FFF3E0', color: '#E65100' }]}>SÓ RETIRADA</Text>}
                </View>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={s.btnSair} onPress={async () => { await desligarAvisosCliente(); await supabase.auth.signOut(); router.replace('/'); }}>
              <Text style={s.txtSair}>Sair da Conta</Text>
            </TouchableOpacity>
          </>
        )}



        {aba === 'lojas' && lojaSelecionada && (
          <>
            <TouchableOpacity onPress={() => setLojaSelecionada(null)} style={s.voltar}>
              <Text style={s.voltarTxt}>← Voltar para todas as lojas</Text>
            </TouchableOpacity>

            <Text style={s.tituloGrande}>{lojaSelecionada.nome}</Text>
            {soRetirada(lojaSelecionada) && <Text style={[s.badge, { alignSelf: 'flex-start', marginBottom: 6, backgroundColor: '#FFF3E0', color: '#E65100' }]}>SÓ RETIRADA</Text>}
            <Text style={[s.txt, { marginBottom: 10 }]}>
              {lojaSelecionada.nota_qtd > 0 ? `★ ${Number(lojaSelecionada.nota_media).toFixed(1).replace('.', ',')} (${lojaSelecionada.nota_qtd} avaliações)` : 'Loja nova'} • {retiradaAtual ? 'Retirada em ' + tempoEstimado(lojaSelecionada, 0, true) : tempoEstimado(lojaSelecionada, latCliente ? distAtual : null)}
            </Text>
            {!lojaSelecionada.aberta && <Text style={[s.aviso, { marginTop: 0, marginBottom: 12 }]}>Esta loja está fechada agora.</Text>}
            <CarrosselCupons
              naLoja
              cupons={cuponsAtivos.filter((c) => !c.loja_id || c.loja_id === lojaSelecionada.id)}
              aoTocar={(c) => { setCodigoCupom(c.codigo); avisar('Código copiado pro carrinho', `Toque em Aplicar no carrinho para usar o ${c.codigo}.`); }}
            />

            {avaliacoes.some((a) => a.comentario) && (
              <View style={s.card}>
                <Text style={s.titulo}>O que dizem da loja</Text>
                {avaliacoes.filter((a) => a.comentario).slice(0, verTodasAval ? 30 : 3).map((a, i) => (
                  <View key={i} style={{ marginTop: 10 }}>
                    <Text style={{ fontWeight: 'bold', color: '#333' }}>{'★'.repeat(a.nota)} <Text style={{ fontWeight: 'normal', color: '#888' }}>• {a.nome} • {new Date(a.data).toLocaleDateString('pt-BR')}</Text></Text>
                    <Text style={s.txt}>{a.comentario}</Text>
                  </View>
                ))}
                {avaliacoes.filter((a) => a.comentario).length > 3 && (
                  <TouchableOpacity onPress={() => setVerTodasAval(!verTodasAval)} style={{ marginTop: 10 }}>
                    <Text style={{ color: '#EA1D2C', fontWeight: 'bold' }}>{verTodasAval ? 'Ver menos' : `Ver todos os comentários (${avaliacoes.filter((a) => a.comentario).length})`}</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {setores.length > 1 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }} contentContainerStyle={{ gap: 8 }}>
                {['Todos', ...setores].map((st) => (
                  <TouchableOpacity key={st} style={[s.chipSetor, setorAtivo === st && s.chipSetorAtivo]} onPress={() => setSetorAtivo(st)}>
                    <Text style={setorAtivo === st ? s.txtBranco : s.txtEscuro}>{st}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}

            {setores.filter((st) => setorAtivo === 'Todos' || setorAtivo === st).map((st) => (
              <View key={st}>
                {setores.length > 1 && <Text style={s.tituloSetor}>{st}</Text>}
            {produtos.filter((prod) => setorDoProduto(prod) === st).map((prod) => {
              const qtdNoCarrinho = carrinho.filter((i) => i.id === prod.id).reduce((acc, i) => acc + i.qtd, 0);
              const noCarrinho = qtdNoCarrinho > 0 ? { qtd: qtdNoCarrinho } : null;
              return (
                <View key={prod.id} style={s.card}>
                  <View style={s.rowBetween}>
                    {prod.imagem_url ? <Image source={{ uri: prod.imagem_url }} style={s.produtoImg} /> : null}
                    <View style={{ flex: 1 }}>
                      <Text style={s.titulo}>{prod.nome}</Text>
                      <Text style={s.txt} numberOfLines={2}>{prod.descricao}</Text>
                      <Text style={s.preco}>
                        {temOpcoes(gruposPorProduto[prod.id]) ? `a partir de R$ ${precoAPartirDe(prod, gruposPorProduto[prod.id]).toFixed(2)}` : `R$ ${Number(prod.preco).toFixed(2)}`}
                      </Text>
                    </View>
                    <View style={s.rowGap}>
                      {noCarrinho && (
                        <>
                          <TouchableOpacity style={s.btnQtd} onPress={() => removerDoCarrinho(prod.id)}>
                            <Text style={s.txtBranco}>-</Text>
                          </TouchableOpacity>
                          <Text style={{ fontWeight: '800', alignSelf: 'center', minWidth: 16, textAlign: 'center', color: cores.texto }}>{noCarrinho.qtd}</Text>
                        </>
                      )}
                      <TouchableOpacity style={s.btnQtd} onPress={() => adicionarAoCarrinho(prod)}>
                        <Text style={s.txtBranco}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              );
            })}
              </View>
            ))}

            {carrinho.length > 0 && (
              <View style={[s.card, { borderTopWidth: 4, borderTopColor: cores.primaria, padding: espaco.lg }]} onLayout={(e) => { yCheckout.current = e.nativeEvent.layout.y; }}>
                <Text style={s.titulo}>Finalizar Pedido</Text>
                {carrinho.map((i) => (
                  <View key={i.chave} style={[s.rowBetween, { marginTop: 8, alignItems: 'center' }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.txt, { fontWeight: 'bold', marginTop: 0 }]}>{i.qtd}x {i.nome} — R$ {(i.preco * i.qtd).toFixed(2)}</Text>
                      {(i.adicionais || []).length > 0 && <Text style={s.txt}>+ {textoAdicionais(i.adicionais)}</Text>}
                      {i.observacao ? <Text style={s.txt}>{i.observacao}</Text> : null}
                    </View>
                    <View style={s.rowGap}>
                      <TouchableOpacity style={s.btnQtd} onPress={() => mudarQtdLinha(i.chave, -1)}><Text style={s.txtBranco}>-</Text></TouchableOpacity>
                      <TouchableOpacity style={s.btnQtd} onPress={() => mudarQtdLinha(i.chave, 1)}><Text style={s.txtBranco}>+</Text></TouchableOpacity>
                    </View>
                  </View>
                ))}
                <View style={{ height: 12 }} />

                {soRetirada(lojaSelecionada) && (
                  <Text style={[s.txt, { fontWeight: 'bold', marginBottom: 6 }]}>Esta loja só atende retirada no local{latCliente ? ` (fica a ${calcularDistanciaKm(lojaSelecionada.latitude, lojaSelecionada.longitude, latCliente, lngCliente)} km)` : ''}.</Text>
                )}
                {lojaSelecionada.aceita_retirada && fazEntrega(lojaSelecionada) && (
                  <View style={[s.rowGap, { marginBottom: 10 }]}>
                    {[{ id: 'entrega', label: 'Entrega' }, { id: 'retirada', label: 'Retirar no local' }].map((t) => (
                      <TouchableOpacity key={t.id} style={[s.btnPag, tipoEntrega === t.id && s.btnPagAtivo]} onPress={() => setTipoEntrega(t.id)}>
                        <Text style={tipoEntrega === t.id ? s.txtBranco : s.txtEscuro}>{t.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                {retiradaAtual ? (
                  <Text style={s.txt}>Você busca o pedido na loja, sem taxa de entrega. Avisamos quando estiver pronto.</Text>
                ) : (
                  <>
                    <TextInput
                      style={s.input}
                      placeholder="Rua, número, ponto de referência..."
                      value={endereco}
                      onChangeText={setEndereco}
                    />
                    {usandoSalvo && <Text style={[s.txt, { color: '#2E7D32', fontWeight: 'bold' }]}>Usando seu último endereço. Mudou? É só editar ou marcar de novo.</Text>}
                    <TouchableOpacity style={[s.btnGps, { marginTop: 10 }, latCliente && !usandoSalvo && { backgroundColor: '#2E7D32' }]} onPress={abrirMapa}>
                      <Text style={s.txtBranco}>{latCliente && !usandoSalvo ? 'Local marcado, toque para ajustar' : 'Marcar minha localização no mapa'}</Text>
                    </TouchableOpacity>
                    <Text style={[s.txt, { marginTop: 6, textAlign: 'center' }]}>Se você não estiver em casa, arraste o mapa e marque o local de entrega.</Text>
                    <EscolherNoMapa visivel={mapaAberto} inicial={inicialMapa} onFechar={() => setMapaAberto(false)} onConfirmar={confirmarMapa} />
                  </>
                )}

                <View style={[s.rowGap, { marginTop: 12 }]}>
                  <TextInput
                    style={[s.input, { flex: 1, marginBottom: 0 }]}
                    placeholder="Cupom de desconto"
                    autoCapitalize="characters"
                    value={codigoCupom}
                    onChangeText={setCodigoCupom}
                  />
                  <TouchableOpacity style={s.btnCupom} onPress={aplicarCupom}>
                    <Text style={s.txtBranco}>Aplicar</Text>
                  </TouchableOpacity>
                </View>

                <Text style={[s.txt, { fontWeight: 'bold', marginTop: 12 }]}>Forma de Pagamento:</Text>
                {perfil && perfil.so_online_restantes > 0 ? (
                  <Text style={[s.txt, { color: '#C62828' }]}>Pagamento na entrega bloqueado {perfil.so_online_restantes === 1 ? 'neste pedido' : 'por mais ' + perfil.so_online_restantes + ' pedidos'}: você não foi encontrado no endereço antes.</Text>
                ) : null}
                <View style={s.rowGap}>
                  {[
                    { id: 'pix_online', label: 'Pix App' },
                    { id: 'cartao_online', label: 'Cartão App' },
                    { id: 'entrega', label: retiradaAtual ? 'Na Retirada' : 'Na Entrega' },
                  ].filter((m) => (m.id === 'entrega' ? !lojaSelecionada.entrega_bloqueada && !(perfil && perfil.so_online_restantes > 0) : lojaSelecionada.mp_conectado)).map((m) => (
                    <TouchableOpacity
                      key={m.id}
                      style={[s.btnPag, metodoPagamento === m.id && s.btnPagAtivo]}
                      onPress={() => setMetodoPagamento(m.id)}
                    >
                      <Text style={metodoPagamento === m.id ? s.txtBranco : s.txtEscuro}>{m.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {metodoPagamento === 'entrega' && (() => {
                  const formas = formasDaLoja(lojaSelecionada);
                  const vales = lojaSelecionada.vales_aceitos || [];
                  const opcoes = FORMAS_ENTREGA.filter((f) => formas.includes(f.id)).concat(vales.length ? [{ id: 'vale', label: 'Vale-refeição' }] : []);
                  const bandeiras = pagEntrega === 'vale' ? vales : (lojaSelecionada.bandeiras_cartao || []);
                  const chip = (ativo) => [s.btnPag, { marginBottom: 6 }, ativo && s.btnPagAtivo];
                  return (
                    <View style={{ marginTop: 8 }}>
                      <Text style={[s.txt, { fontWeight: 'bold' }]}>Vai pagar {retiradaAtual ? 'na retirada' : 'na entrega'} com:</Text>
                      <View style={[s.rowGap, { flexWrap: 'wrap' }]}>
                        {opcoes.map((f) => (
                          <TouchableOpacity key={f.id} style={chip(pagEntrega === f.id)} onPress={() => { setPagEntrega(f.id); setBandeiraEntrega(null); }}>
                            <Text style={pagEntrega === f.id ? s.txtBranco : s.txtEscuro}>{f.label}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                      {['credito', 'debito', 'vale'].includes(pagEntrega) && (
                        <>
                          <Text style={[s.txt, { marginTop: 6 }]}>{pagEntrega === 'vale' ? 'Qual vale?' : 'Bandeira do cartão:'}</Text>
                          <View style={[s.rowGap, { flexWrap: 'wrap' }]}>
                            {bandeiras.map((b) => (
                              <TouchableOpacity key={b} style={chip(bandeiraEntrega === b)} onPress={() => setBandeiraEntrega(b)}>
                                <Text style={bandeiraEntrega === b ? s.txtBranco : s.txtEscuro}>{b}</Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                          {!bandeiras.length && <Text style={[s.txt, { fontSize: 12 }]}>A loja não informou as bandeiras aceitas.</Text>}
                        </>
                      )}
                      {pagEntrega === 'dinheiro' && (
                        <>
                          <TouchableOpacity style={[s.rowGap, { alignItems: 'center', marginTop: 6 }]} onPress={() => setSemTroco(!semTroco)}>
                            <Ionicons name={semTroco ? 'checkbox' : 'square-outline'} size={22} color="#EA1D2C" /><Text style={s.txt}>Não preciso de troco</Text>
                          </TouchableOpacity>
                          {!semTroco && (
                            <TextInput
                              style={[s.input, { marginTop: 6 }]}
                              placeholder={`Troco para quanto? (total R$ ${resumoAtual.totalCliente.toFixed(2)})`}
                              keyboardType="decimal-pad"
                              value={trocoPara}
                              onChangeText={setTrocoPara}
                            />
                          )}
                          {!semTroco && parseFloat(String(trocoPara).replace(',', '.')) > resumoAtual.totalCliente && (
                            <Text style={s.verde}>Seu troco: R$ {(parseFloat(String(trocoPara).replace(',', '.')) - resumoAtual.totalCliente).toFixed(2)}</Text>
                          )}
                        </>
                      )}
                    </View>
                  );
                })()}

                <View style={s.resumoBox}>
                  <Text style={s.txt}>Produtos: R$ {resumoAtual.subtotalProdutos.toFixed(2)}</Text>
                  <Text style={s.txt}>{retiradaAtual ? 'Retirada no local: grátis' : `Entrega ${latCliente ? `(${distAtual} km)` : ''}: R$ ${resumoAtual.valorEntrega.toFixed(2)}`}</Text>
                  {resumoAtual.taxaConveniencia > 0 && (
                    <Text style={s.txt}>Taxa conveniência (Cartão): R$ {resumoAtual.taxaConveniencia.toFixed(2)}</Text>
                  )}
                  {resumoAtual.descontoCupom > 0 && (
                    <Text style={s.verde}>Desconto Cupom: - R$ {resumoAtual.descontoCupom.toFixed(2)}</Text>
                  )}
                  <Text style={s.totalTxt}>Total: R$ {resumoAtual.totalCliente.toFixed(2)}</Text>
                </View>

                <TouchableOpacity style={[s.btnPrincipal, enviandoPedido && { opacity: 0.6 }]} onPress={finalizarPedido} disabled={enviandoPedido}>
                  {enviandoPedido ? <ActivityIndicator color="#FFF" /> : <Text style={s.txtBranco}>Confirmar Pedido</Text>}
                </TouchableOpacity>
              </View>
            )}
          </>
        )}

        {aba === 'pedidos' && chatPedido && (
          <ChatPedido
            pedidoId={chatPedido.id}
            quem="cliente"
            titulo={`Conversa com ${chatPedido.lojas?.nome || 'a loja'} • Pedido #${chatPedido.id.slice(0, 6).toUpperCase()}`}
            onVoltar={() => { abrirChat(chatPedido).then(() => setChatPedido(null)); }}
          />
        )}

        {aba === 'conta' && (
          <>
            <View style={s.card}>
              <Text style={s.titulo}>{perfil?.nome || 'Minha conta'}</Text>
              <Text style={s.txt}>Seu número fica só com o SambaFood. A loja e o motoboy falam com você pelo chat do app.</Text>
              <TextInput style={[s.input, { marginTop: 10 }]} placeholder="Telefone com DDD (ex.: 21 99999-9999)" keyboardType="phone-pad" value={novoTelefone} onChangeText={setNovoTelefone} />
              <TouchableOpacity style={[s.btnPrincipal, salvandoTel && { opacity: 0.6 }]} onPress={salvarTelefone} disabled={salvandoTel}>
                <Text style={s.txtBranco}>Salvar telefone</Text>
              </TouchableOpacity>
            </View>
            {indicacao?.ativa && (
              <View style={s.card}>
                <Text style={s.titulo}>Indique um vizinho</Text>
                <Text style={s.txt}>Seu vizinho ganha um cupom de R$ {Number(indicacao.valor).toFixed(2)} no primeiro pedido. Quando o primeiro pedido dele for entregue e pago pelo app (Pix ou cartão), a partir de R$ {Number(indicacao.valor_minimo_pago ?? 25).toFixed(2)}, você ganha um cupom de R$ {Number(indicacao.valor).toFixed(2)} também (para pedidos a partir de R$ {Number(indicacao.pedido_minimo).toFixed(2)}{indicacao.validade_dias ? `, válido por ${indicacao.validade_dias} dias` : ''}).</Text>
                <Text style={[s.txt, { marginTop: 6 }]}>Não vale indicar a si mesmo: o pedido precisa ser feito em outro aparelho e com outro cartão.</Text>
                <Text style={[s.tituloGrande, { textAlign: 'center', letterSpacing: 3, marginTop: 10 }]}>{indicacao.codigo}</Text>
                <TouchableOpacity style={s.btnPrincipal} onPress={compartilharIndicacao}>
                  <Text style={s.txtBranco}>Compartilhar meu código</Text>
                </TouchableOpacity>
                {indicacao.indicados > 0 && <Text style={[s.txt, { textAlign: 'center' }]}>{indicacao.indicados} vizinho(s) indicado(s) • {indicacao.recompensados} já renderam cupom{indicacao.em_analise > 0 ? ` • ${indicacao.em_analise} em análise` : ''}</Text>}
                {indicacao.pode_usar_codigo && (
                  <>
                    <Text style={[s.txt, { marginTop: 14 }]}>Alguém te indicou? Digite o código antes do seu primeiro pedido:</Text>
                    <TextInput style={s.input} placeholder="Código do vizinho" autoCapitalize="characters" value={codigoVizinho} onChangeText={setCodigoVizinho} maxLength={12} />
                    <TouchableOpacity style={[s.btnPrincipal, usandoCodigo && { opacity: 0.6 }]} onPress={usarCodigoVizinho} disabled={usandoCodigo}>
                      <Text style={s.txtBranco}>Usar código</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            )}
            <View style={s.card}>
              <Text style={s.titulo}>🆘 Ajuda</Text>
              <Text style={s.txt}>Precisa falar com a loja? Em "Meus Pedidos", toque em "Entrar em contato com a loja".</Text>
              <Text style={s.txt}>Outro assunto? Fale com o administrador do app: {EMAIL_SUPORTE}</Text>
            </View>
            <ContaLegal antesDeSair={desligarAvisosCliente} />
            <TouchableOpacity style={s.btnSair} onPress={async () => { await desligarAvisosCliente(); await supabase.auth.signOut(); router.replace('/'); }}>
              <Text style={s.txtSair}>Sair da Conta</Text>
            </TouchableOpacity>
          </>
        )}

        {aba === 'pedidos' && !chatPedido && (
          meusPedidos.length === 0 ? <Text style={s.aviso}>Você ainda não fez nenhum pedido.</Text> :
          meusPedidos.map((p) => (
            <View key={p.id} style={s.card}>
              <View style={s.rowBetween}>
                <Text style={s.titulo}>{p.lojas?.nome}</Text>
                <Text style={s.badge}>{(ocorrenciaDe(p)?.status === 'aguardando_cliente' ? 'Entrega em análise' : rotuloStatus(p.status, p.tipo_entrega)).toUpperCase()}</Text>
              </View>
              <Text style={s.txt}>{new Date(p.criado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} • Total R$ {Number(p.total_cliente).toFixed(2)}</Text>

              <LinhaDoTempo p={p} />

              <TouchableOpacity onPress={() => setPedidoExpandido(pedidoExpandido === p.id ? null : p.id)}>
                <Text style={s.link}>{pedidoExpandido === p.id ? '▲ Esconder detalhes' : '▼ Ver detalhes do pedido'}</Text>
              </TouchableOpacity>
              {pedidoExpandido === p.id && (
                <View style={s.resumoBox}>
                  <Text style={[s.txt, { fontWeight: 'bold', marginTop: 0 }]}>Pedido #{p.id.slice(0, 6).toUpperCase()}</Text>
                  {(p.pedido_itens || []).map((i) => (
                    <View key={i.id}>
                      <Text style={s.txt}>{i.quantidade}x {i.nome_produto} — R$ {(Number(i.preco_unitario) * i.quantidade).toFixed(2)}</Text>
                      {(i.adicionais || []).length > 0 && <Text style={[s.txt, { marginTop: 0 }]}>   + {textoAdicionais(i.adicionais)}</Text>}
                      {i.observacao ? <Text style={[s.txt, { marginTop: 0 }]}>   {i.observacao}</Text> : null}
                    </View>
                  ))}
                  <Text style={[s.txt, { marginTop: 8 }]}>Produtos: R$ {Number(p.subtotal_produtos).toFixed(2)}</Text>
                  <Text style={s.txt}>{p.tipo_entrega === 'retirada' ? 'Retirada no local' : `Entrega: R$ ${Number(p.valor_entrega).toFixed(2)}`}</Text>
                  {Number(p.taxa_conveniencia) > 0 && <Text style={s.txt}>Taxa do cartão: R$ {Number(p.taxa_conveniencia).toFixed(2)}</Text>}
                  {Number(p.desconto_cupom) > 0 && <Text style={s.verde}>Cupom {p.cupom_codigo}: - R$ {Number(p.desconto_cupom).toFixed(2)}</Text>}
                  <Text style={s.totalTxt}>Total: R$ {Number(p.total_cliente).toFixed(2)}</Text>
                  <Text style={s.txt}>Pagamento: {p.metodo_pagamento === 'pix_online' ? 'Pix pelo app' : p.metodo_pagamento === 'cartao_online' ? 'Cartão pelo app' : `${p.tipo_entrega === 'retirada' ? 'Na retirada' : 'Na entrega'}${p.pag_entrega_forma ? ` (${textoPagEntrega(p)})` : ''}`}</Text>
                  {p.tipo_entrega !== 'retirada' && <Text style={s.txt}>Endereço: {p.endereco_entrega}</Text>}
                </View>
              )}

              {p.tipo_entrega !== 'retirada' && p.codigo_entrega && !['entregue', 'cancelado', 'aguardando_pagamento'].includes(p.status) && (
                <View style={{ marginTop: 8, padding: 12, borderRadius: 12, backgroundColor: '#FFF3E0', alignItems: 'center' }}>
                  <Text style={s.txt}>Código de entrega</Text>
                  <Text style={{ fontSize: 28, fontWeight: '800', letterSpacing: 8, color: '#333' }}>{p.codigo_entrega}</Text>
                  <Text style={[s.txt, { textAlign: 'center' }]}>Passe só para o motoboy, na hora de receber.</Text>
                </View>
              )}

              {p.status === 'saiu_entrega' && p.chegou_em && p.tipo_entrega !== 'retirada' && (() => {
                const limite = new Date(p.chegou_em).getTime() + ESPERA_MOTOBOY_MS;
                const falta = Math.max(0, Math.ceil((limite - agoraRelogio) / 1000));
                return (
                  <View style={{ marginTop: 8, padding: 14, borderRadius: 12, backgroundColor: '#E3F2FD', borderWidth: 2, borderColor: '#1E88E5', alignItems: 'center' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <MaterialCommunityIcons name="moped" size={24} color="#0D47A1" />
                      <Text style={{ fontWeight: 'bold', fontSize: 17, color: '#0D47A1', marginLeft: 6 }}>O motoboy chegou! Ele espera até {horaBrasilia(limite)}</Text>
                    </View>
                    <Text style={{ fontSize: 36, fontWeight: '800', color: falta > 0 ? '#0D47A1' : '#C62828', marginVertical: 4 }}>{Math.floor(falta / 60)}:{String(falta % 60).padStart(2, '0')}</Text>
                    {p.codigo_entrega ? <Text style={{ fontSize: 16, color: '#333' }}>Seu código é <Text style={{ fontWeight: '800', letterSpacing: 4 }}>{p.codigo_entrega}</Text></Text> : null}
                    <Text style={[s.txt, { marginTop: 6, textAlign: 'center' }]}>{falta > 0 ? 'Vá receber seu pedido.' : 'O tempo de espera acabou.'} Se ninguém atender em 6 minutos, o pedido é cancelado sem reembolso. Se houve algum problema, peça análise em Ajuda.</Text>
                  </View>
                );
              })()}

              {p.status === 'saiu_entrega' && (
                <TouchableOpacity style={[s.btnPrincipal, { backgroundColor: '#2E7D32' }]} onPress={() => confirmarRecebimento(p)}>
                  <Text style={s.txtBranco}>{p.tipo_entrega === 'retirada' ? 'Já retirei meu pedido' : 'Recebi meu pedido'}</Text>
                </TouchableOpacity>
              )}

              {p.status === 'entregue' && (p.nota ? (
                <Text style={[s.txt, { marginTop: 8 }]}>Sua nota: {'★'.repeat(p.nota)}{p.comentario_nota ? ` — ${p.comentario_nota}` : ''}</Text>
              ) : (
                <View style={[s.resumoBox, { marginTop: 8 }]}>
                  <Text style={[s.txt, { fontWeight: 'bold', marginTop: 0 }]}>Como foi seu pedido?</Text>
                  <View style={[s.rowGap, { marginVertical: 6 }]}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <TouchableOpacity key={n} onPress={() => setNotas((x) => ({ ...x, [p.id]: { ...x[p.id], nota: n } }))}>
                        <Ionicons name={(notas[p.id]?.nota || 0) >= n ? 'star' : 'star-outline'} size={30} color="#F5A623" />
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TextInput style={s.input} placeholder="Comentário (opcional)" maxLength={300} value={notas[p.id]?.comentario || ''} onChangeText={(t) => setNotas((x) => ({ ...x, [p.id]: { ...x[p.id], comentario: t } }))} />
                  <TouchableOpacity style={s.btnPrincipal} onPress={() => enviarNota(p)}>
                    <Text style={s.txtBranco}>Enviar nota</Text>
                  </TouchableOpacity>
                </View>
              ))}
              {p.status === 'aguardando_pagamento' && p.metodo_pagamento === 'pix_online' && p.pix_copia_cola && (
                <View style={[s.resumoBox, { alignItems: 'center' }]}>
                  <Text style={[s.txt, { fontWeight: 'bold', marginTop: 0 }]}>Pague com Pix para a loja receber o pedido</Text>
                  {p.pix_qr_base64 ? (
                    <Image source={{ uri: `data:image/png;base64,${p.pix_qr_base64}` }} style={{ width: 200, height: 200, marginTop: 8 }} />
                  ) : null}
                  {p.pix_expira_em ? (
                    <Text style={s.txt}>Vale até {new Date(p.pix_expira_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</Text>
                  ) : null}
                  <TouchableOpacity
                    style={[s.btnGps, { backgroundColor: '#009EE3', alignSelf: 'stretch' }]}
                    onPress={() => { copiar(p.pix_copia_cola); avisar('Copiado!', 'Cole no app do seu banco para pagar.'); }}
                  >
                    <Text style={s.txtBranco}>Copiar código Pix (copia e cola)</Text>
                  </TouchableOpacity>
                </View>
              )}

              {['aguardando_pagamento', 'pendente'].includes(p.status) && (
                <TouchableOpacity style={[s.btnSair, { paddingVertical: 10 }]} onPress={() => cancelarMeuPedido(p)} disabled={cancelando === p.id}>
                  <Text style={s.txtSair}>{cancelando === p.id ? 'Cancelando...' : 'Cancelar pedido'}</Text>
                </TouchableOpacity>
              )}

              {p.status === 'cancelado' && (p.motivo_cancelamento || p.estorno_status) ? (
                <Text style={s.txt}>
                  {p.motivo_cancelamento ? `Motivo: ${p.motivo_cancelamento}.` : ''}
                  {p.estorno_status === 'feito' ? ' O valor pago foi devolvido pelo Mercado Pago (Pix volta na hora; cartão pode levar até 2 faturas).' : ''}
                  {p.estorno_status === 'falhou' ? ` A devolução do pagamento não foi concluída. Escreva para ${EMAIL_SUPORTE}.` : ''}
                </Text>
              ) : null}

              {!['aguardando_pagamento', 'cancelado'].includes(p.status) && (
                <TouchableOpacity style={[s.btnPrincipal, { marginTop: 8 }]} onPress={() => abrirChat(p)}>
                  <Text style={s.txtBranco}>Entrar em contato com a loja{naoLidas(p) > 0 ? `  •  ${naoLidas(p)} ${naoLidas(p) > 1 ? 'mensagens novas' : 'mensagem nova'}` : ''}</Text>
                </TouchableOpacity>
              )}

              <AjudaPedido pedido={p} ocorrencia={ocorrenciaDe(p)} userId={userId} onMudou={() => carregarMeusPedidos(userId)} />

              {['entregue', 'cancelado'].includes(p.status) && (
                <TouchableOpacity style={[s.btnPrincipal, { marginTop: 8 }]} onPress={() => pedirDeNovo(p)}>
                  <Text style={s.txtBranco}>Pedir de novo</Text>
                </TouchableOpacity>
              )}

              {p.status === 'saiu_entrega' && p.tipo_entrega !== 'retirada' && p.entregador_lat && p.entregador_lng && (
                <MapaEntregador
                  key={`mapa-${p.id}`}
                  pedidoId={p.id}
                  lat={p.entregador_lat}
                  lng={p.entregador_lng}
                  lojaLat={p.lojas?.latitude}
                  lojaLng={p.lojas?.longitude}
                  clienteLat={p.cliente_lat}
                  clienteLng={p.cliente_lng}
                />
              )}
              {p.status === 'saiu_entrega' && p.entregador_lat && (
                <TouchableOpacity
                  style={[s.btnGps, { marginTop: 8 }]}
                  onPress={() => Linking.openURL('https://www.google.com/maps?q=' + p.entregador_lat + ',' + p.entregador_lng)}
                >
                  <Text style={s.txtBranco}>Abrir no Google Maps</Text>
                </TouchableOpacity>
              )}
            </View>
          ))
        )}
      </ScrollView>

      {barraCarrinho && !checkoutNaTela && (
        <View style={[s.barraCarrinho, { paddingBottom: 12, bottom: 8 + insets.bottom }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.barraCarrinhoQtd}>{qtdItensCarrinho} {qtdItensCarrinho === 1 ? 'item' : 'itens'} no carrinho</Text>
            <Text style={s.barraCarrinhoTotal}>R$ {subtotalAtual.toFixed(2)}</Text>
          </View>
          <TouchableOpacity
            style={s.barraCarrinhoBtn}
            onPress={() => { if (yCheckout.current != null) scrollRef.current?.scrollTo({ y: Math.max(0, yCheckout.current - 8), animated: true }); }}
          >
            <Text style={s.txtBranco}>Ver carrinho / Finalizar</Text>
          </TouchableOpacity>
        </View>
      )}

      <Modal visible={!!cartaoPedido} transparent animationType="slide" onRequestClose={cancelarCartao}>
        {cartaoPedido && (
          <CartaoMercadoPago
            pedidoId={cartaoPedido.id}
            lojaId={cartaoPedido.lojaId}
            cartoes={cartaoPedido.cartoes}
            chavePublica={cartaoPedido.chave}
            valor={cartaoPedido.valor}
            email={cartaoPedido.email}
            onResultado={fimCartao}
            onFechar={cancelarCartao}
          />
        )}
      </Modal>

      <Modal visible={!!modalProd} transparent animationType="slide" onRequestClose={() => setModalProd(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
          {modalProd && (
            <View style={{ backgroundColor: '#FFF', borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, maxHeight: '85%' }}>
              {(() => {
                const grupos = (gruposPorProduto[modalProd.id] || []).filter((g) => g.opcoes.length > 0);
                const calc = calcularOpcoes(grupos, selOpcoes);
                const tam = tamanhoEscolhido(grupos, selOpcoes);
                const precoAdds = (adicionaisPorProduto[modalProd.id] || []).reduce((acc, a) => acc + Number(a.preco) * (selAdicionais[a.id] || 0), 0);
                const total = Number(modalProd.preco) + calc.preco + precoAdds;
                const g = passo < grupos.length ? grupos[passo] : null;
                if (g) {
                  // Uma tela por grupo: 1 Tamanho, 2 Sabores, 3 Massa, 4 Borda...
                  const escolhidas = selOpcoes[g.id] || [];
                  const max = maxDoGrupo(g, tam);
                  const unica = g.eh_tamanho || max === 1;
                  const sabores = g.segue_tamanho || g.tipo_preco !== 'soma';
                  const ok = escolhidas.length >= g.min && escolhidas.length <= max;
                  const proprio = saborDoAnuncio(modalProd, grupos);
                  const travado = proprio && proprio.grupoId === g.id ? proprio : null;
                  const opcoesTela = travado ? [...g.opcoes.filter((o) => o.id === travado.opcaoId), ...(max > 1 ? g.opcoes.filter((o) => o.id !== travado.opcaoId) : [])] : g.opcoes;
                  const regra = travado
                    ? (max > 1 ? `Opcional • mais ${max - 1} sabor${max - 1 > 1 ? 'es' : ''}` : 'Pizza de 1 sabor neste tamanho')
                    : g.min === 0 ? (unica ? 'Opcional' : `Opcional • até ${max}`)
                    : unica ? 'Obrigatório • escolha 1' : g.min === max ? `Obrigatório • escolha ${max}` : g.min === 1 ? `Obrigatório • escolha até ${max}` : `Obrigatório • escolha de ${g.min} a ${max}`;
                  return (
                    <ScrollView>
                      <Text style={s.txt}>Passo {passo + 1} de {grupos.length}</Text>
                      <Text style={s.titulo}>{modalProd.nome}</Text>
                      <View style={[s.rowBetween, { marginTop: 10 }]}>
                        <Text style={[s.txtEscuro, { fontWeight: 'bold', fontSize: 16 }]}>{travado ? (max > 2 ? 'Quer outros sabores?' : 'Quer meio a meio?') : g.nome}</Text>
                        <Text style={s.txt}>{regra}</Text>
                      </View>
                      {travado && (
                        <Text style={s.txt}>{max > 1 ? `${travado.nome} já está na sua pizza. Se quiser, escolha a outra metade.` : `${travado.nome} já está na sua pizza.`}</Text>
                      )}
                      {sabores && max > 1 && (
                        <Text style={s.txt}>
                          {escolhidas.length > 1 ? `${escolhidas.length} sabores: cada um é ${fracao(escolhidas.length)} da pizza` : `Até ${max} sabores neste tamanho`}
                          {g.tipo_preco === 'maior' ? ' • cobra o sabor mais caro' : g.tipo_preco === 'media' ? ' • cobra a média dos sabores' : ''}
                        </Text>
                      )}
                      {opcoesTela.map((o) => {
                        const marcado = escolhidas.includes(o.id);
                        const fixo = travado && travado.opcaoId === o.id;
                        const preco = precoOpcao(o, tam?.id);
                        const cheio = !marcado && !unica && escolhidas.length >= max && !(travado && max === 2);
                        const det = g.eh_tamanho
                          ? [o.pedacos ? `${o.pedacos} pedaços` : null, !grupos.some((x) => x.segue_tamanho) ? null : (Number(o.max_sabores) || 1) > 1 ? `até ${o.max_sabores} sabores` : '1 sabor'].filter(Boolean).join(' • ')
                          : null;
                        return (
                          <TouchableOpacity key={o.id} disabled={cheio || fixo} onPress={() => escolherOpcao(modalProd, g, o)}
                            style={[s.rowBetween, { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#EEE', opacity: cheio ? 0.4 : 1 }]}>
                            <View style={{ flex: 1 }}>
                              <Text style={s.txtEscuro}>{sabores && marcado && escolhidas.length > 1 ? `${fracao(escolhidas.length)} ` : ''}{o.nome}{fixo ? ' (sabor do anúncio)' : ''}</Text>
                              {det ? <Text style={s.txt}>{det}</Text> : null}
                              {preco > 0 && <Text style={s.txt}>{g.eh_tamanho || sabores ? '' : '+ '}R$ {preco.toFixed(2)}</Text>}
                              {sabores && !tam && o.precos_por_tamanho && Object.keys(o.precos_por_tamanho).length > 0 && (
                                <Text style={s.txt}>
                                  {(grupos.find((x) => x.eh_tamanho)?.opcoes || []).filter((t) => o.precos_por_tamanho[t.id] != null).map((t) => `${t.nome} R$ ${precoOpcao(o, t.id).toFixed(2)}`).join(' • ')}
                                </Text>
                              )}
                            </View>
                            <View style={{ width: 22, height: 22, borderRadius: unica ? 11 : 4, borderWidth: 2, borderColor: '#EA1D2C', backgroundColor: marcado ? '#EA1D2C' : '#FFF' }} />
                          </TouchableOpacity>
                        );
                      })}
                      <TouchableOpacity style={[s.btnPrincipal, !ok && { opacity: 0.5 }]} disabled={!ok} onPress={() => setPasso(passo + 1)}>
                        <Text style={s.txtBranco}>{ok ? `Continuar • R$ ${total.toFixed(2)}` : g.min > 1 ? `Escolha ${g.min} para continuar` : 'Escolha para continuar'}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={{ padding: 12, alignItems: 'center' }} onPress={() => (passo > 0 ? setPasso(passo - 1) : setModalProd(null))}>
                        <Text style={s.txtEscuro}>{passo > 0 ? 'Voltar' : 'Cancelar'}</Text>
                      </TouchableOpacity>
                    </ScrollView>
                  );
                }
                return (
              <ScrollView>
                <Text style={s.titulo}>{modalProd.nome}</Text>
                {grupos.length > 0 ? (
                  <View style={{ marginTop: 6 }}>
                    <Text style={[s.txt, { fontWeight: 'bold' }]}>Resumo:</Text>
                    <Text style={s.txtEscuro}>{textoAdicionais(calc.lista)}</Text>
                  </View>
                ) : (
                  <Text style={s.preco}>R$ {Number(modalProd.preco).toFixed(2)}</Text>
                )}
                {(adicionaisPorProduto[modalProd.id] || []).length > 0 && (
                  <Text style={[s.txt, { fontWeight: 'bold', marginTop: 12 }]}>Adicionais:</Text>
                )}
                {(adicionaisPorProduto[modalProd.id] || []).map((a) => {
                  const q = selAdicionais[a.id] || 0;
                  const mudar = (d) => setSelAdicionais((p) => ({ ...p, [a.id]: Math.max(0, Math.min(10, (p[a.id] || 0) + d)) }));
                  return (
                    <View key={a.id} style={[s.rowBetween, { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#EEE', alignItems: 'center' }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.txtEscuro}>{a.nome}</Text>
                        <Text style={s.txt}>+ R$ {Number(a.preco).toFixed(2)} cada</Text>
                      </View>
                      <View style={s.rowGap}>
                        {q > 0 && (
                          <>
                            <TouchableOpacity style={s.btnQtd} onPress={() => mudar(-1)}><Text style={s.txtBranco}>-</Text></TouchableOpacity>
                            <Text style={{ fontWeight: 'bold', alignSelf: 'center', minWidth: 16, textAlign: 'center' }}>{q}</Text>
                          </>
                        )}
                        <TouchableOpacity style={s.btnQtd} onPress={() => mudar(1)}><Text style={s.txtBranco}>+</Text></TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
                <Text style={[s.txt, { fontWeight: 'bold', marginTop: 12 }]}>Observação:</Text>
                <TextInput style={s.input} placeholder="Ex.: sem cebola, ponto da carne..." value={obsItem} onChangeText={setObsItem} maxLength={140} />
                <TouchableOpacity style={s.btnPrincipal} onPress={confirmarItem}>
                  <Text style={s.txtBranco}>Adicionar • R$ {total.toFixed(2)}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={{ padding: 12, alignItems: 'center' }} onPress={() => (grupos.length > 0 ? setPasso(grupos.length - 1) : setModalProd(null))}>
                  <Text style={s.txtEscuro}>{grupos.length > 0 ? 'Voltar' : 'Cancelar'}</Text>
                </TouchableOpacity>
              </ScrollView>
                );
              })()}
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: cores.fundo },
  centro: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: cores.fundo },
  tabs: { flexDirection: 'row', backgroundColor: cores.superficie, paddingHorizontal: espaco.sm, paddingTop: espaco.xs, borderBottomWidth: 1, borderBottomColor: cores.borda, ...sombras.suave, zIndex: 2 },
  tab: { flex: 1, paddingVertical: espaco.md + 2, alignItems: 'center', borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabAtiva: { borderBottomColor: cores.primaria },
  tabTxt: { fontWeight: fonte.peso.semi, color: cores.textoSuave, fontSize: fonte.tamanho.md },
  tabTxtAtiva: { color: cores.primaria, fontWeight: fonte.peso.extra },
  scroll: { padding: espaco.lg, paddingBottom: 40, width: '100%', maxWidth: 760, alignSelf: 'center' },
  barraCarrinho: { position: 'absolute', left: espaco.md, right: espaco.md, bottom: espaco.sm, flexDirection: 'row', alignItems: 'center', gap: espaco.md, backgroundColor: cores.superficie, paddingHorizontal: espaco.lg, paddingTop: espaco.md, borderRadius: raio.xl, borderWidth: 1, borderColor: cores.borda, maxWidth: 736, alignSelf: 'center', ...sombras.forte },
  barraCarrinhoQtd: { color: cores.textoSuave, fontSize: fonte.tamanho.sm, fontWeight: fonte.peso.semi },
  barraCarrinhoTotal: { color: cores.texto, fontSize: fonte.tamanho.xl, fontWeight: fonte.peso.extra, marginTop: 1 },
  barraCarrinhoBtn: { backgroundColor: cores.primaria, paddingVertical: espaco.md + 2, paddingHorizontal: espaco.xl, borderRadius: raio.pill, alignItems: 'center', ...sombras.suave },
  aviso: { textAlign: 'center', marginTop: 40, color: cores.textoSuave, fontSize: fonte.tamanho.base, lineHeight: 22 },
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg - 2, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave },
  tituloGrande: { fontSize: fonte.tamanho.xxl, fontWeight: fonte.peso.extra, color: cores.texto, marginBottom: espaco.sm, letterSpacing: -0.3 },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.negrito, color: cores.texto },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowGap: { flexDirection: 'row', gap: espaco.sm, alignItems: 'center' },
  badge: { backgroundColor: cores.sucessoClaro, color: cores.sucesso, paddingHorizontal: espaco.sm + 2, paddingVertical: 4, borderRadius: raio.pill, overflow: 'hidden', fontWeight: fonte.peso.extra, fontSize: fonte.tamanho.xs, letterSpacing: 0.4 },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, marginTop: espaco.xs, lineHeight: 20 },
  verde: { color: cores.sucesso, fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.md, marginTop: espaco.xs },
  preco: { color: cores.texto, fontWeight: fonte.peso.extra, fontSize: fonte.tamanho.base + 1, marginTop: espaco.sm },
  btnQtd: { backgroundColor: cores.primaria, width: 34, height: 34, borderRadius: 17, justifyContent: 'center', alignItems: 'center', ...sombras.suave },
  input: { backgroundColor: cores.superficieAlt, borderRadius: raio.md, paddingVertical: espaco.md + 1, paddingHorizontal: espaco.lg - 2, marginTop: espaco.sm + 2, fontSize: fonte.tamanho.base, color: cores.texto, borderWidth: 1, borderColor: cores.borda },
  btnGps: { backgroundColor: cores.info, paddingVertical: espaco.md + 2, paddingHorizontal: espaco.lg, borderRadius: raio.md, alignItems: 'center', marginTop: espaco.sm },
  btnMapa: { paddingVertical: espaco.md + 1, paddingHorizontal: espaco.lg, borderRadius: raio.md, alignItems: 'center', marginTop: espaco.sm, borderWidth: 1.5, borderColor: cores.info, backgroundColor: cores.superficie },
  btnCupom: { backgroundColor: cores.escuro, paddingHorizontal: espaco.lg + 2, paddingVertical: espaco.md + 1, borderRadius: raio.md, marginTop: espaco.sm + 2 },
  btnPag: { flex: 1, paddingVertical: espaco.md, paddingHorizontal: espaco.sm, borderRadius: raio.md, borderWidth: 1.5, borderColor: cores.borda, backgroundColor: cores.superficie, alignItems: 'center', marginTop: espaco.sm - 2 },
  chipSetor: { paddingVertical: espaco.sm, paddingHorizontal: espaco.lg - 2, borderRadius: raio.pill, borderWidth: 1, borderColor: cores.borda, backgroundColor: cores.superficie },
  chipSetorAtivo: { backgroundColor: cores.primaria, borderColor: cores.primaria },
  tituloSetor: { fontSize: fonte.tamanho.lg, fontWeight: fonte.peso.extra, color: cores.texto, marginTop: espaco.md, marginBottom: espaco.sm + 2 },
  btnPagAtivo: { backgroundColor: cores.primaria, borderColor: cores.primaria },
  resumoBox: { backgroundColor: cores.superficieAlt, padding: espaco.md + 2, borderRadius: raio.md, marginTop: espaco.md },
  totalTxt: { fontSize: fonte.tamanho.xl - 1, fontWeight: fonte.peso.extra, color: cores.texto, marginTop: espaco.sm, paddingTop: espaco.sm, borderTopWidth: 1, borderTopColor: cores.borda },
  btnPrincipal: { backgroundColor: cores.primaria, paddingVertical: espaco.lg, paddingHorizontal: espaco.lg, borderRadius: raio.pill, alignItems: 'center', marginTop: espaco.md, ...sombras.suave },
  txtBranco: { color: cores.branco, fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.md },
  txtEscuro: { color: cores.textoMedio, fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.sm },
  btnSair: { padding: espaco.lg, alignItems: 'center' },
  txtSair: { color: cores.erro, fontWeight: fonte.peso.negrito },
  linha: { marginTop: espaco.lg - 2, marginBottom: espaco.xs, padding: espaco.md, backgroundColor: cores.superficieAlt, borderRadius: raio.md },
  ponto: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, justifyContent: 'center', alignItems: 'center' },
  pontoTxt: { color: cores.branco, fontSize: fonte.tamanho.xs, fontWeight: fonte.peso.negrito },
  traco: { width: 2, flex: 1, minHeight: 14, borderRadius: 1 },
  etapaTitulo: { fontSize: fonte.tamanho.md, fontWeight: fonte.peso.negrito, color: cores.texto },
  etapaHora: { fontSize: fonte.tamanho.sm, color: cores.textoSuave, fontWeight: fonte.peso.semi },
  etapaSub: { fontSize: fonte.tamanho.sm, color: cores.textoSuave, marginTop: 2 },
  secao: { fontSize: fonte.tamanho.xl - 1, fontWeight: fonte.peso.extra, color: cores.texto, marginTop: espaco.md, marginBottom: espaco.md, letterSpacing: -0.2 },
  catItem: { width: 74, alignItems: 'center' },
  catIcone: { width: 62, height: 62, borderRadius: raio.xl, backgroundColor: cores.superficie, borderWidth: 1.5, borderColor: cores.borda, justifyContent: 'center', alignItems: 'center', ...sombras.suave },
  catIconeAtivo: { borderColor: cores.primaria, backgroundColor: cores.primariaClara },
  catTxt: { fontSize: fonte.tamanho.sm, color: cores.textoMedio, fontWeight: fonte.peso.semi, marginTop: espaco.xs + 2, textAlign: 'center' },
  localTopo: { flexDirection: 'row', alignItems: 'center', gap: espaco.sm - 2, marginBottom: espaco.md, paddingVertical: espaco.sm + 2, paddingHorizontal: espaco.md + 2, backgroundColor: cores.superficie, borderRadius: raio.pill, borderWidth: 1, borderColor: cores.borda, alignSelf: 'flex-start', maxWidth: '100%', ...sombras.suave },
  localRotulo: { fontSize: fonte.tamanho.sm, color: cores.textoSuave, fontWeight: fonte.peso.semi },
  localTxt: { flexShrink: 1, fontSize: fonte.tamanho.md, color: cores.texto, fontWeight: fonte.peso.extra },
  localSeta: { fontSize: fonte.tamanho.md, color: cores.primaria, fontWeight: fonte.peso.extra },
  localFundo: { flex: 1, backgroundColor: cores.overlay, justifyContent: 'flex-end' },
  localCaixa: { backgroundColor: cores.superficie, borderTopLeftRadius: raio.xl + 4, borderTopRightRadius: raio.xl + 4, padding: espaco.xxl, paddingBottom: 34, width: '100%', maxWidth: 760, alignSelf: 'center', ...sombras.forte },
  localTitulo: { fontSize: fonte.tamanho.xl, fontWeight: fonte.peso.extra, color: cores.texto, marginBottom: espaco.xs },
  localOpcao: { paddingVertical: espaco.lg - 2, paddingHorizontal: espaco.lg - 2, borderRadius: raio.md, borderWidth: 1, borderColor: cores.borda, backgroundColor: cores.superficieAlt, marginBottom: espaco.sm + 2 },
  localOpcaoTxt: { fontSize: fonte.tamanho.base, fontWeight: fonte.peso.negrito, color: cores.texto },
  buscaBox: { flexDirection: 'row', alignItems: 'center', gap: espaco.sm, backgroundColor: cores.superficie, borderRadius: raio.lg, paddingHorizontal: espaco.lg - 2, marginBottom: espaco.lg, borderWidth: 1, borderColor: cores.borda, ...sombras.suave },
  buscaInput: { flex: 1, paddingVertical: espaco.md + 1, fontSize: fonte.tamanho.base, color: cores.texto },
  // Cartões de loja e produto
  lojaCard: { flexDirection: 'row', alignItems: 'center' },
  lojaLogo: { width: 68, height: 68, borderRadius: raio.lg, marginRight: espaco.md + 2, backgroundColor: cores.superficieAlt, borderWidth: 1, borderColor: cores.borda },
  lojaLogoVazio: { width: 68, height: 68, borderRadius: raio.lg, marginRight: espaco.md + 2, backgroundColor: cores.primariaClara, justifyContent: 'center', alignItems: 'center' },
  lojaLogoLetra: { fontSize: fonte.tamanho.xxl, fontWeight: fonte.peso.extra, color: cores.primaria },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: espaco.xs + 2, marginTop: espaco.sm - 2 },
  chip: { backgroundColor: cores.superficieAlt, color: cores.textoMedio, fontSize: fonte.tamanho.sm, fontWeight: fonte.peso.semi, paddingHorizontal: espaco.sm, paddingVertical: 3, borderRadius: raio.pill, overflow: 'hidden' },
  produtoImg: { width: 84, height: 84, borderRadius: raio.md, marginRight: espaco.md, backgroundColor: cores.superficieAlt },
  voltar: { flexDirection: 'row', alignSelf: 'flex-start', paddingVertical: espaco.sm, paddingHorizontal: espaco.md, borderRadius: raio.pill, backgroundColor: cores.superficie, borderWidth: 1, borderColor: cores.borda, marginBottom: espaco.md },
  voltarTxt: { color: cores.primaria, fontWeight: fonte.peso.negrito },
  link: { color: cores.primaria, fontWeight: fonte.peso.negrito, marginTop: espaco.sm },
});


