import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, Alert, ActivityIndicator, Linking, Switch, Image, Share, Clipboard, Platform,
} from 'react-native';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';
import OcorrenciasLoja from '../components/OcorrenciasLoja';
import { copiar, compartilhar } from '../lib/compartilhar';
import { avisar, confirmar } from '../lib/avisar';
import { registrarAvisosLoja, desligarAvisosLoja } from '../lib/notificacoes';
import { tocarAlertaPedido, liberarSomWeb, somWebPronto, testarSomWeb, acompanharPendentes } from '../lib/somPedido';
import { lerLeituras, marcarLida, contarNaoLidas } from '../lib/leituraChat';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import ChatPedido from '../components/ChatPedido';
import ComoFuncionaCobranca from '../components/ComoFuncionaCobranca';
import PlanoLoja from '../components/PlanoLoja';
import ExtratoLoja from '../components/ExtratoLoja';
import ContaLegal from '../components/ContaLegal';
import GruposOpcoes from '../components/GruposOpcoes';
import AcertoLoja from '../components/AcertoLoja';
import MensalidadeLoja from '../components/MensalidadeLoja';
import DadosFiscais, { AvisoFiscal } from '../components/DadosFiscais';
import ImpressoraLoja from '../components/ImpressoraLoja';
import AreaEntregaMapa from '../components/AreaEntregaMapa';
import { imprimirAoAceitar, imprimirPedido } from '../lib/impressora';
import { ligarSeConfigurado } from '../lib/impressoraFundo';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';

import { EMAIL_SUPORTE } from '../lib/contato';
import { COLUNAS_LOJA, LINK_ENTREGADOR, textoAdicionais, SETORES_SUGERIDOS, CATEGORIAS_LOJA, MAX_CATEGORIAS, iconeCategoria, FORMAS_ENTREGA, BANDEIRAS_CARTAO, VALES_REFEICAO, textoPagEntrega } from '../lib/lojas';
import { linkDaLoja } from '../lib/links';

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const HORARIOS_PADRAO = Object.fromEntries(DIAS.map((_, i) => [String(i), { abre: '18:00', fecha: '23:00', fechado: false }]));

const MOTIVOS_RECUSA = ['Acabou um item do pedido', 'Loja muito cheia agora', 'Endereço fora da área', 'Loja vai fechar'];
const MOTIVOS_EM_ROTA = ['Motoboy não conseguiu entregar', 'Cliente não atendeu', 'Endereço não encontrado', 'Problema com o pedido'];
const MINUTOS_ACEITE = 8; // sem aceite nesse tempo, o pedido cancela sozinho (banco)
const PAUSAS = [[15, '15 min'], [30, '30 min'], [60, '1 hora']];
const dataBR = (iso) => {
  const d = new Date(new Date(iso).getTime() - 3 * 3600 * 1000);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
};
const fmt = (v) => Number(v || 0).toFixed(2).replace('.', ',');

// Situação do pedido com cor (só visual)
function statusPedido(p) {
  const retirada = p.tipo_entrega === 'retirada';
  switch (p.status) {
    case 'pendente': return { txt: 'NOVO', cor: cores.primaria, fundo: cores.primariaClara };
    case 'preparo': return { txt: 'EM PREPARO', cor: cores.info, fundo: cores.infoClaro };
    case 'saiu_entrega': return { txt: retirada ? 'PRONTO P/ RETIRAR' : 'SAIU P/ ENTREGA', cor: cores.alerta, fundo: cores.alertaClaro };
    case 'entregue': return { txt: 'ENTREGUE', cor: cores.sucesso, fundo: cores.sucessoClaro };
    case 'cancelado': return { txt: 'CANCELADO', cor: cores.textoSuave, fundo: cores.superficieAlt };
    default: return { txt: String(p.status || '').toUpperCase(), cor: cores.textoMedio, fundo: cores.superficieAlt };
  }
}

