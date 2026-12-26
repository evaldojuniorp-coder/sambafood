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
import { tocarAlertaPedido, liberarSomWeb } from '../lib/somPedido';
import ChatPedido from '../components/ChatPedido';
import ComoFuncionaCobranca from '../components/ComoFuncionaCobranca';
import PlanoLoja from '../components/PlanoLoja';
import ExtratoLoja from '../components/ExtratoLoja';
import ContaLegal from '../components/ContaLegal';
import GruposOpcoes from '../components/GruposOpcoes';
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

export default function LojistaScreen() {
  const router = useRouter();
  const [aba, setAba] = useState('pedidos');
  const [carregando, setCarregando] = useState(true);
  const [userId, setUserId] = useState(null);
  const [loja, setLoja] = useState(null);

  const [nomeLoja, setNomeLoja] = useState('');
  const [chatPedido, setChatPedido] = useState(null); // pedido com a conversa aberta
  const [configApp, setConfigApp] = useState(null); // taxas do SambaFood (para explicar a cobrança)
  const [aceitouCobranca, setAceitouCobranca] = useState(false);
  const [planoCadastro, setPlanoCadastro] = useState('bairro');
  const [categoriasLoja, setCategoriasLoja] = useState([]);
  const [latLoja, setLatLoja] = useState(null);
  const [lngLoja, setLngLoja] = useState(null);
  const [aberta, setAberta] = useState(true);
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

  // Cupons da loja
  const [cupons, setCupons] = useState([]);
  const [cupCodigo, setCupCodigo] = useState('');
  const [cupDesconto, setCupDesconto] = useState('');
  const [cupMinimo, setCupMinimo] = useState('');
  const [cupVerba, setCupVerba] = useState('');

  // Contato: conversas com os clientes (pelo pedido)
  const [conversas, setConversas] = useState([]);
  const [conversaAberta, setConversaAberta] = useState(null);
  const [acertosLoja, setAcertosLoja] = useState([]);

  useEffect(() => { iniciar(); }, []);

  // ---- Pedidos esperando aceite: contador, som e relógio do prazo ----
  const pendentes = pedidos.filter((p) => p.status === 'pendente');
  const [agora, setAgora] = useState(Date.now());
  const vistos = useRef(null);
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 15000);
    // Navegador só toca som depois de um toque na tela
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pointerdown', liberarSomWeb);
    return () => {
      clearInterval(t);
      if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('pointerdown', liberarSomWeb);
    };
  }, []);
  useEffect(() => {
    const ids = pendentes.map((p) => p.id);
    if (vistos.current === null) { vistos.current = new Set(ids); return; } // primeira carga: sem som
    const novos = ids.filter((id) => !vistos.current.has(id));
    vistos.current = new Set(ids);
    // No celular o aviso do servidor já toca na chegada; na web, toca aqui
    if (novos.length && Platform.OS === 'web') tocarAlertaPedido(ids.length);
  }, [pedidos]);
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
  async function trocarMotoboy(p) {
    const ok = await confirmar('Trocar o motoboy?', 'O link do motoboy atual para de funcionar e você manda o pedido para outro pelo WhatsApp.', 'Trocar');
    if (!ok) return;
    const { data: token, error } = await supabase.rpc('trocar_entregador', { p_pedido: p.id });
    if (error || !token) return avisar('Não deu para trocar', error?.message || 'Tente de novo.');
    carregarPedidos(loja.id);
    if (p.status === 'saiu_entrega') enviarParaMotoboy({ ...p, token_entregador: token });
    else avisar('Motoboy trocado', 'Quando o pedido sair, toque em "📲 Motoboy" para mandar ao novo motoboy.');
  }

  async function iniciar() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return router.replace('/');
    setUserId(user.id);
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
      carregarProdutos(data.id);
      carregarPedidos(data.id);
      carregarCupons(data.id);
      carregarConversas(data.id);
      escutarPedidos(data.id, uid);
      registrarAvisosLoja();
    } else {
      setAba('config');
    }
  }

  function escutarPedidos(lojaId, uid) {
    supabase.channel(`pedidos-loja-${Date.now()}`).on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pedidos', filter: `loja_id=eq.${lojaId}` },
      () => { carregarPedidos(lojaId); carregarLoja(uid); }
    ).on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'mensagens_pedido' },
      (ev) => {
        const quem = ev.new?.autor_tipo;
        carregarConversas(lojaId);
        if (quem && quem !== 'loja') avisar(quem === 'entregador' ? '💬 Mensagem do motoboy' : '💬 Mensagem do cliente', ev.new.texto || '');
      }
    ).subscribe();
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
      return { ...p, ultima, responder: !!ultima && ultima.autor_tipo !== 'loja', quando: ultima ? ultima.criado_em : p.criado_em };
    });
    lista.sort((a, b) => Number(!!b.ultima) - Number(!!a.ultima) || new Date(b.quando) - new Date(a.quando));
    setConversas(lista);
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

  async function carregarPedidos(lojaId) {
    const { data } = await supabase.from('pedidos').select('*, pedido_itens(*), perfis(nome)').eq('loja_id', lojaId).neq('status', 'aguardando_pagamento').neq('status', 'cancelado').order('criado_em', { ascending: false });
    if (data) setPedidos(data);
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
    const dados = {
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
      ? `💰 *COBRAR DO CLIENTE: R$ ${Number(p.total_cliente).toFixed(2)}*\n${textoPagEntrega(p)}${['credito', 'debito', 'vale'].includes(p.pag_entrega_forma) ? ' (levar a maquininha)' : ''}`
      : '✅ *JÁ PAGO NO APP* — não cobrar nada';
    const msg = [
      `🛵 *ENTREGA — ${loja.nome}*`,
      `🧾 Pedido *#${p.id.slice(0, 6).toUpperCase()}*`,
      '',
      `👤 Cliente: *${p.perfis?.nome || '—'}*`,
      `📍 Endereço: ${p.endereco_entrega}`,
      `🗺️ Rota no mapa: ${rota}`,
      '',
      '📦 *Itens (confira antes de sair):*',
      itens || '—',
      '',
      pagamento,
      '',
      'Na entrega, confirme o nome do cliente e o número do pedido.',
      `📡 Rastreio ao vivo e mensagens para o cliente: ${rastreio}`,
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

  
  if (carregando) return <View style={s.centro}><ActivityIndicator size="large" color="#EA1D2C" /></View>;

  return (
    <View style={s.container}>
      <View style={s.tabs}>
        {['pedidos', 'extrato', 'cardapio', 'cupons', 'contato', 'config'].map((t) => (
          <TouchableOpacity key={t} style={[s.tab, aba === t && s.tabAtiva]} onPress={() => { setAba(t); setConversaAberta(null); setChatPedido(null); if (t === 'contato' && loja) carregarConversas(loja.id); }}>
            {t === 'pedidos' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={[s.tabTxt, aba === t && s.tabTxtAtiva]}>Pedidos</Text>
                {pendentes.length > 0 && <View style={s.bolha}><Text style={s.bolhaTxt}>{pendentes.length}</Text></View>}
              </View>
            ) : (
            <Text style={[s.tabTxt, aba === t && s.tabTxtAtiva]}>
              {{ pedidos: 'Pedidos', extrato: 'Extrato', cardapio: 'Cardápio', cupons: 'Cupons', contato: `Contato${conversas.filter((c) => c.responder).length ? ` (${conversas.filter((c) => c.responder).length})` : ''}`, config: 'Loja' }[t]}
            </Text>
            )}
          </TouchableOpacity>
        ))}
      </View>
      {pendentes.length > 0 && (aba !== 'pedidos' || chatPedido) && (
        <TouchableOpacity style={s.faixaPendente} onPress={() => { setAba('pedidos'); setChatPedido(null); setConversaAberta(null); }}>
          <Text style={s.faixaPendenteTxt}>🔔 {pendentes.length === 1 ? '1 pedido esperando aceite' : `${pendentes.length} pedidos esperando aceite`}. Toque para ver.</Text>
        </TouchableOpacity>
      )}

      <ScrollView contentContainerStyle={s.scroll}>
        {aba === 'pedidos' && chatPedido && (
          <ChatPedido
            pedidoId={chatPedido.id}
            quem="loja"
            titulo={`Conversa • Pedido #${chatPedido.id.slice(0, 6).toUpperCase()} • ${chatPedido.perfis?.nome || 'Cliente'}`}
            onVoltar={() => setChatPedido(null)}
          />
        )}
        {aba === 'pedidos' && !chatPedido && loja && <OcorrenciasLoja loja={loja} />}
        {aba === 'pedidos' && !chatPedido && loja && (
          <View style={s.card}>
            <Text style={s.titulo}>🕒 Movimento agora</Text>
            {pausadaAte ? (
              <View style={[s.boxItens, { backgroundColor: '#FFF3E0', marginTop: 6 }]}>
                <Text style={[s.txt, { fontWeight: 'bold', color: '#E65100', marginTop: 0 }]}>⏸️ Pausada até {String(pausadaAte.getHours()).padStart(2, '0')}:{String(pausadaAte.getMinutes()).padStart(2, '0')}. Clientes não conseguem pedir agora.</Text>
                <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#2E7D32', marginTop: 8 }]} onPress={() => pausar(0)}>
                  <Text style={s.txtBranco}>▶️ Voltar a receber pedidos</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={{ marginTop: 6 }}>
                <Text style={s.txt}>Cozinha cheia? Pause os pedidos novos (volta sozinho):</Text>
                <View style={s.rowGap}>
                  {PAUSAS.map(([m, rotulo]) => (
                    <TouchableOpacity key={m} style={[s.btnTipo, { borderColor: '#E65100' }]} onPress={() => pausar(m)}>
                      <Text style={[s.txtEscuro, { color: '#E65100' }]}>⏸️ {rotulo}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}
            <Text style={s.txt}>Preparo: {loja.tempo_preparo_min ?? 30} min{loja.tempo_extra_min ? ` + ${loja.tempo_extra_min} min (cheio)` : ''}. O cliente vê o tempo atualizado na hora.</Text>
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
            <View key={p.id} style={s.card}>
              <View style={s.rowBetween}>
                <Text style={s.titulo}>Pedido #{p.id.slice(0, 6).toUpperCase()}</Text>
                <Text style={s.badge}>{p.status.toUpperCase()}</Text>
              </View>
              {p.status === 'pendente' && (
                <Text style={[s.txt, { fontWeight: 'bold', color: '#C62828' }]}>
                  ⏰ {minutosRestantes(p) > 0 ? `Aceite em até ${minutosRestantes(p)} min ou o pedido cancela sozinho.` : 'Prazo de aceite acabando. Aceite agora.'}
                </Text>
              )}
              <Text style={s.txt}>👤 {p.perfis?.nome}</Text>
              <View style={s.rowGap}>
                <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#F57C00' }]} onPress={() => setChatPedido(p)}>
                  <Text style={s.txtBranco}>💬 Mensagem ao cliente</Text>
                </TouchableOpacity>
              </View>
              {p.tipo_entrega === 'retirada'
                ? <Text style={[s.txt, { fontWeight: 'bold', color: '#1E88E5' }]}>🏃 CLIENTE VEM BUSCAR NA LOJA</Text>
                : <Text style={s.txt}>📍 {p.endereco_entrega}</Text>}
              <Text style={s.txt}>💳 {p.metodo_pagamento === 'entrega' ? (p.tipo_entrega === 'retirada' ? 'Paga na Retirada' : 'Na Entrega') : 'Pago Online'} | Total: R$ {Number(p.total_cliente).toFixed(2)}</Text>
              {p.metodo_pagamento === 'entrega' && <Text style={[s.txt, { fontWeight: 'bold' }]}>➡️ {textoPagEntrega(p)}</Text>}
              <Text style={s.verde}>✅ Seu ganho líquido: R$ {Number(p.repasse_lojista).toFixed(2)}</Text>
              {p.nota ? <Text style={s.txt}>Nota do cliente: {'⭐'.repeat(p.nota)}{p.comentario_nota ? ` — "${p.comentario_nota}"` : ''}</Text> : null}
              <View style={s.boxItens}>
                {p.pedido_itens?.map((i) => (
                  <View key={i.id}>
                    <Text style={s.txt}>{i.quantidade}x {i.nome_produto} (R$ {Number(i.preco_unitario).toFixed(2)})</Text>
                    {(i.adicionais || []).length > 0 && <Text style={[s.txt, { marginTop: 0 }]}>   + {textoAdicionais(i.adicionais)}</Text>}
                    {i.observacao ? <Text style={[s.txt, { marginTop: 0, fontWeight: 'bold', color: '#C62828' }]}>   📝 {i.observacao}</Text> : null}
                  </View>
                ))}
              </View>
              {recusando === p.id && (
                <View style={[s.boxItens, { marginTop: 8 }]}>
                  <Text style={[s.txt, { fontWeight: 'bold' }]}>Por que vai {p.status === 'pendente' ? 'recusar' : 'cancelar'}?{p.pago_online ? ' O cliente recebe o dinheiro de volta.' : ''}</Text>
                  {(p.status === 'saiu_entrega' ? MOTIVOS_EM_ROTA : MOTIVOS_RECUSA).map((m) => (
                    <TouchableOpacity key={m} style={[s.btnPeq, { backgroundColor: '#C62828', marginTop: 6 }]} onPress={() => recusarPedido(p, m)} disabled={!!enviandoRecusa}>
                      <Text style={s.txtBranco}>{enviandoRecusa === p.id ? 'Cancelando...' : m}</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity style={{ padding: 8, alignItems: 'center' }} onPress={() => setRecusando(null)}>
                    <Text style={{ color: '#555', fontWeight: 'bold' }}>Voltar</Text>
                  </TouchableOpacity>
                </View>
              )}
              <View style={s.rowGap}>
                {['pendente', 'preparo', 'saiu_entrega'].includes(p.status) && recusando !== p.id && (
                  <TouchableOpacity style={[s.btnAcao, { backgroundColor: '#757575' }]} onPress={() => setRecusando(p.id)}>
                    <Text style={s.txtBranco}>{p.status === 'pendente' ? 'Recusar' : 'Cancelar'}</Text>
                  </TouchableOpacity>
                )}
                {p.status === 'pendente' && (
                  <TouchableOpacity style={s.btnAcao} onPress={() => supabase.from('pedidos').update({ status: 'preparo' }).eq('id', p.id).then(() => carregarPedidos(loja.id))}>
                    <Text style={s.txtBranco}>Aceitar Pedido</Text>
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
                        <Text style={s.txtBranco}>📲 Motoboy</Text>
                      </TouchableOpacity>
                    )}
                    {p.tipo_entrega !== 'retirada' && (
                      <TouchableOpacity style={[s.btnAcao, { backgroundColor: '#6D4C41' }]} onPress={() => trocarMotoboy(p)}>
                        <Text style={s.txtBranco}>🔄 Trocar motoboy</Text>
                      </TouchableOpacity>
                    )}
                    {p.tipo_entrega === 'retirada' ? (
                      <TouchableOpacity style={[s.btnAcao, { backgroundColor: '#1E88E5' }]} onPress={() => supabase.from('pedidos').update({ status: 'entregue' }).eq('id', p.id).then(() => { carregarPedidos(loja.id); carregarLoja(userId); })}>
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
                <Text style={s.titulo}>🎟️ Criar cupom da sua loja</Text>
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
                    <Text style={[s.badge, !c.ativo && { backgroundColor: '#EEE', color: '#777' }]}>{c.ativo ? 'ATIVO' : 'ENCERRADO'}</Text>
                  </View>
                  <Text style={s.txt}>Pedido mínimo R$ {Number(c.pedido_minimo).toFixed(2)} • Usado R$ {Number(c.verba_utilizada).toFixed(2)} de R$ {Number(c.limite_verba).toFixed(2)}</Text>
                  {c.ativo && (
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#C62828', alignSelf: 'flex-start', marginTop: 6 }]} onPress={() => encerrarCupom(c)}>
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
            fechado={conversaAberta.status === 'cancelado'}
          />
        )}
        {aba === 'contato' && !conversaAberta && (
          !loja ? <Text style={s.aviso}>Cadastre sua loja primeiro.</Text> : (
            <>
              <Text style={s.txt}>Converse com seus clientes pelo app. Toque em um pedido para abrir a conversa.</Text>
              {conversas.length === 0 ? <Text style={s.aviso}>Nenhum pedido ainda.</Text> :
                conversas.map((c) => (
                  <TouchableOpacity key={c.id} style={s.card} onPress={() => setConversaAberta(c)}>
                    <View style={s.rowBetween}>
                      <Text style={s.titulo}>👤 {c.perfis?.nome || 'Cliente'}</Text>
                      {c.responder ? <Text style={s.badge}>RESPONDER</Text> : null}
                    </View>
                    <Text style={s.txt}>Pedido #{c.id.slice(0, 6).toUpperCase()} • {new Date(c.quando).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</Text>
                    <Text style={s.txt} numberOfLines={2}>
                      {c.ultima
                        ? `${c.ultima.autor_tipo === 'loja' ? 'Você' : c.ultima.autor_tipo === 'entregador' ? 'Motoboy' : 'Cliente'}: ${c.ultima.texto}`
                        : 'Sem mensagens. Toque para falar com o cliente.'}
                    </Text>
                  </TouchableOpacity>
                ))}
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
                      style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: prodCategoria === st ? '#EA1D2C' : '#CCC', backgroundColor: prodCategoria === st ? '#EA1D2C' : '#FFF' }}>
                      <Text style={{ color: prodCategoria === st ? '#FFF' : '#333', fontWeight: '600' }}>{st}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
                <View style={[s.rowGap, { alignItems: 'center', marginBottom: 8 }]}>
                  {prodImagem ? <Image source={{ uri: prodImagem }} style={s.fotoForm} /> : <View style={[s.fotoForm, s.fotoVazia]}><Text style={s.txt}>Sem foto</Text></View>}
                  <View style={{ flex: 1, gap: 8 }}>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#1E88E5', alignItems: 'center' }]} onPress={() => escolherImagem()}>
                      <Text style={s.txtBranco}>{prodImagem ? '🖼️ Trocar Foto' : '🖼️ Adicionar Foto'}</Text>
                    </TouchableOpacity>
                    {prodImagem && (
                      <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#999', alignItems: 'center' }]} onPress={() => setProdImagem(null)}>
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
                      <Text style={{ fontSize: 11, fontWeight: 'bold', color: prod.disponivel ? '#2E7D32' : '#C62828' }}>{prod.disponivel ? 'Disponível' : 'ESGOTADO'}</Text>
                    </View>
                  </View>
                  <View style={s.rowGap}>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#555' }]} onPress={() => { setEditandoId(prod.id); setProdNome(prod.nome); setProdDesc(prod.descricao || ''); setProdPreco(String(prod.preco)); setProdCategoria(prod.categoria || 'Geral'); setProdImagem(prod.imagem_url || null); }}>
                      <Text style={s.txtBranco}>Editar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#C62828' }]} onPress={() => supabase.from('produtos').delete().eq('id', prod.id).then(() => carregarProdutos(loja.id))}>
                      <Text style={s.txtBranco}>Excluir</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#F57C00' }]} onPress={() => { setProdAdicionaisAberto(prodAdicionaisAberto === prod.id ? null : prod.id); setAddNome(''); setAddPreco(''); }}>
                      <Text style={s.txtBranco}>Adicionais ({(adicionais[prod.id] || []).length})</Text>
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#6A1B9A', marginTop: 8, alignSelf: 'flex-start' }]} onPress={() => setProdOpcoesAberto(prodOpcoesAberto === prod.id ? null : prod.id)}>
                    <Text style={s.txtBranco}>⚙️ Opções do produto (escolhas, acompanhamentos, tamanhos)</Text>
                  </TouchableOpacity>
                  {prodOpcoesAberto === prod.id && <GruposOpcoes produto={prod} lojaId={loja.id} onMudou={() => carregarProdutos(loja.id)} />}
                  {prodAdicionaisAberto === prod.id && (
                    <View style={s.boxItens}>
                      {(adicionais[prod.id] || []).map((a) => (
                        <View key={a.id} style={[s.rowBetween, { alignItems: 'center', marginBottom: 6 }]}>
                          <Text style={[s.txt, { flex: 1, marginTop: 0 }]}>{a.nome} — + R$ {Number(a.preco).toFixed(2)}</Text>
                          <TouchableOpacity onPress={() => excluirAdicional(a.id)}><Text style={{ color: '#C62828', fontWeight: 'bold' }}>Remover</Text></TouchableOpacity>
                        </View>
                      ))}
                      <TextInput style={s.input} placeholder="Nome (ex.: Mais carne)" value={addNome} onChangeText={setAddNome} />
                      <TextInput style={s.input} placeholder="Preço (ex.: 5,00)" keyboardType="decimal-pad" value={addPreco} onChangeText={setAddPreco} />
                      <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#2E7D32' }]} onPress={() => salvarAdicional(prod.id)}>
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
            {loja && (
              <View style={[s.card, { borderLeftWidth: 5, borderLeftColor: Number(loja.saldo_carteira) < 0 ? '#C62828' : '#2E7D32' }]}>
                <Text style={s.titulo}>
                  {Number(loja.saldo_carteira) < 0
                    ? '💰 A pagar ao SambaFood (pendente)'
                    : Number(loja.saldo_carteira) > 0
                    ? '💰 A receber do SambaFood (pendente)'
                    : '💰 Acerto com o SambaFood'}
                </Text>
                <Text style={s.saldo}>R$ {Math.abs(Number(loja.saldo_carteira) || 0).toFixed(2)}</Text>
                <Text style={s.txt}>
                  {Number(loja.saldo_carteira) < 0
                    ? 'Comissão dos pedidos pagos na entrega e mensalidade do plano Parceiro.'
                    : Number(loja.saldo_carteira) > 0
                    ? 'Cupons do SambaFood usados nos seus pedidos.'
                    : 'Tudo acertado.'}
                </Text>
                {Number(loja.saldo_carteira) < 0 && (
                  <Text style={[s.txt, { marginTop: 6, fontWeight: 'bold', color: '#333' }]}>
                    Não precisa fazer nada: esse valor é abatido sozinho nas suas próximas vendas pelo app (Pix ou cartão), até {String(Number(configApp?.abatimento_divida_perc ?? 30)).replace('.', ',')}% do que você recebe em cada venda. Só sai o que você deve. Se preferir, acerte tudo de uma vez por Pix.
                  </Text>
                )}
                <Text style={[s.txt, { marginTop: 6 }]}>
                  O acerto por Pix já desconta uma coisa da outra: paga-se só a diferença.
                </Text>
                <Text style={[s.txt, { marginTop: 6 }]}>
                  Vendas pagas pelo app (Pix ou cartão) caem na hora na sua conta Mercado Pago.
                </Text>
                {acertosLoja.length > 0 && (
                  <View style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#eee' }}>
                    <Text style={[s.txt, { fontWeight: 'bold', color: '#222' }]}>Últimos acertos</Text>
                    {acertosLoja.map((a) => (
                      <Text key={a.criado_em} style={s.txt}>
                        {dataBR(a.criado_em)} • {Number(a.valor) >= 0 ? `recebido R$ ${fmt(Math.abs(Number(a.valor)))}` : `pago R$ ${fmt(Math.abs(Number(a.valor)))}`}
                      </Text>
                    ))}
                  </View>
                )}
              </View>
            )}

            {loja && <PlanoLoja loja={loja} onAtualizar={() => carregarLoja(userId)} />}

            {loja && (
              <View style={[s.card, { borderLeftWidth: 5, borderLeftColor: '#EA1D2C' }]}>
                <Text style={s.titulo}>🔗 Link da sua loja</Text>
                <Text style={s.txt}>Mande no WhatsApp, no Instagram e no status. Quem toca abre o SambaFood direto no seu cardápio.</Text>
                <Text selectable style={[s.txt, { marginTop: 8, color: '#1E88E5', fontWeight: 'bold' }]}>{linkDaLoja(loja.id)}</Text>
                <View style={[s.rowGap, { marginTop: 10 }]}>
                  <TouchableOpacity style={[s.btnPeq, { flex: 1, alignItems: 'center', paddingVertical: 12, backgroundColor: '#25D366' }]} onPress={() => compartilhar(`Peça na ${loja.nome} pelo SambaFood: ${linkDaLoja(loja.id)}`)}>
                    <Text style={s.txtBranco}>📤 Compartilhar link</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.btnPeq, { flex: 1, alignItems: 'center', paddingVertical: 12, backgroundColor: '#333' }]} onPress={() => { copiar(linkDaLoja(loja.id)); avisar('Link copiado!', 'Cole no WhatsApp, no Instagram ou onde quiser.'); }}>
                    <Text style={s.txtBranco}>📋 Copiar link</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <ComoFuncionaCobranca abertoInicial={!loja} />

            {!loja && <PlanoLoja escolhido={planoCadastro} onEscolher={setPlanoCadastro} />}

            <View style={s.card}>
              <Text style={s.titulo}>🏪 Dados da Loja</Text>
              {loja ? (
                <View style={{ backgroundColor: '#F7F7F7', borderRadius: 8, padding: 10, marginBottom: 12 }}>
                  <View style={s.rowBetween}>
                    <Text style={[s.txt, { fontWeight: 'bold', flex: 1 }]}>🛵 Oferecer entrega</Text>
                    <Switch value={aceitaEntrega} onValueChange={(v) => mudarAtendimento('entrega', v)} />
                  </View>
                  <View style={s.rowBetween}>
                    <Text style={[s.txt, { fontWeight: 'bold', flex: 1 }]}>🏃 Oferecer retirada</Text>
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
                const chip = (ativo) => ({ paddingVertical: 6, paddingHorizontal: 10, borderRadius: 16, borderWidth: 1, borderColor: '#EA1D2C', backgroundColor: ativo ? '#EA1D2C' : '#FFF', marginRight: 6, marginBottom: 6 });
                const cor = (ativo) => ({ color: ativo ? '#FFF' : '#EA1D2C', fontSize: 13 });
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
                  <View style={{ backgroundColor: '#F7F7F7', borderRadius: 8, padding: 10, marginBottom: 12 }}>
                    <Text style={[s.txt, { fontWeight: 'bold' }]}>💰 Pagamento na entrega/retirada</Text>
                    <Text style={[s.txt, { fontSize: 12 }]}>O cliente só vê o que você marcar. Toque em Salvar depois de mudar.</Text>
                    {grupo('Formas aceitas', FORMAS_ENTREGA, formasEntrega, setFormasEntrega, (f) => `${f.icone} ${f.label}`)}
                    {(formasEntrega.includes('credito') || formasEntrega.includes('debito')) && grupo('Bandeiras da maquininha', BANDEIRAS_CARTAO, bandeirasCartao, setBandeirasCartao)}
                    {grupo('Vale-refeição aceito', VALES_REFEICAO, valesAceitos, setValesAceitos)}
                  </View>
                );
              })()}
              {loja ? (
                <View style={[s.rowBetween, { marginBottom: 12 }]}>
                  {logoLoja ? <Image source={{ uri: logoLoja }} style={{ width: 72, height: 72, borderRadius: 36 }} /> : <View style={[{ width: 72, height: 72, borderRadius: 36 }, s.fotoVazia]}><Text style={s.txt}>Sem logo</Text></View>}
                  <TouchableOpacity style={[s.btnPeq, { backgroundColor: '#1E88E5', flex: 1, marginLeft: 12, alignItems: 'center' }]} onPress={() => escolherImagem(setLogoLoja)}>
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
                  <Text style={s.txt}>Loja Aberta:</Text>
                  <Switch value={aberta} onValueChange={setAberta} />
                </View>
              )}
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
                      style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: sel ? '#EA1D2C' : '#CCC', backgroundColor: sel ? '#EA1D2C' : '#FFF' }}>
                      <Text style={{ color: sel ? '#FFF' : '#333', fontWeight: '600' }}>{iconeCategoria(c)} {c}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <Text style={[s.txt, { marginTop: 4 }]}>Sua loja aparece em cada categoria escolhida na tela inicial do cliente.</Text>
              <TouchableOpacity style={s.btnGps} onPress={capturarGpsLoja}>
                <Text style={s.txtBranco}>{latLoja ? '📍 GPS Salvo (Atualizar)' : '📍 Marcar GPS da Loja'}</Text>
              </TouchableOpacity>

              {loja && (
                <TouchableOpacity
                  style={[s.btnGps, { backgroundColor: loja.mp_conectado ? '#2E7D32' : '#009EE3', marginTop: 8 }]}
                  onPress={conectarMercadoPago}
                >
                  <Text style={s.txtBranco}>
                    {loja.mp_conectado ? '✅ Mercado Pago Conectado' : '💳 Conectar Conta Mercado Pago'}
                  </Text>
                </TouchableOpacity>
              )}
              {loja && !loja.mp_conectado && (
                <Text style={[s.txt, { marginTop: 6 }]}>Conecte sua conta Mercado Pago para receber os pagamentos online direto na sua conta. Sem ela, sua loja pode não aparecer para os clientes.</Text>
              )}
              {loja && !loja.ativa && (
                <Text style={[s.txt, { marginTop: 6, color: '#C62828', fontWeight: 'bold' }]}>⚠️ Sua loja foi retirada do app pelo SambaFood. Fale com sambafood.app@gmail.com.</Text>
              )}
              {loja && loja.entrega_bloqueada && (
                <Text style={[s.txt, { marginTop: 6, color: '#C62828', fontWeight: 'bold' }]}>⚠️ Pagamento na entrega bloqueado até o acerto com o SambaFood. Você continua recebendo pedidos pagos pelo app.</Text>
              )}
            </View>


            <View style={s.card}>
              <Text style={s.titulo}>🛵 Entrega (o valor é todo seu)</Text>
              <Text style={s.txt}>Nos pedidos pagos pelo app, o Mercado Pago desconta a taxa dele sobre o valor da entrega.</Text>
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
              {!loja && (
                <View style={[s.rowBetween, { marginTop: 8 }]}>
                  <Text style={[s.txt, { flex: 1 }]}>Li e concordo com a forma de cobrança do SambaFood.</Text>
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
  container: { flex: 1, backgroundColor: '#F5F5F5' },
  centro: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  tabs: { flexDirection: 'row', backgroundColor: '#FFF', elevation: 2 },
  tab: { flex: 1, paddingVertical: 14, paddingHorizontal: 2, alignItems: 'center', borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabAtiva: { borderBottomColor: '#EA1D2C' },
  bolha: { backgroundColor: '#EA1D2C', borderRadius: 10, minWidth: 18, height: 18, paddingHorizontal: 5, marginLeft: 4, alignItems: 'center', justifyContent: 'center' },
  bolhaTxt: { color: '#FFF', fontSize: 11, fontWeight: 'bold' },
  faixaPendente: { backgroundColor: '#EA1D2C', paddingVertical: 10, paddingHorizontal: 12 },
  faixaPendenteTxt: { color: '#FFF', fontWeight: 'bold', textAlign: 'center' },
  tabTxt: { fontWeight: '600', color: '#666', fontSize: 11, textAlign: 'center' },
  tabTxtAtiva: { color: '#EA1D2C', fontWeight: 'bold' },
  scroll: { padding: 16, paddingBottom: 40 },
  aviso: { textAlign: 'center', marginTop: 40, color: '#666', fontSize: 16 },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 16, marginBottom: 14, elevation: 2 },
  titulo: { fontSize: 17, fontWeight: 'bold', color: '#222', marginBottom: 6 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  rowGap: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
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
  fotoForm: { width: 90, height: 90, borderRadius: 10 },
  fotoVazia: { backgroundColor: '#EEE', justifyContent: 'center', alignItems: 'center' },
  fotoLista: { width: 64, height: 64, borderRadius: 8, marginRight: 12 },
});