export default function LojistaScreen() {
  const router = useRouter();
  const [aba, setAba] = useState('pedidos');
  const [carregando, setCarregando] = useState(true);
  const [userId, setUserId] = useState(null);
  const [loja, setLoja] = useState(null);
  const lojaRef = useRef(null);
  useEffect(() => { lojaRef.current = loja; }, [loja]);
  useEffect(() => { if (loja?.id) ligarSeConfigurado(loja); }, [loja?.id]);

  const [nomeLoja, setNomeLoja] = useState('');
  const [chatPedido, setChatPedido] = useState(null); // pedido com a conversa aberta
  const [configApp, setConfigApp] = useState(null); // taxas do SambaFood (para explicar a cobrança)
  const [aceitouCobranca, setAceitouCobranca] = useState(false);
  const [planoCadastro, setPlanoCadastro] = useState('bairro');
  const [categoriasLoja, setCategoriasLoja] = useState([]);
  const [latLoja, setLatLoja] = useState(null);
  const [lngLoja, setLngLoja] = useState(null);
  const [aberta, setAberta] = useState(true);
  const [fiscal, setFiscal] = useState(null); // dados fiscais (v36): loja_fiscal_situacao
  const [horarioAuto, setHorarioAuto] = useState(false);
  const [aceitaRetirada, setAceitaRetirada] = useState(false);
  const [formasEntrega, setFormasEntrega] = useState(['dinheiro', 'pix', 'credito', 'debito']);
  const [bandeirasCartao, setBandeirasCartao] = useState(['Visa', 'Mastercard', 'Elo']);
  const [valesAceitos, setValesAceitos] = useState([]);
  const [aceitaEntrega, setAceitaEntrega] = useState(true);
  const [tempoPreparo, setTempoPreparo] = useState('30');
  const [logoLoja, setLogoLoja] = useState(null);
  const [horarios, setHorarios] = useState(HORARIOS_PADRAO);

  const [tipoFrete, setTipoFrete] = useState('fixo');
  const [freteFixoValor, setFreteFixoValor] = useState('5.00');
  const [freteGratisAcima, setFreteGratisAcima] = useState('');
  const [freteBaseValor, setFreteBaseValor] = useState('4.00');
  const [freteBaseKm, setFreteBaseKm] = useState('2.0');
  const [freteAdicionalKm, setFreteAdicionalKm] = useState('1.50');
  const [raioMaximoKm, setRaioMaximoKm] = useState('10.0');
  const [faixas, setFaixas] = useState([{ ate_km: '2', taxa: '4', tempo_min: '15' }, { ate_km: '4', taxa: '6', tempo_min: '20' }, { ate_km: '6', taxa: '8', tempo_min: '30' }]);
  const [areasBloqueadas, setAreasBloqueadas] = useState([]);
  const [mapaAreaAberto, setMapaAreaAberto] = useState(false);

  const [produtos, setProdutos] = useState([]);
  const [editandoId, setEditandoId] = useState(null);
  const [prodNome, setProdNome] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodPreco, setProdPreco] = useState('');
  const [prodCategoria, setProdCategoria] = useState('Lanches');
  const [prodImagem, setProdImagem] = useState(null); // URI local (nova foto) ou URL pública (já salva)
  const [salvandoProduto, setSalvandoProduto] = useState(false);
  const [adicionais, setAdicionais] = useState({}); // produto_id -> [adicionais]
  const [prodAdicionaisAberto, setProdAdicionaisAberto] = useState(null);
  const [prodOpcoesAberto, setProdOpcoesAberto] = useState(null); // editor de grupos de opções (pizza)
  const [addNome, setAddNome] = useState('');
  const [addPreco, setAddPreco] = useState('');
  const [pedidos, setPedidos] = useState([]);
  const [ausentes, setAusentes] = useState([]); // cancelados por cliente ausente há menos de 10 min

  // Cupons da loja
  const [cupons, setCupons] = useState([]);
  const [cupCodigo, setCupCodigo] = useState('');
  const [cupDesconto, setCupDesconto] = useState('');
  const [cupMinimo, setCupMinimo] = useState('');
  const [cupVerba, setCupVerba] = useState('');

  // Contato: conversas com os clientes (pelo pedido)
  const [conversas, setConversas] = useState([]);
  const [conversaAberta, setConversaAberta] = useState(null);
  const [leituras, setLeituras] = useState({}); // pedido_id -> até quando a loja leu a conversa
  const [toast, setToast] = useState(null); // aviso discreto de mensagem nova
  const [acertosLoja, setAcertosLoja] = useState([]);
  const uidRef = useRef(null);
  const chatAbertoRef = useRef(null); // pedido com a conversa aberta agora (não avisa de novo)
  useEffect(() => { chatAbertoRef.current = (conversaAberta && conversaAberta.id) || (chatPedido && chatPedido.id) || null; }, [conversaAberta, chatPedido]);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  // Conversa aberta e vista: some do contador sem precisar responder
  function conversaLida(pedidoId, ateIso) {
    if (!pedidoId || !ateIso) return;
    setLeituras((l) => (l[pedidoId] && new Date(l[pedidoId]) >= new Date(ateIso) ? l : { ...l, [pedidoId]: ateIso }));
    marcarLida(uidRef.current, pedidoId, ateIso);
  }
  const naoLidas = (c) => (c ? contarNaoLidas(c.msgs, 'loja', leituras[c.id]) : 0);

  useEffect(() => { iniciar(); }, []);

  // ---- Pedidos esperando aceite: contador, som e relógio do prazo ----
  const pendentes = pedidos.filter((p) => p.status === 'pendente');
  const [agora, setAgora] = useState(Date.now());
  const vistos = useRef(null);
  const rolagem = useRef(null);
  const [duplicando, setDuplicando] = useState(null);
  const [somAtivo, setSomAtivo] = useState(Platform.OS !== 'web' || somWebPronto());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 15000);
    // Navegador só toca som depois de um toque na tela
    const liberar = () => { liberarSomWeb(); setTimeout(() => setSomAtivo(somWebPronto()), 400); };
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pointerdown', liberar);
    return () => {
      clearInterval(t);
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('pointerdown', liberar);
    };
  }, []);
  // Web: número de pedidos esperando aceite no título da aba do navegador
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.title = pendentes.length ? `(${pendentes.length}) Pedido novo - SambaFood` : 'Painel da Loja - SambaFood';
  }, [pendentes.length]);
  useEffect(() => {
    const ids = pendentes.map((p) => p.id);
    // Celular: lembretes com som agendados em 2, 4 e 6 min até o pedido ser aceite (tocam com o app em segundo plano)
    if (Platform.OS !== 'web') acompanharPendentes(pendentes);
    if (vistos.current === null) { vistos.current = new Set(ids); return; } // primeira carga: sem som
    const novos = ids.filter((id) => !vistos.current.has(id));
    vistos.current = new Set(ids);
    // No celular o aviso do servidor já toca na chegada; na web, toca aqui
    if (novos.length && Platform.OS === 'web') tocarAlertaPedido(ids.length);
  }, [pedidos]);
  // Ao sair da tela: cancela os lembretes agendados no celular
  useEffect(() => () => { acompanharPendentes([]); }, []);
  useEffect(() => {
    if (!pendentes.length) return undefined;
    const t = setInterval(() => tocarAlertaPedido(pendentes.length), 45000); // lembra a cada 45 s
    return () => clearInterval(t);
  }, [pendentes.length]);
  const minutosRestantes = (p) => {
    const base = new Date(p.recebido_em || p.criado_em).getTime();
    return Math.max(0, Math.ceil((base + MINUTOS_ACEITE * 60000 - agora) / 60000));
  };
  const pausadaAte = loja?.pausada_ate && new Date(loja.pausada_ate).getTime() > agora ? new Date(loja.pausada_ate) : null;
  async function pausar(min) {
    const ate = min ? new Date(Date.now() + min * 60000).toISOString() : null;
    const { error } = await supabase.from('lojas').update({ pausada_ate: ate }).eq('id', loja.id);
    if (error) return avisar('Erro', error.message);
    setLoja({ ...loja, pausada_ate: ate });
    setAgora(Date.now());
  }
  async function alternarAceiteAuto(v) {
    const { error } = await supabase.from('lojas').update({ aceite_automatico: v }).eq('id', loja.id);
    if (error) return avisar('Erro', error.message);
    setLoja({ ...loja, aceite_automatico: v });
    if (v) avisar('Aceite automático ligado', 'Pedidos novos já entram em preparo. O som e o aviso de pedido novo continuam.');
  }
  async function trocarMotoboy(p) {
    const ok = await confirmar('Trocar o motoboy?', 'O link do motoboy atual para de funcionar e você manda o pedido para outro pelo WhatsApp.', 'Trocar');
    if (!ok) return;
    const { data: token, error } = await supabase.rpc('trocar_entregador', { p_pedido: p.id });
    if (error || !token) return avisar('Não deu para trocar', error?.message || 'Tente de novo.');
    carregarPedidos(loja.id);
    if (p.status === 'saiu_entrega') enviarParaMotoboy({ ...p, token_entregador: token });
    else avisar('Motoboy trocado', 'Quando o pedido sair, toque em "Motoboy" para mandar ao novo motoboy.');
  }

  async function iniciar() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return router.replace('/');
    setUserId(user.id);
    uidRef.current = user.id;
    const { data: cfg } = await supabase.from('config_app').select('*').eq('id', 1).single();
    if (cfg) setConfigApp(cfg);
    await carregarLoja(user.id);
    setCarregando(false);
  }

  // Chaves "Oferecer entrega" / "Oferecer retirada": salvam na hora
  async function mudarAtendimento(tipo, valor) {
    const entrega = tipo === 'entrega' ? valor : aceitaEntrega;
    const retirada = tipo === 'retirada' ? valor : aceitaRetirada;
    if (!entrega && !retirada) return avisar('Atenção', 'Deixe pelo menos entrega ou retirada ligada.');
    if (tipo === 'entrega') setAceitaEntrega(valor); else setAceitaRetirada(valor);
    if (!loja) return;
    const { error } = await supabase.from('lojas').update({ aceita_entrega: entrega, aceita_retirada: retirada }).eq('id', loja.id);
    if (error) {
      if (tipo === 'entrega') setAceitaEntrega(!valor); else setAceitaRetirada(!valor);
      return avisar('Erro', error.message);
    }
    setLoja((l) => (l ? { ...l, aceita_entrega: entrega, aceita_retirada: retirada } : l));
  }

  async function carregarLoja(uid) {
    const { data: dados, error: erroLoja } = await supabase.from('lojas').select(COLUNAS_LOJA).eq('dono_id', uid).order('criado_em').limit(1).maybeSingle();
    // Erro de leitura não é "sem loja": avisa em vez de mostrar o cadastro (evita loja duplicada)
    if (erroLoja) return avisar('Não foi possível carregar sua loja', erroLoja.message);
    let data = dados;
    if (data) {
      const { data: saldos } = await supabase.rpc('saldos_lojas');
      const meu = (saldos || []).find((x) => x.id === data.id);
      data = { ...data, saldo_carteira: meu ? meu.saldo_carteira : 0 };
      const { data: acs } = await supabase.from('acertos').select('valor, criado_em').eq('loja_id', data.id).order('criado_em', { ascending: false }).limit(6);
      setAcertosLoja(acs || []);
      setLoja(data);
      carregarFiscal(data.id);
      setNomeLoja(data.nome);
      setCategoriasLoja(Array.isArray(data.categorias) && data.categorias.length ? data.categorias : CATEGORIAS_LOJA.filter((c) => c.toLowerCase() === String(data.categoria || '').trim().toLowerCase()));
      setLatLoja(data.latitude);
      setLngLoja(data.longitude);
      setAberta(data.aberta);
      setHorarioAuto(!!data.horario_auto);
      setAceitaRetirada(!!data.aceita_retirada);
      if (Array.isArray(data.formas_entrega)) setFormasEntrega(data.formas_entrega);
      if (Array.isArray(data.bandeiras_cartao)) setBandeirasCartao(data.bandeiras_cartao);
      if (Array.isArray(data.vales_aceitos)) setValesAceitos(data.vales_aceitos);
      setAceitaEntrega(data.aceita_entrega !== false);
      setTempoPreparo(String(data.tempo_preparo_min ?? 30));
      setLogoLoja(data.logo_url || null);
      setHorarios(data.horarios || Object.fromEntries(DIAS.map((_, i) => [String(i), { abre: data.horario_abre || '18:00', fecha: data.horario_fecha || '23:00', fechado: false }])));
      setTipoFrete(data.tipo_frete || 'fixo');
      setFreteFixoValor(String(data.frete_fixo_valor ?? '5.00'));
      setFreteGratisAcima(data.frete_gratis_acima ? String(data.frete_gratis_acima) : '');
      setFreteBaseValor(String(data.frete_base_valor ?? '4.00'));
      setFreteBaseKm(String(data.frete_base_km ?? '2.0'));
      setFreteAdicionalKm(String(data.frete_adicional_km ?? '1.50'));
      setRaioMaximoKm(String(data.raio_maximo_km ?? '10.0'));
      if (Array.isArray(data.faixas_entrega) && data.faixas_entrega.length) setFaixas(data.faixas_entrega.map((f) => ({ ate_km: String(f.ate_km ?? ''), taxa: String(f.taxa ?? ''), tempo_min: String(f.tempo_min ?? '') })));
      setAreasBloqueadas(Array.isArray(data.areas_bloqueadas) ? data.areas_bloqueadas : []);
      carregarProdutos(data.id);
      carregarPedidos(data.id);
      carregarCupons(data.id);
      carregarConversas(data.id);
      escutarPedidos(data.id, uid);
      escutarLeituras(uid);
      registrarAvisosLoja();
    } else {
      setAba('config');
    }
  }

  async function carregarFiscal(id) {
    const { data } = await supabase.rpc('loja_fiscal_situacao', { p_loja: id });
    if (data) setFiscal(data);
  }

  // Um canal só por loja: carregarLoja roda de novo a cada mudança de pedido e antes abria outro canal a cada vez
  const canalPedidosLoja = useRef(null);
  useEffect(() => () => {
    if (canalPedidosLoja.current) { supabase.removeChannel(canalPedidosLoja.current.canal); canalPedidosLoja.current = null; }
    if (canalLeituras.current) { supabase.removeChannel(canalLeituras.current); canalLeituras.current = null; }
  }, []);
  // Reserva: se o tempo real cair (aba do navegador em segundo plano, rede ruim), confere a cada 30 s
  useEffect(() => {
    if (!loja?.id) return undefined;
    const t = setInterval(() => { carregarPedidos(loja.id); carregarConversas(loja.id); }, 30000);
    return () => clearInterval(t);
  }, [loja?.id]);
  function escutarPedidos(lojaId, uid) {
    if (canalPedidosLoja.current) {
      if (canalPedidosLoja.current.lojaId === lojaId) return;
      supabase.removeChannel(canalPedidosLoja.current.canal);
    }
    const canal = supabase.channel(`pedidos-loja-${Date.now()}`);
    canalPedidosLoja.current = { lojaId, canal };
    canal.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pedidos', filter: `loja_id=eq.${lojaId}` },
      () => { carregarPedidos(lojaId); carregarLoja(uid); }
    ).on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'mensagens_pedido' },
      (ev) => {
        const quem = ev.new?.autor_tipo;
        carregarConversas(lojaId);
        // Aviso discreto (não trava a tela); com a conversa aberta, nem avisa
        if (quem && quem !== 'loja' && ev.new.pedido_id !== chatAbertoRef.current) {
          setToast({ pedidoId: ev.new.pedido_id, titulo: quem === 'entregador' ? 'Mensagem do motoboy' : 'Mensagem do cliente', texto: ev.new.texto || '' });
        }
      }
    ).subscribe();
  }

  // Leituras feitas em outro aparelho da mesma conta (precisa do SQL v30; sem ele, não faz nada).
  // Canal separado: se a tabela ainda não existir, não atrapalha o canal dos pedidos.
  const canalLeituras = useRef(null);
  function escutarLeituras(uid) {
    if (canalLeituras.current) return;
    try {
      canalLeituras.current = supabase.channel(`leituras-loja-${Date.now()}`).on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversas_lidas', filter: `usuario_id=eq.${uid}` },
        (ev) => { const r = ev.new; if (r && r.pedido_id && r.lido_em) setLeituras((l) => (l[r.pedido_id] && new Date(l[r.pedido_id]) >= new Date(r.lido_em) ? l : { ...l, [r.pedido_id]: r.lido_em })); }
      ).subscribe();
    } catch (e) { /* sem tempo real das leituras: segue normal */ }
  }

  async function carregarCupons(lojaId) {
    const { data } = await supabase.from('cupons').select('*').eq('loja_id', lojaId).order('criado_em', { ascending: false });
    if (data) setCupons(data);
  }

  async function criarCupom() {
    const codigo = cupCodigo.trim().toUpperCase().replace(/\s+/g, '');
    const desconto = parseFloat(cupDesconto.replace(',', '.'));
    const minimo = parseFloat(cupMinimo.replace(',', '.')) || 0;
    const verba = parseFloat(cupVerba.replace(',', '.'));
    if (!codigo) return avisar('Falta o código', 'Crie um código para o cupom (ex.: PIZZA5).');
    if (!desconto || desconto <= 0) return avisar('Falta o desconto', 'Digite quantos reais de desconto o cupom dá.');
    if (!verba || verba < desconto) return avisar('Falta o limite', 'Digite quanto, no total, você aceita gastar com este cupom (precisa ser maior que o desconto).');
    if (minimo && minimo <= desconto) return avisar('Pedido mínimo baixo', 'O pedido mínimo precisa ser maior que o desconto.');
    const { error } = await supabase.from('cupons').insert({
      codigo, valor_desconto: desconto, pedido_minimo: minimo, limite_verba: verba, loja_id: loja.id,
    });
    if (error) {
      if (error.code === '23505') return avisar('Código já existe', 'Já existe um cupom com esse código. Escolha outro.');
      return avisar('Erro ao criar cupom', 'Tente de novo em alguns instantes.');
    }
    avisar('Cupom criado!', `Os clientes já veem o ${codigo} na sua loja e na tela inicial.`);
    setCupCodigo(''); setCupDesconto(''); setCupMinimo(''); setCupVerba('');
    carregarCupons(loja.id);
  }

  async function encerrarCupom(c) {
    if (!(await confirmar(`Encerrar o cupom ${c.codigo}?`, 'Os clientes não vão mais conseguir usar.', 'Encerrar'))) return;
    const { error } = await supabase.from('cupons').update({ ativo: false }).eq('id', c.id);
    if (error) return avisar('Erro', 'Não foi possível encerrar. Tente de novo.');
    carregarCupons(loja.id);
  }

  // Últimos pedidos com a última mensagem de cada um (conversas primeiro)
  async function carregarConversas(lojaId) {
    const { data } = await supabase
      .from('pedidos')
      .select('id, status, criado_em, perfis(nome), mensagens_pedido(autor_tipo, texto, criado_em)')
      .eq('loja_id', lojaId)
      .neq('status', 'aguardando_pagamento')
      .order('criado_em', { ascending: false })
      .limit(60);
    if (!data) return;
    const lista = data.map((p) => {
      const msgs = (p.mensagens_pedido || []).slice().sort((a, b) => new Date(a.criado_em) - new Date(b.criado_em));
      const ultima = msgs[msgs.length - 1] || null;
      return { ...p, msgs, ultima, quando: ultima ? ultima.criado_em : p.criado_em };
    });
    lista.sort((a, b) => Number(!!b.ultima) - Number(!!a.ultima) || new Date(b.quando) - new Date(a.quando));
    setConversas(lista);
    const ids = lista.filter((c) => c.ultima).map((c) => c.id);
    const lidas = await lerLeituras(uidRef.current, ids);
    setLeituras((l) => {
      const novo = { ...l };
      Object.entries(lidas).forEach(([id, iso]) => { if (!novo[id] || new Date(iso) > new Date(novo[id])) novo[id] = iso; });
      return novo;
    });
  }

  async function carregarProdutos(lojaId) {
    const { data } = await supabase.from('produtos').select('*').eq('loja_id', lojaId).order('criado_em', { ascending: false });
    if (data) setProdutos(data);
    const { data: adds } = await supabase.from('produto_adicionais').select('*').eq('loja_id', lojaId).order('criado_em');
    const mapa = {};
    (adds || []).forEach((a) => { (mapa[a.produto_id] = mapa[a.produto_id] || []).push(a); });
    setAdicionais(mapa);
  }

  async function salvarAdicional(produtoId) {
    const nome = addNome.trim();
    const preco = parseFloat(addPreco.replace(',', '.'));
    if (!nome || isNaN(preco) || preco < 0) return avisar('Falta informação', 'Digite o nome do adicional e o preço (ex.: 5,00).');
    const { error } = await supabase.from('produto_adicionais').insert({ produto_id: produtoId, loja_id: loja.id, nome, preco });
    if (error) return avisar('Erro ao salvar adicional', error.message || 'Tente de novo em alguns instantes.');
    setAddNome(''); setAddPreco('');
    carregarProdutos(loja.id);
  }

  // Recusar/cancelar pedido (com estorno automático se foi pago pelo app)
  const [recusando, setRecusando] = useState(null);
  const [enviandoRecusa, setEnviandoRecusa] = useState(null);
  async function aceitarPedido(p) {
    const { error } = await supabase.from('pedidos').update({ status: 'preparo' }).eq('id', p.id);
    if (error) { avisar('Não foi possível aceitar', error.message); return; }
    carregarPedidos(loja.id);
    const r = await imprimirAoAceitar(p, loja);
    if (typeof r === 'string') avisar('Pedido aceito, mas não imprimiu', r);
  }

  async function imprimirManual(p) {
    try { await imprimirPedido(p, loja); }
    catch (e) { avisar('Não foi possível imprimir', (e && e.message) || 'Tente de novo.'); }
  }

  async function recusarPedido(p, motivo) {
    setEnviandoRecusa(p.id);
    try {
      const { data, error } = await supabase.functions.invoke('cancelar-pedido', { body: { pedidoId: p.id, motivo } });
      let erro = data?.erro;
      if (error && !erro) { try { erro = (await error.context.json())?.erro; } catch (e) { erro = null; } }
      if (error || erro) return avisar('Não deu para cancelar', erro || 'Tente de novo em instantes.');
      avisar('Pedido cancelado', data?.estorno ? 'O cliente foi avisado e o dinheiro volta para ele pelo Mercado Pago.' : 'O cliente foi avisado.');
      setRecusando(null);
    } finally {
      setEnviandoRecusa(null);
      carregarPedidos(loja.id);
    }
  }

  async function excluirAdicional(id) {
    const { error } = await supabase.from('produto_adicionais').delete().eq('id', id);
    if (error) return avisar('Erro ao remover', error.message || 'Tente de novo.');
    carregarProdutos(loja.id);
  }

  // Aceite automático ligado: pedido já chega em preparo, então imprime aqui (uma vez só por pedido, só os recentes).
  async function imprimirAceitosAuto(lista) {
    const lj = lojaRef.current;
    if (!lj || !lj.aceite_automatico) return;
    const limite = Date.now() - 15 * 60 * 1000;
    for (const p of lista) {
      const quando = new Date(p.preparo_em || p.criado_em).getTime();
      if (p.status !== 'preparo' || quando < limite) continue;
      const r = await imprimirAoAceitar(p, lj);
      if (typeof r === 'string') { avisar('Pedido aceito, mas não imprimiu', r); break; }
    }
  }

  async function carregarPedidos(lojaId) {
    const { data } = await supabase.from('pedidos').select('*, pedido_itens(*), perfis(nome)').eq('loja_id', lojaId).neq('status', 'aguardando_pagamento').neq('status', 'cancelado').order('criado_em', { ascending: false });
    if (data) { setPedidos(data); imprimirAceitosAuto(data); }
    const desde = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: aus } = await supabase.from('pedidos').select('id, cancelado_em, perfis(nome)').eq('loja_id', lojaId)
      .eq('status', 'cancelado').like('motivo_cancelamento', 'Cliente não foi encontrado%').gte('cancelado_em', desde);
    setAusentes(aus || []);
  }

  async function desfazerAusente(p) {
    const ok = await confirmar('O cliente apareceu?', 'O pedido volta para "saiu para entrega" e o cliente é avisado.', 'Desfazer');
    if (!ok) return;
    const { data, error } = await supabase.rpc('loja_desfazer_ausente', { p_pedido: p.id });
    if (error) return avisar('Ops', 'Não foi possível desfazer. Tente de novo.');
    if (data === 'prazo') avisar('Prazo encerrado', 'Já passaram 10 minutos do cancelamento.');
    else if (data !== 'ok') avisar('Ops', 'Este pedido não pode mais voltar.');
    else avisar('Entrega retomada', 'O cliente foi avisado.');
    carregarPedidos(loja.id);
  }

  async function capturarGpsLoja() {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return avisar('Permissão negada', 'Ative o GPS.');
    const loc = await Location.getCurrentPositionAsync({});
    setLatLoja(loc.coords.latitude);
    setLngLoja(loc.coords.longitude);
    avisar('Sucesso', 'Localização GPS da loja capturada!');
  }

  async function salvarLoja() {
    if (!nomeLoja || !latLoja) return avisar('Atenção', 'Preencha o nome e capture o GPS da loja.');
    if (!categoriasLoja.length) return avisar('Atenção', 'Escolha pelo menos uma categoria para a sua loja.');
    if (!formasEntrega.length && !valesAceitos.length) return avisar('Atenção', 'Marque pelo menos uma forma de pagamento na entrega.');
    if (formasEntrega.some((f) => f === 'credito' || f === 'debito') && !bandeirasCartao.length) return avisar('Atenção', 'Marque as bandeiras de cartão que sua maquininha aceita.');
    if (!loja && !aceitouCobranca) return avisar('Atenção', 'Leia "Como funciona a cobrança" e marque que concorda antes de cadastrar a loja.');
    const hora = /^([01]?\d|2[0-3]):[0-5]\d$/;
    const ruim = DIAS.find((_, i) => { const h = horarios[String(i)]; return !h.fechado && (!hora.test(h.abre.trim()) || !hora.test(h.fecha.trim())); });
    if (horarioAuto && ruim) {
      return avisar('Horário inválido', `Confira o horário de ${ruim}. Use o formato 18:00.`);
    }
    const num = (v) => parseFloat(String(v || '').replace(',', '.'));
    const faixasLimpa = faixas
      .map((f) => ({ ate_km: num(f.ate_km), taxa: num(f.taxa) || 0, tempo_min: parseInt(f.tempo_min, 10) || null }))
      .filter((f) => f.ate_km > 0)
      .sort((a, b) => a.ate_km - b.ate_km);
    if (tipoFrete === 'faixas' && !faixasLimpa.length) return avisar('Atenção', 'Coloque pelo menos uma faixa de entrega (até quantos km e a taxa).');
    const dados = {
      faixas_entrega: faixasLimpa, areas_bloqueadas: areasBloqueadas,
      dono_id: userId, nome: nomeLoja.trim(), categoria: categoriasLoja[0], categorias: categoriasLoja,
      latitude: latLoja, longitude: lngLoja, aberta,
      horario_auto: horarioAuto, horarios, aceita_retirada: aceitaRetirada, aceita_entrega: aceitaEntrega,
      formas_entrega: formasEntrega, bandeiras_cartao: bandeirasCartao, vales_aceitos: valesAceitos,
      tipo_frete: tipoFrete,
      frete_fixo_valor: parseFloat(freteFixoValor.replace(',', '.')) || 0,
      frete_gratis_acima: freteGratisAcima ? parseFloat(freteGratisAcima.replace(',', '.')) : null,
      frete_base_valor: parseFloat(freteBaseValor.replace(',', '.')) || 0,
      frete_base_km: parseFloat(freteBaseKm.replace(',', '.')) || 2,
      frete_adicional_km: parseFloat(freteAdicionalKm.replace(',', '.')) || 0,
      raio_maximo_km: parseFloat(raioMaximoKm.replace(',', '.')) || 10,
      tempo_preparo_min: Math.min(180, Math.max(5, parseInt(tempoPreparo, 10) || 30)),
    };
    if (loja && logoLoja !== (loja.logo_url || null)) {
      try { dados.logo_url = await enviarImagem(logoLoja); }
      catch (e) { return avisar('Erro no logo', 'Não foi possível enviar o logo. Tente outra imagem.'); }
    }
    if (!loja) { dados.aceite_cobranca_em = new Date().toISOString(); dados.plano_id = planoCadastro; }
    const res = loja
      ? await supabase.from('lojas').update(dados).eq('id', loja.id)
      : await supabase.from('lojas').insert(dados);

    if (res.error) avisar('Erro', res.error.message);
    else {
      avisar('Salvo!', 'Dados da loja atualizados.');
      carregarLoja(userId);
      if (!loja) setAba('cardapio');
    }
  }

  async function escolherImagem(definir = setProdImagem) {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') return avisar('Permissão negada', 'Libere o acesso às fotos para adicionar a imagem do produto.');
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.6,
    });
    if (res.canceled || !res.assets?.length) return;
    const foto = res.assets[0];
    try {
      // Deixa a foto leve: no máximo 800 px de largura, JPEG 70% (~50 a 100 KB)
      const acoes = (foto.width || 0) > 800 ? [{ resize: { width: 800 } }] : [];
      const leve = await ImageManipulator.manipulateAsync(foto.uri, acoes, {
        compress: 0.7, format: ImageManipulator.SaveFormat.JPEG,
      });
      definir(leve.uri);
    } catch (e) {
      definir(foto.uri);
    }
  }

  async function enviarImagem(uri) {
    // Já é uma URL salva no Supabase: não precisa enviar de novo
    if (!uri || uri.startsWith('http')) return uri || null;
    const resposta = await fetch(uri);
    const arquivo = await resposta.arrayBuffer();
    const caminho = `${loja.id}/${Date.now()}.jpg`;
    const { error } = await supabase.storage.from('produtos').upload(caminho, arquivo, { contentType: 'image/jpeg', upsert: false });
    if (error) throw error;
    const { data } = supabase.storage.from('produtos').getPublicUrl(caminho);
    return data.publicUrl;
  }

  function limparFormProduto() {
    setEditandoId(null);
    setProdNome(''); setProdDesc(''); setProdPreco(''); setProdImagem(null);
  }

  // Duplicar: copia o produto com tamanhos, sabores, massas, bordas e adicionais, e abre a cópia para trocar o nome
  async function duplicarProduto(prod) {
    setDuplicando(prod.id);
    const { data: novoId, error } = await supabase.rpc('duplicar_produto', { p_produto: prod.id, p_nome: null });
    setDuplicando(null);
    if (error) return avisar('Não deu para duplicar', error.message);
    await carregarProdutos(loja.id);
    setEditandoId(novoId); setProdNome(`${prod.nome} (cópia)`); setProdDesc(prod.descricao || ''); setProdPreco(String(prod.preco));
    setProdCategoria(prod.categoria || 'Geral'); setProdImagem(prod.imagem_url || null);
    rolagem.current?.scrollTo?.({ y: 0, animated: true });
    avisar('Cópia criada', 'Troque o nome (ex.: Pizza Portuguesa), a foto e a descrição, e toque em Salvar. Em pizza, confira se o sabor novo está na lista de sabores.');
  }

  async function salvarProduto() {
    if (!prodNome || !prodPreco) return avisar('Atenção', 'Informe nome e preço.');
    setSalvandoProduto(true);
    try {
      const imagemUrl = await enviarImagem(prodImagem);
      const payload = {
        loja_id: loja.id, nome: prodNome.trim(), descricao: prodDesc.trim(),
        preco: parseFloat(prodPreco.replace(',', '.')), categoria: prodCategoria.trim() || 'Geral',
        imagem_url: imagemUrl,
      };
      const res = editandoId
        ? await supabase.from('produtos').update(payload).eq('id', editandoId)
        : await supabase.from('produtos').insert(payload);
      if (res.error) throw res.error;
      limparFormProduto();
      carregarProdutos(loja.id);
    } catch (e) {
      avisar('Erro ao salvar produto', e.message || String(e));
    } finally {
      setSalvandoProduto(false);
    }
  }

  function enviarParaMotoboy(p) {
    const destino = p.cliente_lat ? `${p.cliente_lat},${p.cliente_lng}` : encodeURIComponent(p.endereco_entrega || '');
    const rota = `https://www.google.com/maps/dir/?api=1&destination=${destino}`;
    const rastreio = `${LINK_ENTREGADOR}?token=${p.token_entregador}`;
    const itens = (p.pedido_itens || []).map((i) => {
      let l = `• ${i.quantidade}x ${i.nome_produto}`;
      if ((i.adicionais || []).length) l += ` (+ ${textoAdicionais(i.adicionais)})`;
      if (i.observacao) l += ` — ${i.observacao}`;
      return l;
    }).join('\n');
    const pagamento = p.metodo_pagamento === 'entrega'
      ? `*COBRAR DO CLIENTE: R$ ${Number(p.total_cliente).toFixed(2)}*\n${textoPagEntrega(p)}${['credito', 'debito', 'vale'].includes(p.pag_entrega_forma) ? ' (levar a maquininha)' : ''}`
      : '*JÁ PAGO NO APP* — não cobrar nada';
    const msg = [
      `*ENTREGA — ${loja.nome}*`,
      `Pedido *#${p.id.slice(0, 6).toUpperCase()}*`,
      '',
      `Cliente: *${p.perfis?.nome || '—'}*`,
      `Endereço: ${p.endereco_entrega}`,
      `Rota no mapa: ${rota}`,
      '',
      '*Itens (confira antes de sair):*',
      itens || '—',
      '',
      pagamento,
      '',
      'Na entrega, confirme o nome do cliente e o número do pedido.',
      `Rastreio ao vivo e mensagens para o cliente: ${rastreio}`,
      'Não achou o endereço? Abra o link acima e toque em "Mensagem para o cliente".',
    ].filter((l) => l !== null).join('\n');
    Linking.openURL(`https://wa.me/?text=${encodeURIComponent(msg)}`);
  }

  async function conectarMercadoPago() {
    const { data: estado, error } = await supabase.rpc('gerar_estado_mp');
    if (error || !estado) return avisar('Erro', 'Não foi possível iniciar a conexão com o Mercado Pago.');
    // Client ID vem do Supabase (config_app.mp_client_id). Trocar de conta Mercado Pago não precisa de APK novo.
    const clientId = configApp?.mp_client_id || '7641405556616639';
    const redirectUri = encodeURIComponent('https://jpitwlosmrvkgdlveawt.supabase.co/functions/v1/mp-oauth');
    const baseAuth = 'https://auth.mercadopago.com.br/authorization';
    const url = `${baseAuth}?client_id=${clientId}&response_type=code&platform_id=mp&state=${estado}&redirect_uri=${redirectUri}`;
    Linking.openURL(url);
  }

  
  if (carregando) return <View style={s.centro}><ActivityIndicator size="large" color={cores.primaria} /></View>;

  const conversasNaoLidas = conversas.filter((c) => naoLidas(c) > 0).length;
  const ABAS = [
    { id: 'pedidos', rotulo: 'Pedidos', icone: 'receipt-outline', iconeAtivo: 'receipt', badge: pendentes.length },
    { id: 'extrato', rotulo: 'Extrato', icone: 'bar-chart-outline', iconeAtivo: 'bar-chart' },
    { id: 'cardapio', rotulo: 'Cardápio', icone: 'fast-food-outline', iconeAtivo: 'fast-food' },
    { id: 'cupons', rotulo: 'Cupons', icone: 'pricetag-outline', iconeAtivo: 'pricetag' },
    { id: 'contato', rotulo: 'Contato', icone: 'chatbubbles-outline', iconeAtivo: 'chatbubbles', badge: conversasNaoLidas },
    { id: 'config', rotulo: 'Loja', icone: 'storefront-outline', iconeAtivo: 'storefront' },
  ];
  const situacaoLoja = !loja ? null
    : !loja.ativa ? { txt: 'Fora do app', cor: cores.erro, fundo: '#FDECEC' }
    : fiscal?.bloqueada ? { txt: 'Fechada: faltam dados fiscais', cor: cores.erro, fundo: '#FDECEC' }
    : pausadaAte ? { txt: `Pausada até ${String(pausadaAte.getHours()).padStart(2, '0')}:${String(pausadaAte.getMinutes()).padStart(2, '0')}`, cor: cores.alerta, fundo: cores.alertaClaro }
    : loja.aberta ? { txt: 'Aberta', cor: cores.sucesso, fundo: cores.sucessoClaro }
    : { txt: 'Fechada', cor: cores.textoSuave, fundo: cores.superficieAlt };
  const emPreparo = pedidos.filter((p) => p.status === 'preparo').length;
  const emRota = pedidos.filter((p) => p.status === 'saiu_entrega').length;

  return (
    <View style={s.container}>
      {loja && (
        <View style={s.topo}>
          <View style={s.topoInner}>
            {loja.logo_url ? <Image source={{ uri: loja.logo_url }} style={s.topoLogo} /> : (
              <View style={[s.topoLogo, s.topoLogoVazio]}><Text style={s.topoLogoLetra}>{String(loja.nome || 'L').trim().charAt(0).toUpperCase()}</Text></View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={s.topoNome} numberOfLines={1}>{loja.nome}</Text>
              <View style={[s.rowGap, { marginTop: 4, gap: 6 }]}>
                {situacaoLoja && <Text style={[s.chipSituacao, { color: situacaoLoja.cor, backgroundColor: situacaoLoja.fundo }]}>{situacaoLoja.txt}</Text>}
                {emPreparo > 0 && <Text style={[s.chipSituacao, { color: cores.info, backgroundColor: cores.infoClaro }]}>{emPreparo} em preparo</Text>}
                {emRota > 0 && <Text style={[s.chipSituacao, { color: cores.textoMedio, backgroundColor: cores.superficieAlt }]}>{emRota} saiu</Text>}
              </View>
            </View>
          </View>
        </View>
      )}
      <View style={s.tabs}>
        <View style={s.tabsInner}>
          {ABAS.map((t) => {
            const ativa = aba === t.id;
            return (
              <TouchableOpacity key={t.id} style={[s.tab, ativa && s.tabAtiva]} onPress={() => { setAba(t.id); setConversaAberta(null); setChatPedido(null); if (t.id === 'contato' && loja) carregarConversas(loja.id); }}>
                <View>
                  <Ionicons name={ativa ? t.iconeAtivo : t.icone} size={21} color={ativa ? cores.primaria : cores.textoSuave} />
                  {t.badge > 0 && <View style={s.bolha}><Text style={s.bolhaTxt}>{t.badge > 99 ? '99+' : t.badge}</Text></View>}
                </View>
                <Text style={[s.tabTxt, ativa && s.tabTxtAtiva]} numberOfLines={1}>{t.rotulo}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      {pendentes.length > 0 && (aba !== 'pedidos' || chatPedido) && (
        <TouchableOpacity style={s.faixaPendente} onPress={() => { setAba('pedidos'); setChatPedido(null); setConversaAberta(null); }}>
          <Ionicons name="notifications" size={16} color={cores.branco} />
          <Text style={s.faixaPendenteTxt}>{pendentes.length === 1 ? '1 pedido esperando aceite' : `${pendentes.length} pedidos esperando aceite`}. Toque para ver.</Text>
        </TouchableOpacity>
      )}
      {loja && !somAtivo && Platform.OS === 'web' && (
        <TouchableOpacity style={s.faixaSom} onPress={() => { testarSomWeb(); setTimeout(() => setSomAtivo(somWebPronto()), 400); }}>
          <Ionicons name="volume-high" size={16} color={cores.alerta} />
          <Text style={s.faixaSomTxt}>Toque aqui para ativar o som dos pedidos novos neste navegador.</Text>
        </TouchableOpacity>
      )}
      {toast && (
        <TouchableOpacity style={s.toast} onPress={() => {
          const c = conversas.find((x) => x.id === toast.pedidoId) || { id: toast.pedidoId };
          setToast(null); setChatPedido(null); setAba('contato'); setConversaAberta(c);
        }}>
          <Ionicons name="chatbubble-ellipses" size={20} color={cores.branco} />
          <View style={{ flex: 1 }}>
            <Text style={s.toastTitulo}>{toast.titulo}</Text>
            {toast.texto ? <Text style={s.toastTxt} numberOfLines={2}>{toast.texto}</Text> : null}
          </View>
          <Text style={s.toastAbrir}>Abrir</Text>
        </TouchableOpacity>
      )}

      <ScrollView ref={rolagem} contentContainerStyle={s.scroll}>
        {aba === 'pedidos' && chatPedido && (
          <ChatPedido
            pedidoId={chatPedido.id}
            quem="loja"
            titulo={`Conversa • Pedido #${chatPedido.id.slice(0, 6).toUpperCase()} • ${chatPedido.perfis?.nome || 'Cliente'}`}
            onVoltar={() => setChatPedido(null)}
            onLido={(iso) => conversaLida(chatPedido.id, iso)}
          />
        )}
        {(aba === 'pedidos' || aba === 'config') && !chatPedido && loja && <AvisoFiscal fiscal={fiscal} onPress={() => setAba('config')} />}
        {aba === 'pedidos' && !chatPedido && loja && <OcorrenciasLoja loja={loja} />}
        {aba === 'pedidos' && !chatPedido && ausentes.map((p) => (
          <View key={p.id} style={[s.card, { borderLeftWidth: 4, borderLeftColor: cores.sucesso }]}>
            <Text style={s.txt}>{'Pedido #' + p.id.slice(0, 6).toUpperCase() + ' cancelado: ' + (p.perfis?.nome || 'o cliente') + ' não apareceu.'}</Text>
            <TouchableOpacity style={{ marginTop: 8, backgroundColor: cores.sucesso, borderRadius: 8, padding: 10, alignItems: 'center' }} onPress={() => desfazerAusente(p)}>
              <Text style={{ color: '#FFF', fontWeight: 'bold' }}>Cliente apareceu, desfazer</Text>
            </TouchableOpacity>
          </View>
        ))}
        {aba === 'pedidos' && !chatPedido && loja && (
          <View style={s.card}>
            <Text style={s.titulo}>Movimento agora</Text>
            {pausadaAte ? (
              <View style={[s.boxItens, { backgroundColor: cores.alertaClaro, marginTop: 6 }]}>
                <Text style={[s.txt, { fontWeight: 'bold', color: cores.alerta, marginTop: 0 }]}>Pausada até {String(pausadaAte.getHours()).padStart(2, '0')}:{String(pausadaAte.getMinutes()).padStart(2, '0')}. Clientes não conseguem pedir agora.</Text>
                <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.sucessoEscuro, marginTop: 8 }]} onPress={() => pausar(0)}>
                  <Text style={s.txtBranco}>Voltar a receber pedidos</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={{ marginTop: 6 }}>
                <Text style={s.txt}>Cozinha cheia? Pause os pedidos novos (volta sozinho):</Text>
                <View style={s.rowGap}>
                  {PAUSAS.map(([m, rotulo]) => (
                    <TouchableOpacity key={m} style={[s.btnTipo, { borderColor: cores.alerta }]} onPress={() => pausar(m)}>
                      <Text style={[s.txtEscuro, { color: cores.alerta }]}>{rotulo}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}
            <Text style={[s.txt, { marginTop: espaco.md }]}>Preparo: {loja.tempo_preparo_min ?? 30} min{loja.tempo_extra_min ? ` + ${loja.tempo_extra_min} min (cheio)` : ''}. O cliente vê o tempo atualizado na hora.</Text>
            <View style={s.rowGap}>
              {[[0, 'Normal'], [10, '+10 min'], [20, '+20 min']].map(([v, rotulo]) => (
                <TouchableOpacity key={v} style={[s.btnTipo, (loja.tempo_extra_min || 0) === v && s.btnTipoAtivo]}
                  onPress={async () => {
                    const { error } = await supabase.from('lojas').update({ tempo_extra_min: v }).eq('id', loja.id);
                    if (error) return avisar('Erro', error.message);
                    setLoja({ ...loja, tempo_extra_min: v });
                  }}>
                  <Text style={(loja.tempo_extra_min || 0) === v ? s.txtBranco : s.txtEscuro}>{rotulo}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}
        {aba === 'pedidos' && !chatPedido && (
          !loja ? <Text style={s.aviso}>Cadastre sua loja na aba "Loja & Frete".</Text> :
          pedidos.length === 0 ? <Text style={s.aviso}>Nenhum pedido recebido.</Text> :
          pedidos.map((p) => (
            <View key={p.id} style={[s.card, p.status === 'pendente' && s.cardPendente]}>
              <View style={s.rowBetween}>
                <Text style={s.titulo}>Pedido #{p.id.slice(0, 6).toUpperCase()}</Text>
                {(() => { const st = statusPedido(p); return <Text style={[s.badge, { color: st.cor, backgroundColor: st.fundo }]}>{st.txt}</Text>; })()}
              </View>
              {p.status === 'pendente' && (
                <Text style={[s.txt, { fontWeight: 'bold', color: cores.erro }]}>
                  {minutosRestantes(p) > 0 ? `Aceite em até ${minutosRestantes(p)} min ou o pedido cancela sozinho.` : 'Prazo de aceite acabando. Aceite agora.'}
                </Text>
              )}
              <View style={[s.rowBetween, { marginTop: 4 }]}>
                <View style={[s.rowGap, { marginTop: 0, flex: 1, gap: 6 }]}>
                  <Ionicons name="person-circle-outline" size={20} color={cores.textoSuave} />
                  <Text style={[s.txt, { fontWeight: fonte.peso.semi, color: cores.texto, marginBottom: 0 }]} numberOfLines={1}>{p.perfis?.nome || 'Cliente'}</Text>
                </View>
                {(() => { const n = naoLidas(conversas.find((c) => c.id === p.id)); return (
                  <TouchableOpacity style={s.btnChat} onPress={() => setChatPedido(p)}>
                    <Ionicons name="chatbubble-ellipses-outline" size={16} color={cores.alerta} />
                    <Text style={s.btnChatTxt}>Mensagem</Text>
                    {n > 0 && <View style={[s.bolha, s.bolhaInline]}><Text style={s.bolhaTxt}>{n}</Text></View>}
                  </TouchableOpacity>
                ); })()}
              </View>
              {p.tipo_entrega === 'retirada'
                ? <Text style={[s.txt, { fontWeight: 'bold', color: cores.info }]}>CLIENTE VEM BUSCAR NA LOJA</Text>
                : <Text style={s.txt}>{p.endereco_entrega}</Text>}
              <Text style={s.txt}>{p.metodo_pagamento === 'entrega' ? (p.tipo_entrega === 'retirada' ? 'Paga na Retirada' : 'Na Entrega') : 'Pago Online'} | Total: R$ {Number(p.total_cliente).toFixed(2)}</Text>
              {p.metodo_pagamento === 'entrega' && <Text style={[s.txt, { fontWeight: 'bold' }]}>{textoPagEntrega(p)}</Text>}
              <Text style={s.verde}>Seu ganho líquido: R$ {Number(p.repasse_lojista).toFixed(2)}</Text>
              {Number(p.abatimento_divida) > 0 && p.metodo_pagamento !== 'entrega' && (
                <Text style={s.txt}>Abatido neste pedido (comissão pendente de entregas): R$ {Number(p.abatimento_divida).toFixed(2)}. Entra R$ {(Number(p.repasse_lojista) - Number(p.abatimento_divida)).toFixed(2)} no Mercado Pago, menos a taxa dele.</Text>
              )}
              {Number(p.compensado_credito) > 0 && p.metodo_pagamento !== 'entrega' && (
                <Text style={s.txt}>Comissão abatida do seu crédito com o SambaFood: R$ {Number(p.compensado_credito).toFixed(2)}. O Mercado Pago retém menos e esse valor cai na sua conta; o crédito diminui quando o pedido for entregue.</Text>
              )}
              {p.nota ? <Text style={s.txt}>Nota do cliente: {''.repeat(p.nota)}{p.comentario_nota ? ` — "${p.comentario_nota}"` : ''}</Text> : null}
              <View style={s.boxItens}>
                {p.pedido_itens?.map((i) => (
                  <View key={i.id}>
                    <Text style={s.txt}>{i.quantidade}x {i.nome_produto} (R$ {Number(i.preco_unitario).toFixed(2)})</Text>
                    {(i.adicionais || []).length > 0 && <Text style={[s.txt, { marginTop: 0 }]}>   + {textoAdicionais(i.adicionais)}</Text>}
                    {i.observacao ? <Text style={[s.txt, { marginTop: 0, fontWeight: 'bold', color: cores.erro }]}>   {i.observacao}</Text> : null}
                  </View>
                ))}
              </View>
              {recusando === p.id && (
                <View style={[s.boxItens, { marginTop: 8 }]}>
                  <Text style={[s.txt, { fontWeight: 'bold' }]}>Por que vai {p.status === 'pendente' ? 'recusar' : 'cancelar'}?{p.pago_online ? ' O cliente recebe o dinheiro de volta.' : ''}</Text>
                  {(p.status === 'saiu_entrega' ? MOTIVOS_EM_ROTA : MOTIVOS_RECUSA).map((m) => (
                    <TouchableOpacity key={m} style={[s.btnPeq, { backgroundColor: cores.erro, marginTop: 6 }]} onPress={() => recusarPedido(p, m)} disabled={!!enviandoRecusa}>
                      <Text style={s.txtBranco}>{enviandoRecusa === p.id ? 'Cancelando...' : m}</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity style={{ padding: 8, alignItems: 'center' }} onPress={() => setRecusando(null)}>
                    <Text style={{ color: cores.textoMedio, fontWeight: 'bold' }}>Voltar</Text>
                  </TouchableOpacity>
                </View>
              )}
              <View style={s.rowGap}>
                {['pendente', 'preparo', 'saiu_entrega'].includes(p.status) && recusando !== p.id && (
                  <TouchableOpacity style={[s.btnAcao, { backgroundColor: cores.textoSuave }]} onPress={() => setRecusando(p.id)}>
                    <Text style={s.txtBranco}>{p.status === 'pendente' ? 'Recusar' : 'Cancelar'}</Text>
                  </TouchableOpacity>
                )}
                {p.status === 'pendente' && (
                  <TouchableOpacity style={s.btnAcao} onPress={() => aceitarPedido(p)}>
                    <Text style={s.txtBranco}>Aceitar Pedido</Text>
                  </TouchableOpacity>
                )}
                {['preparo', 'saiu_entrega'].includes(p.status) && (
                  <TouchableOpacity style={[s.btnAcao, { backgroundColor: cores.escuro }]} onPress={() => imprimirManual(p)}>
                    <Text style={s.txtBranco}>Imprimir</Text>
                  </TouchableOpacity>
                )}
                {p.status === 'preparo' && (
                  <TouchableOpacity style={s.btnAcao} onPress={() => supabase.from('pedidos').update({ status: 'saiu_entrega' }).eq('id', p.id).then(() => carregarPedidos(loja.id))}>
                    <Text style={s.txtBranco}>{p.tipo_entrega === 'retirada' ? 'Pronto p/ Retirar' : 'Saiu p/ Entrega'}</Text>
                  </TouchableOpacity>
                )}
                {p.status === 'saiu_entrega' && (
                  <>
                    {p.tipo_entrega !== 'retirada' && (
                      <TouchableOpacity style={[s.btnAcao, { backgroundColor: '#25D366' }]} onPress={() => enviarParaMotoboy(p)}>
                        <Text style={s.txtBranco}>Motoboy</Text>
                      </TouchableOpacity>
                    )}
                    {p.tipo_entrega !== 'retirada' && (
                      <TouchableOpacity style={[s.btnAcao, { backgroundColor: cores.escuro }]} onPress={() => trocarMotoboy(p)}>
                        <Text style={s.txtBranco}>Trocar motoboy</Text>
                      </TouchableOpacity>
                    )}
                    {p.tipo_entrega === 'retirada' ? (
                      <TouchableOpacity style={[s.btnAcao, { backgroundColor: cores.info }]} onPress={() => supabase.from('pedidos').update({ status: 'entregue' }).eq('id', p.id).then(() => { carregarPedidos(loja.id); carregarLoja(userId); })}>
                        <Text style={s.txtBranco}>Concluir</Text>
                      </TouchableOpacity>
                    ) : null}
                  </>
                )}
              </View>
              {p.status === 'saiu_entrega' && p.tipo_entrega !== 'retirada' && (
                <Text style={s.txt}>O motoboy finaliza com o código que o cliente passa na entrega.</Text>
              )}
            </View>
          ))
        )}

        {aba === 'extrato' && <ExtratoLoja loja={loja} />}

        {aba === 'cupons' && (
          !loja ? <Text style={s.aviso}>Cadastre sua loja primeiro.</Text> : (
            <>
              <View style={s.card}>
                <Text style={s.titulo}>Criar cupom da sua loja</Text>
                <Text style={s.txt}>O desconto sai do seu ganho. O cupom aparece na sua loja e na tela inicial do app.</Text>
                <TextInput style={s.input} placeholder="Código (ex.: PIZZA5)" autoCapitalize="characters" value={cupCodigo} onChangeText={setCupCodigo} />
                <View style={s.rowGap}>
                  <TextInput style={[s.input, { flex: 1 }]} placeholder="Desconto (R$)" keyboardType="decimal-pad" value={cupDesconto} onChangeText={setCupDesconto} />
                  <TextInput style={[s.input, { flex: 1 }]} placeholder="Pedido mín. (R$)" keyboardType="decimal-pad" value={cupMinimo} onChangeText={setCupMinimo} />
                </View>
                <TextInput style={s.input} placeholder="Quanto você aceita gastar no total (R$)" keyboardType="decimal-pad" value={cupVerba} onChangeText={setCupVerba} />
                <TouchableOpacity style={s.btnPrincipal} onPress={criarCupom}>
                  <Text style={s.txtBranco}>Criar Cupom</Text>
                </TouchableOpacity>
              </View>
              {cupons.length === 0 && <Text style={s.aviso}>Você ainda não criou cupons.</Text>}
              {cupons.map((c) => (
                <View key={c.id} style={[s.card, !c.ativo && { opacity: 0.55 }]}>
                  <View style={s.rowBetween}>
                    <Text style={s.titulo}>{c.codigo} • R$ {Number(c.valor_desconto).toFixed(2)} off</Text>
                    <Text style={[s.badge, !c.ativo && { backgroundColor: cores.superficieAlt, color: '#777' }]}>{c.ativo ? 'ATIVO' : 'ENCERRADO'}</Text>
                  </View>
                  <Text style={s.txt}>Pedido mínimo R$ {Number(c.pedido_minimo).toFixed(2)} • Usado R$ {Number(c.verba_utilizada).toFixed(2)} de R$ {Number(c.limite_verba).toFixed(2)}</Text>
                  {c.ativo && (
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.erro, alignSelf: 'flex-start', marginTop: 6 }]} onPress={() => encerrarCupom(c)}>
                      <Text style={s.txtBranco}>Encerrar cupom</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ))}
            </>
          )
        )}

        {aba === 'contato' && conversaAberta && (
          <ChatPedido
            pedidoId={conversaAberta.id}
            quem="loja"
            titulo={`Conversa com ${conversaAberta.perfis?.nome || 'o cliente'} • Pedido #${conversaAberta.id.slice(0, 6).toUpperCase()}`}
            onVoltar={() => { setConversaAberta(null); carregarConversas(loja.id); }}
            onLido={(iso) => conversaLida(conversaAberta.id, iso)}
          />
        )}
        {aba === 'contato' && !conversaAberta && (
          !loja ? <Text style={s.aviso}>Cadastre sua loja primeiro.</Text> : (
            <>
              <Text style={s.secao}>Conversas</Text>
              <Text style={[s.txt, { marginBottom: espaco.md }]}>Converse com seus clientes pelo app. Toque em um pedido para abrir a conversa.</Text>
              {conversas.length === 0 ? <Text style={s.aviso}>Nenhum pedido ainda.</Text> :
                conversas.slice().sort((a, b) => Number(naoLidas(b) > 0) - Number(naoLidas(a) > 0)).map((c) => {
                  const n = naoLidas(c);
                  return (
                    <TouchableOpacity key={c.id} style={[s.card, s.conversa, n > 0 && s.conversaNova]} onPress={() => setConversaAberta(c)}>
                      <View style={[s.avatar, n > 0 && { backgroundColor: cores.primaria }]}>
                        <Text style={[s.avatarLetra, n > 0 && { color: cores.branco }]}>{String(c.perfis?.nome || 'C').trim().charAt(0).toUpperCase()}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={[s.rowBetween, { marginBottom: 0 }]}>
                          <Text style={[s.titulo, { marginBottom: 0, flex: 1 }]} numberOfLines={1}>{c.perfis?.nome || 'Cliente'}</Text>
                          <Text style={[s.hora, n > 0 && { color: cores.primaria, fontWeight: fonte.peso.negrito }]}>{new Date(c.quando).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</Text>
                        </View>
                        <Text style={[s.txt, { fontSize: fonte.tamanho.sm, color: cores.textoSuave, marginBottom: 0 }]}>Pedido #{c.id.slice(0, 6).toUpperCase()}</Text>
                        <View style={[s.rowBetween, { marginBottom: 0, marginTop: 2 }]}>
                          <Text style={[s.txt, { flex: 1, marginBottom: 0 }, n > 0 && { color: cores.texto, fontWeight: fonte.peso.semi }]} numberOfLines={2}>
                            {c.ultima
                              ? `${c.ultima.autor_tipo === 'loja' ? 'Você' : c.ultima.autor_tipo === 'entregador' ? 'Motoboy' : 'Cliente'}: ${c.ultima.texto}`
                              : 'Sem mensagens. Toque para falar com o cliente.'}
                          </Text>
                          {n > 0 && <View style={[s.bolha, s.bolhaInline, { minWidth: 22, height: 22, borderRadius: 11 }]}><Text style={s.bolhaTxt}>{n}</Text></View>}
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              <Text style={[s.txt, { marginTop: 12, textAlign: 'center' }]}>Outro assunto? Fale com o administrador do app: {EMAIL_SUPORTE}</Text>
            </>
          )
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
                  <TextInput style={[s.input, { flex: 1 }]} placeholder="Setor (ex.: Bebidas)" value={prodCategoria} onChangeText={setProdCategoria} />
                </View>
                <Text style={[s.txt, { marginBottom: 6 }]}>Setor no cardápio (o cliente vê a loja separada por setores):</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }} contentContainerStyle={{ gap: 6 }}>
                  {SETORES_SUGERIDOS.map((st) => (
                    <TouchableOpacity key={st} onPress={() => setProdCategoria(st)}
                      style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: prodCategoria === st ? cores.primaria : cores.bordaForte, backgroundColor: prodCategoria === st ? cores.primaria : cores.branco }}>
                      <Text style={{ color: prodCategoria === st ? cores.branco : cores.escuro, fontWeight: '600' }}>{st}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
                <View style={[s.rowGap, { alignItems: 'center', marginBottom: 8 }]}>
                  {prodImagem ? <Image source={{ uri: prodImagem }} style={s.fotoForm} /> : <View style={[s.fotoForm, s.fotoVazia]}><Text style={s.txt}>Sem foto</Text></View>}
                  <View style={{ flex: 1, gap: 8 }}>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.info, alignItems: 'center' }]} onPress={() => escolherImagem()}>
                      <Text style={s.txtBranco}>{prodImagem ? 'Trocar Foto' : 'Adicionar Foto'}</Text>
                    </TouchableOpacity>
                    {prodImagem && (
                      <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.textoFraco, alignItems: 'center' }]} onPress={() => setProdImagem(null)}>
                        <Text style={s.txtBranco}>Remover Foto</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
                <TouchableOpacity style={[s.btnPrincipal, salvandoProduto && { opacity: 0.6 }]} onPress={salvarProduto} disabled={salvandoProduto}>
                  {salvandoProduto ? <ActivityIndicator color="#FFF" /> : <Text style={s.txtBranco}>{editandoId ? 'Salvar Alterações' : '+ Adicionar Produto'}</Text>}
                </TouchableOpacity>
                {editandoId && (
                  <TouchableOpacity style={s.btnSair} onPress={limparFormProduto}>
                    <Text style={s.txtEscuro}>Cancelar edição</Text>
                  </TouchableOpacity>
                )}
              </View>

              {produtos.map((prod) => (
                <View key={prod.id} style={s.card}>
                  <View style={s.rowBetween}>
                    {prod.imagem_url ? <Image source={{ uri: prod.imagem_url }} style={s.fotoLista} /> : null}
                    <View style={{ flex: 1 }}>
                      <Text style={s.titulo}>{prod.nome}</Text>
                      <Text style={s.txt}>{prod.descricao}</Text>
                      <Text style={s.preco}>R$ {Number(prod.preco).toFixed(2)}</Text>
                    </View>
                    <View style={{ alignItems: 'center' }}>
                      <Switch value={prod.disponivel} onValueChange={() => supabase.from('produtos').update({ disponivel: !prod.disponivel }).eq('id', prod.id).then(() => carregarProdutos(loja.id))} />
                      <Text style={{ fontSize: 11, fontWeight: 'bold', color: prod.disponivel ? cores.sucessoEscuro : cores.erro }}>{prod.disponivel ? 'Disponível' : 'ESGOTADO'}</Text>
                    </View>
                  </View>
                  <View style={s.rowGap}>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.textoMedio }]} onPress={() => { setEditandoId(prod.id); setProdNome(prod.nome); setProdDesc(prod.descricao || ''); setProdPreco(String(prod.preco)); setProdCategoria(prod.categoria || 'Geral'); setProdImagem(prod.imagem_url || null); }}>
                      <Text style={s.txtBranco}>Editar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.info }]} disabled={duplicando === prod.id} onPress={() => duplicarProduto(prod)}>
                      <Text style={s.txtBranco}>{duplicando === prod.id ? 'Duplicando...' : 'Duplicar'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.erro }]} onPress={() => supabase.from('produtos').delete().eq('id', prod.id).then(() => carregarProdutos(loja.id))}>
                      <Text style={s.txtBranco}>Excluir</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.alerta }]} onPress={() => { setProdAdicionaisAberto(prodAdicionaisAberto === prod.id ? null : prod.id); setAddNome(''); setAddPreco(''); }}>
                      <Text style={s.txtBranco}>Adicionais ({(adicionais[prod.id] || []).length})</Text>
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#5E35B1', marginTop: 8, alignSelf: 'flex-start' }]} onPress={() => setProdOpcoesAberto(prodOpcoesAberto === prod.id ? null : prod.id)}>
                    <Text style={s.txtBranco}>Opções do produto (escolhas, acompanhamentos, tamanhos)</Text>
                  </TouchableOpacity>
                  {prodOpcoesAberto === prod.id && <GruposOpcoes produto={prod} lojaId={loja.id} onMudou={() => carregarProdutos(loja.id)} />}
                  {prodAdicionaisAberto === prod.id && (
                    <View style={s.boxItens}>
                      {(adicionais[prod.id] || []).map((a) => (
                        <View key={a.id} style={[s.rowBetween, { alignItems: 'center', marginBottom: 6 }]}>
                          <Text style={[s.txt, { flex: 1, marginTop: 0 }]}>{a.nome} — + R$ {Number(a.preco).toFixed(2)}</Text>
                          <TouchableOpacity onPress={() => excluirAdicional(a.id)}><Text style={{ color: cores.erro, fontWeight: 'bold' }}>Remover</Text></TouchableOpacity>
                        </View>
                      ))}
                      <TextInput style={s.input} placeholder="Nome (ex.: Mais carne)" value={addNome} onChangeText={setAddNome} />
                      <TextInput style={s.input} placeholder="Preço (ex.: 5,00)" keyboardType="decimal-pad" value={addPreco} onChangeText={setAddPreco} />
                      <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.sucessoEscuro }]} onPress={() => salvarAdicional(prod.id)}>
                        <Text style={s.txtBranco}>+ Salvar adicional</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              ))}
            </>
          )
        )}

        {aba === 'config' && (
          <>
            {loja && <AcertoLoja loja={loja} configApp={configApp} acertos={acertosLoja} onMudou={() => carregarLoja(userId)} />}

            {loja && <MensalidadeLoja loja={loja} onMudou={() => carregarLoja(userId)} />}

            {loja && <PlanoLoja loja={loja} onAtualizar={() => carregarLoja(userId)} />}

            {loja && <DadosFiscais loja={loja} fiscal={fiscal} onSalvo={() => carregarFiscal(loja.id)} />}

            {loja && <ImpressoraLoja loja={loja} />}

            {loja && (
              <View style={[s.card, { borderLeftWidth: 5, borderLeftColor: cores.primaria }]}>
                <Text style={s.titulo}>Link da sua loja</Text>
                <Text style={s.txt}>Mande no WhatsApp, no Instagram e no status. Quem toca abre o SambaFood direto no seu cardápio.</Text>
                <Text selectable style={[s.txt, { marginTop: 8, color: cores.info, fontWeight: 'bold' }]}>{linkDaLoja(loja.id)}</Text>
                <View style={[s.rowGap, { marginTop: 10 }]}>
                  <TouchableOpacity style={[s.btnPeq, { flex: 1, alignItems: 'center', paddingVertical: 12, backgroundColor: '#25D366' }]} onPress={() => compartilhar(`Peça na ${loja.nome} pelo SambaFood: ${linkDaLoja(loja.id)}`)}>
                    <Text style={s.txtBranco}>Compartilhar link</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.btnPeq, { flex: 1, alignItems: 'center', paddingVertical: 12, backgroundColor: cores.escuro }]} onPress={() => { copiar(linkDaLoja(loja.id)); avisar('Link copiado!', 'Cole no WhatsApp, no Instagram ou onde quiser.'); }}>
                    <Text style={s.txtBranco}>Copiar link</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <ComoFuncionaCobranca abertoInicial={!loja} />

            {!loja && <PlanoLoja escolhido={planoCadastro} onEscolher={setPlanoCadastro} />}

            <View style={s.card}>
              <Text style={s.titulo}>Dados da Loja</Text>
              {loja ? (
                <View style={{ backgroundColor: cores.superficieAlt, borderRadius: 8, padding: 10, marginBottom: 12 }}>
                  <View style={s.rowBetween}>
                    <Text style={[s.txt, { fontWeight: 'bold', flex: 1 }]}>Oferecer entrega</Text>
                    <Switch value={aceitaEntrega} onValueChange={(v) => mudarAtendimento('entrega', v)} />
                  </View>
                  <View style={s.rowBetween}>
                    <Text style={[s.txt, { fontWeight: 'bold', flex: 1 }]}>Oferecer retirada</Text>
                    <Switch value={aceitaRetirada} onValueChange={(v) => mudarAtendimento('retirada', v)} />
                  </View>
                  <Text style={[s.txt, { fontSize: 12 }]}>{aceitaEntrega && aceitaRetirada ? 'Cliente escolhe entrega ou retirada.' : aceitaEntrega ? 'Só entrega.' : 'Só retirada: a loja aparece para clientes de qualquer distância.'} Muda na hora.</Text>
                </View>
              ) : (
                <View style={s.rowBetween}>
                  <Text style={s.txt}>Cliente pode buscar no local (retirada):</Text>
                  <Switch value={aceitaRetirada} onValueChange={setAceitaRetirada} />
                </View>
              )}
              {(() => {
                const alterna = (lista, set, v) => set(lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v]);
                const chip = (ativo) => ({ paddingVertical: 6, paddingHorizontal: 10, borderRadius: 16, borderWidth: 1, borderColor: cores.primaria, backgroundColor: ativo ? cores.primaria : cores.branco, marginRight: 6, marginBottom: 6 });
                const cor = (ativo) => ({ color: ativo ? cores.branco : cores.primaria, fontSize: 13 });
                const grupo = (titulo, itens, lista, set, rotulo = (x) => x) => (
                  <>
                    <Text style={[s.txt, { fontWeight: 'bold', marginTop: 6 }]}>{titulo}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                      {itens.map((x) => { const id = x.id || x; const on = lista.includes(id); return (
                        <TouchableOpacity key={id} style={chip(on)} onPress={() => alterna(lista, set, id)}><Text style={cor(on)}>{rotulo(x)}</Text></TouchableOpacity>
                      ); })}
                    </View>
                  </>
                );
                return (
                  <View style={{ backgroundColor: cores.superficieAlt, borderRadius: 8, padding: 10, marginBottom: 12 }}>
                    <Text style={[s.txt, { fontWeight: 'bold' }]}>Pagamento na entrega/retirada</Text>
                    <Text style={[s.txt, { fontSize: 12 }]}>O cliente só vê o que você marcar. Toque em Salvar depois de mudar.</Text>
                    {grupo('Formas aceitas', FORMAS_ENTREGA, formasEntrega, setFormasEntrega, (f) => f.label)}
                    {(formasEntrega.includes('credito') || formasEntrega.includes('debito')) && grupo('Bandeiras da maquininha', BANDEIRAS_CARTAO, bandeirasCartao, setBandeirasCartao)}
                    {grupo('Vale-refeição aceito', VALES_REFEICAO, valesAceitos, setValesAceitos)}
                  </View>
                );
              })()}
              {loja ? (
                <View style={[s.rowBetween, { marginBottom: 12 }]}>
                  {logoLoja ? <Image source={{ uri: logoLoja }} style={{ width: 72, height: 72, borderRadius: 36 }} /> : <View style={[{ width: 72, height: 72, borderRadius: 36 }, s.fotoVazia]}><Text style={s.txt}>Sem logo</Text></View>}
                  <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.info, flex: 1, marginLeft: 12, alignItems: 'center' }]} onPress={() => escolherImagem(setLogoLoja)}>
                    <Text style={s.txtBranco}>{logoLoja ? 'Trocar logo' : 'Escolher logo da loja'}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              <Text style={s.txt}>Tempo de preparo (minutos):</Text>
              <TextInput style={s.input} placeholder="Ex.: 30" keyboardType="number-pad" value={tempoPreparo} onChangeText={setTempoPreparo} maxLength={3} />
              <View style={s.rowBetween}>
                <Text style={s.txt}>Abrir e fechar sozinha pelo horário:</Text>
                <Switch value={horarioAuto} onValueChange={setHorarioAuto} />
              </View>
              {horarioAuto ? (
                <View>
                  {DIAS.map((nomeDia, i) => {
                    const h = horarios[String(i)];
                    const mudar = (campo, v) => setHorarios((x) => ({ ...x, [String(i)]: { ...x[String(i)], [campo]: v } }));
                    return (
                      <View key={i} style={[s.rowGap, { alignItems: 'center' }]}>
                        <Text style={[s.txt, { width: 40, marginTop: 0 }]}>{nomeDia}</Text>
                        {h.fechado ? <Text style={[s.txt, { flex: 1, marginTop: 0 }]}>Fechado</Text> : (
                          <>
                            <TextInput style={[s.input, { flex: 1 }]} placeholder="18:00" value={h.abre} onChangeText={(v) => mudar('abre', v)} maxLength={5} />
                            <TextInput style={[s.input, { flex: 1 }]} placeholder="23:00" value={h.fecha} onChangeText={(v) => mudar('fecha', v)} maxLength={5} />
                          </>
                        )}
                        <Switch value={!h.fechado} onValueChange={(v) => mudar('fechado', !v)} />
                      </View>
                    );
                  })}
                  <Text style={s.txt}>Desligue o botão do dia em que a loja não abre.</Text>
                </View>
              ) : (
                <View style={s.rowBetween}>
                  <Text style={s.txt}>Loja Aberta:{fiscal?.bloqueada ? ' (preencha os dados fiscais)' : ''}</Text>
                  <Switch value={aberta && !fiscal?.bloqueada} disabled={!!fiscal?.bloqueada} onValueChange={setAberta} />
                </View>
              )}
              <View style={[s.rowBetween, { marginTop: 8 }]}>
                <Text style={s.txt}>Aceitar pedidos automaticamente:</Text>
                <Switch value={!!loja?.aceite_automatico} onValueChange={alternarAceiteAuto} />
              </View>
              <TextInput style={s.input} placeholder="Nome do Estabelecimento" value={nomeLoja} onChangeText={setNomeLoja} />
              <Text style={[s.txt, { marginTop: 8, fontWeight: '600' }]}>Categorias da loja (até {MAX_CATEGORIAS})</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {CATEGORIAS_LOJA.map((c) => {
                  const sel = categoriasLoja.includes(c);
                  return (
                    <TouchableOpacity key={c}
                      onPress={() => {
                        if (sel) return setCategoriasLoja(categoriasLoja.filter((x) => x !== c));
                        if (categoriasLoja.length >= MAX_CATEGORIAS) return avisar('Limite', `Escolha no máximo ${MAX_CATEGORIAS} categorias.`);
                        setCategoriasLoja([...categoriasLoja, c]);
                      }}
                      style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: sel ? cores.primaria : cores.bordaForte, backgroundColor: sel ? cores.primaria : cores.branco }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><MaterialCommunityIcons name={iconeCategoria(c)} size={16} color={sel ? cores.branco : cores.textoMedio} /><Text style={{ color: sel ? cores.branco : cores.escuro, fontWeight: '600' }}>{c}</Text></View>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <Text style={[s.txt, { marginTop: 4 }]}>Sua loja aparece em cada categoria escolhida na tela inicial do cliente.</Text>
              <TouchableOpacity style={s.btnGps} onPress={capturarGpsLoja}>
                <Text style={s.txtBranco}>{latLoja ? 'GPS Salvo (Atualizar)' : 'Marcar GPS da Loja'}</Text>
              </TouchableOpacity>

              {loja && (
                <TouchableOpacity
                  style={[s.btnGps, { backgroundColor: loja.mp_conectado ? cores.sucessoEscuro : '#009EE3', marginTop: 8 }]}
                  onPress={conectarMercadoPago}
                >
                  <Text style={s.txtBranco}>
                    {loja.mp_conectado ? 'Mercado Pago Conectado' : 'Conectar Conta Mercado Pago'}
                  </Text>
                </TouchableOpacity>
              )}
              {loja && !loja.mp_conectado && (
                <Text style={[s.txt, { marginTop: 6 }]}>Conecte sua conta Mercado Pago para receber os pagamentos online direto na sua conta. Sem ela, sua loja pode não aparecer para os clientes.</Text>
              )}
              {loja && !loja.ativa && (
                <Text style={[s.txt, { marginTop: 6, color: cores.erro, fontWeight: 'bold' }]}>Sua loja foi retirada do app pelo SambaFood. Fale com sambafood.app@gmail.com.</Text>
              )}
              {loja && loja.entrega_bloqueada && (
                <Text style={[s.txt, { marginTop: 6, color: cores.erro, fontWeight: 'bold' }]}>Pagamento na entrega bloqueado até o acerto com o SambaFood. Você continua recebendo pedidos pagos pelo app.</Text>
              )}
            </View>


            <View style={s.card}>
              <Text style={s.titulo}>Entrega (o valor é todo seu)</Text>
              <Text style={s.txt}>Nos pedidos pagos pelo app, o Mercado Pago desconta a taxa dele sobre o valor da entrega.</Text>
              <View style={s.rowGap}>
                <TouchableOpacity style={[s.btnTipo, tipoFrete === 'fixo' && s.btnTipoAtivo]} onPress={() => setTipoFrete('fixo')}>
                  <Text style={tipoFrete === 'fixo' ? s.txtBranco : s.txtEscuro}>Taxa Fixa</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.btnTipo, tipoFrete === 'distancia' && s.btnTipoAtivo]} onPress={() => setTipoFrete('distancia')}>
                  <Text style={tipoFrete === 'distancia' ? s.txtBranco : s.txtEscuro}>Por Distância</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.btnTipo, tipoFrete === 'faixas' && s.btnTipoAtivo]} onPress={() => setTipoFrete('faixas')}>
                  <Text style={tipoFrete === 'faixas' ? s.txtBranco : s.txtEscuro}>Por Faixas</Text>
                </TouchableOpacity>
              </View>

              {tipoFrete === 'faixas' ? (
                <>
                  <Text style={s.txt}>Cada faixa vale até a distância dela. Fora da última faixa, a loja não entrega.</Text>
                  {faixas.map((f, i) => (
                    <View key={i} style={[s.rowGap, { alignItems: 'center' }]}>
                      <TextInput style={[s.input, { flex: 1 }]} placeholder="Até km" keyboardType="decimal-pad" value={f.ate_km} onChangeText={(v) => setFaixas(faixas.map((x, j) => (j === i ? { ...x, ate_km: v } : x)))} />
                      <TextInput style={[s.input, { flex: 1 }]} placeholder="Taxa R$" keyboardType="decimal-pad" value={f.taxa} onChangeText={(v) => setFaixas(faixas.map((x, j) => (j === i ? { ...x, taxa: v } : x)))} />
                      <TextInput style={[s.input, { flex: 1 }]} placeholder="Min" keyboardType="number-pad" value={f.tempo_min} onChangeText={(v) => setFaixas(faixas.map((x, j) => (j === i ? { ...x, tempo_min: v } : x)))} />
                      <TouchableOpacity onPress={() => setFaixas(faixas.filter((_, j) => j !== i))} style={{ paddingHorizontal: 6, marginBottom: 10 }}><Text style={{ color: cores.erro, fontWeight: 'bold', fontSize: 18 }}>✕</Text></TouchableOpacity>
                    </View>
                  ))}
                  <Text style={[s.txt, { fontSize: 12, marginTop: 0 }]}>Até km  •  Taxa R$  •  Minutos de entrega (opcional)</Text>
                  <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.info, alignSelf: 'flex-start', marginTop: 6 }]} onPress={() => setFaixas([...faixas, { ate_km: '', taxa: '', tempo_min: '' }])}>
                    <Text style={s.txtBranco}>+ Adicionar faixa</Text>
                  </TouchableOpacity>
                  <TextInput style={[s.input, { marginTop: 10 }]} placeholder="Frete grátis acima de R$ (opcional)" keyboardType="decimal-pad" value={freteGratisAcima} onChangeText={setFreteGratisAcima} />
                </>
              ) : tipoFrete === 'fixo' ? (
                <>
                  <TextInput style={s.input} placeholder="Valor fixo (R$)" keyboardType="decimal-pad" value={freteFixoValor} onChangeText={setFreteFixoValor} />
                  <TextInput style={s.input} placeholder="Frete grátis acima de R$ (opcional)" keyboardType="decimal-pad" value={freteGratisAcima} onChangeText={setFreteGratisAcima} />
                  <TextInput style={s.input} placeholder="Entrega até quantos KM (raio máximo)" keyboardType="decimal-pad" value={raioMaximoKm} onChangeText={setRaioMaximoKm} />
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
              <TouchableOpacity style={[s.btnPeq, { backgroundColor: cores.escuro, alignSelf: 'flex-start', marginTop: 10 }]} onPress={() => (latLoja ? setMapaAreaAberto(true) : avisar('Atenção', 'Marque o GPS da loja primeiro.'))}>
                <Text style={s.txtBranco}>Pintar área de entrega no mapa{areasBloqueadas.some((k) => k[0] === 'a') ? ' (área pintada)' : ''}{areasBloqueadas.filter((k) => k[0] !== 'a').length ? ` (${areasBloqueadas.filter((k) => k[0] !== 'a').length} bloqueado(s))` : ''}</Text>
              </TouchableOpacity>
              <AreaEntregaMapa
                visivel={mapaAreaAberto}
                lat={latLoja}
                lng={lngLoja}
                aneis={tipoFrete === 'faixas'
                  ? faixas.map((f) => ({ km: parseFloat(String(f.ate_km).replace(',', '.')), rotulo: `${f.ate_km} km • R$ ${f.taxa || 0}` })).filter((a) => a.km > 0)
                  : [{ km: parseFloat(raioMaximoKm.replace(',', '.')) || 10, rotulo: `${raioMaximoKm} km (máx.)` }]}
                bloqueadas={areasBloqueadas}
                onFechar={() => setMapaAreaAberto(false)}
                onConfirmar={(lista) => { setAreasBloqueadas(lista); setMapaAreaAberto(false); }}
              />
              {!loja && (
                <View style={[s.rowBetween, { marginTop: 8 }]}>
                  <Text style={[s.txt, { flex: 1 }]}>Li e concordo com a forma de cobrança do SambaFood (inclui a mensalidade do plano Parceiro: vence no dia 10, paga por Pix gerado no app; após o vencimento, multa de 2% e juros de 1% ao mês, proporcional aos dias).</Text>
                  <Switch value={aceitouCobranca} onValueChange={setAceitouCobranca} />
                </View>
              )}
              <TouchableOpacity style={s.btnPrincipal} onPress={salvarLoja}>
                <Text style={s.txtBranco}>{loja ? 'Salvar Configurações' : 'Cadastrar Loja'}</Text>
              </TouchableOpacity>
            </View>

            <ContaLegal lojista antesDeSair={desligarAvisosLoja} />

            <TouchableOpacity style={s.btnSair} onPress={async () => { await desligarAvisosLoja(); await supabase.auth.signOut(); router.replace('/'); }}>
              <Text style={s.txtSair}>Sair da Conta</Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: cores.fundo },
  centro: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: cores.fundo },
  // Cabeçalho da loja
  topo: { backgroundColor: cores.superficie, borderBottomWidth: 1, borderBottomColor: cores.borda },
  topoInner: { flexDirection: 'row', alignItems: 'center', gap: espaco.md, paddingHorizontal: espaco.lg, paddingVertical: espaco.md, width: '100%', maxWidth: 860, alignSelf: 'center' },
  topoLogo: { width: 46, height: 46, borderRadius: raio.md, backgroundColor: cores.superficieAlt, borderWidth: 1, borderColor: cores.borda },
  topoLogoVazio: { backgroundColor: cores.primariaClara, justifyContent: 'center', alignItems: 'center', borderColor: cores.primariaClara },
  topoLogoLetra: { fontSize: fonte.tamanho.xl, fontWeight: fonte.peso.extra, color: cores.primaria },
  topoNome: { fontSize: fonte.tamanho.lg, fontWeight: fonte.peso.extra, color: cores.texto, letterSpacing: -0.2 },
  chipSituacao: { fontSize: fonte.tamanho.xs, fontWeight: fonte.peso.extra, paddingHorizontal: espaco.sm, paddingVertical: 3, borderRadius: raio.pill, overflow: 'hidden', letterSpacing: 0.2 },
  // Abas
  tabs: { backgroundColor: cores.superficie, borderBottomWidth: 1, borderBottomColor: cores.borda, ...sombras.suave, zIndex: 2 },
  tabsInner: { flexDirection: 'row', paddingHorizontal: espaco.xs, width: '100%', maxWidth: 860, alignSelf: 'center' },
  tab: { flex: 1, paddingTop: espaco.sm + 2, paddingBottom: espaco.sm, paddingHorizontal: 2, alignItems: 'center', gap: 3, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabAtiva: { borderBottomColor: cores.primaria },
  tabTxt: { fontWeight: fonte.peso.semi, color: cores.textoSuave, fontSize: fonte.tamanho.xs, textAlign: 'center' },
  tabTxtAtiva: { color: cores.primaria, fontWeight: fonte.peso.extra },
  bolha: { position: 'absolute', top: -6, right: -12, backgroundColor: cores.primaria, borderRadius: raio.pill, minWidth: 18, height: 18, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: cores.superficie },
  bolhaInline: { position: 'relative', top: 0, right: 0, marginLeft: espaco.xs + 2, borderWidth: 0 },
  bolhaTxt: { color: cores.branco, fontSize: fonte.tamanho.xs - 1, fontWeight: fonte.peso.extra },
  // Faixas e aviso de mensagem
  faixaPendente: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: espaco.sm, backgroundColor: cores.primaria, paddingVertical: espaco.sm + 2, paddingHorizontal: espaco.md },
  faixaPendenteTxt: { color: cores.branco, fontWeight: fonte.peso.negrito, textAlign: 'center', flexShrink: 1 },
  faixaSom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: espaco.sm, backgroundColor: cores.alertaClaro, paddingVertical: espaco.sm + 2, paddingHorizontal: espaco.md, borderBottomWidth: 1, borderBottomColor: '#FFE0B2' },
  faixaSomTxt: { color: cores.alerta, fontWeight: fonte.peso.negrito, textAlign: 'center', flexShrink: 1, fontSize: fonte.tamanho.sm },
  toast: { position: 'absolute', left: espaco.md, right: espaco.md, bottom: espaco.lg, zIndex: 20, flexDirection: 'row', alignItems: 'center', gap: espaco.md, backgroundColor: cores.escuro, borderRadius: raio.lg, paddingVertical: espaco.md, paddingHorizontal: espaco.lg, maxWidth: 560, alignSelf: 'center', ...sombras.forte },
  toastTitulo: { color: cores.branco, fontWeight: fonte.peso.extra, fontSize: fonte.tamanho.md },
  toastTxt: { color: '#D5D5DB', fontSize: fonte.tamanho.sm, marginTop: 2 },
  toastAbrir: { color: '#FF8A93', fontWeight: fonte.peso.extra, fontSize: fonte.tamanho.sm },
  // Conteúdo
  scroll: { padding: espaco.lg, paddingBottom: 48, width: '100%', maxWidth: 860, alignSelf: 'center' },
  aviso: { textAlign: 'center', marginTop: 40, color: cores.textoSuave, fontSize: fonte.tamanho.base, lineHeight: 22 },
  secao: { fontSize: fonte.tamanho.xl - 1, fontWeight: fonte.peso.extra, color: cores.texto, marginBottom: espaco.xs, letterSpacing: -0.2 },
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave },
  cardPendente: { borderColor: cores.primaria, borderLeftWidth: 5, backgroundColor: '#FFFBFB' },
  conversa: { flexDirection: 'row', alignItems: 'center', gap: espaco.md, paddingVertical: espaco.md },
  conversaNova: { borderColor: '#F7C6CA', backgroundColor: '#FFFBFB' },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: cores.superficieAlt, justifyContent: 'center', alignItems: 'center' },
  avatarLetra: { fontSize: fonte.tamanho.lg, fontWeight: fonte.peso.extra, color: cores.textoMedio },
  hora: { fontSize: fonte.tamanho.xs, color: cores.textoSuave, marginLeft: espaco.sm },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.extra, color: cores.texto, marginBottom: espaco.sm - 2 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: espaco.sm - 2 },
  rowGap: { flexDirection: 'row', flexWrap: 'wrap', gap: espaco.sm + 2, marginTop: espaco.sm, alignItems: 'center' },
  badge: { backgroundColor: cores.primariaClara, color: cores.primaria, paddingHorizontal: espaco.sm + 2, paddingVertical: 4, borderRadius: raio.pill, overflow: 'hidden', fontWeight: fonte.peso.extra, fontSize: fonte.tamanho.xs, letterSpacing: 0.4 },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, marginBottom: espaco.xs, lineHeight: 20 },
  verde: { color: cores.sucesso, fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.md, marginTop: espaco.xs },
  preco: { color: cores.texto, fontWeight: fonte.peso.extra, fontSize: fonte.tamanho.base + 1, marginTop: espaco.xs },
  saldo: { fontSize: fonte.tamanho.titulo, fontWeight: fonte.peso.extra, color: cores.texto, marginVertical: espaco.sm - 2 },
  boxItens: { backgroundColor: cores.superficieAlt, padding: espaco.md, borderRadius: raio.md, marginTop: espaco.sm },
  btnAcao: { flex: 1, minWidth: 120, backgroundColor: cores.primaria, paddingVertical: espaco.md + 1, paddingHorizontal: espaco.md, borderRadius: raio.pill, alignItems: 'center', ...sombras.suave },
  btnPeq: { paddingHorizontal: espaco.lg - 2, paddingVertical: espaco.sm + 1, borderRadius: raio.pill },
  btnChat: { flexDirection: 'row', alignItems: 'center', gap: espaco.xs + 2, paddingHorizontal: espaco.md, paddingVertical: espaco.sm - 1, borderRadius: raio.pill, borderWidth: 1.5, borderColor: '#FFCC80', backgroundColor: cores.alertaClaro },
  btnChatTxt: { color: cores.alerta, fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.sm },
  input: { backgroundColor: cores.superficieAlt, borderRadius: raio.md, paddingVertical: espaco.md + 1, paddingHorizontal: espaco.lg - 2, marginBottom: espaco.sm + 2, fontSize: fonte.tamanho.base, color: cores.texto, borderWidth: 1, borderColor: cores.borda },
  btnPrincipal: { backgroundColor: cores.primaria, paddingVertical: espaco.lg - 1, paddingHorizontal: espaco.lg, borderRadius: raio.pill, alignItems: 'center', marginTop: espaco.sm, ...sombras.suave },
  btnGps: { backgroundColor: cores.info, paddingVertical: espaco.md + 1, paddingHorizontal: espaco.lg, borderRadius: raio.pill, alignItems: 'center', marginTop: espaco.xs },
  btnTipo: { flex: 1, paddingVertical: espaco.md, paddingHorizontal: espaco.sm, borderRadius: raio.md, borderWidth: 1.5, borderColor: cores.borda, backgroundColor: cores.superficie, alignItems: 'center' },
  btnTipoAtivo: { backgroundColor: cores.primaria, borderColor: cores.primaria },
  txtBranco: { color: cores.branco, fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.md },
  txtEscuro: { color: cores.textoMedio, fontWeight: fonte.peso.negrito, fontSize: fonte.tamanho.md },
  btnSair: { padding: espaco.lg, alignItems: 'center' },
  txtSair: { color: cores.erro, fontWeight: fonte.peso.negrito },
  fotoForm: { width: 90, height: 90, borderRadius: raio.md },
  fotoVazia: { backgroundColor: cores.superficieAlt, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: cores.borda },
  fotoLista: { width: 64, height: 64, borderRadius: raio.md, marginRight: espaco.md, backgroundColor: cores.superficieAlt },
});
