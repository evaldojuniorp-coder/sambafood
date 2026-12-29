// Impressão com o app minimizado (Android, v36).
// Um serviço em primeiro plano (aviso fixo "SambaFood imprimindo") mantém o app vivo em segundo plano.
// A cada 20 s busca os pedidos em preparo da loja e imprime os que ainda não saíram (uma vez só por pedido).
// Com o app fechado de vez (arrastado da lista de recentes) o Android encerra o serviço.
import { Platform } from 'react-native';
import { supabase } from './supabase';
import { lerConfigImpressora, salvarConfigImpressora, imprimirAoAceitar } from './impressora';

let notifee = null;
let Tipos = {};
try {
  const m = require('@notifee/react-native');
  notifee = m.default;
  Tipos = { importancia: m.AndroidImportance, servico: m.AndroidForegroundServiceType };
} catch (e) { notifee = null; }

const CANAL = 'sambafood-impressao';
const ID_AVISO = 'sambafood-impressao-fundo';
const INTERVALO = 20000;
let rodando = false;
let lojaAtual = null;
let pararServico = null;

export const fundoDisponivel = () => Platform.OS === 'android' && !!notifee;

async function verificarPedidos() {
  const lj = lojaAtual;
  if (!lj) return;
  const desde = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data } = await supabase.from('pedidos').select('*, pedido_itens(*), perfis(nome)')
    .eq('loja_id', lj.id).eq('status', 'preparo').gte('preparo_em', desde).order('criado_em', { ascending: true });
  for (const p of data || []) await imprimirAoAceitar(p, lj);
}

// Precisa ser registrado logo que o app abre (importado em app/_layout.js).
if (notifee && Platform.OS === 'android') {
  notifee.registerForegroundService(() => new Promise((resolve) => {
    pararServico = resolve;
    const passo = async () => {
      if (!rodando) return resolve();
      try { await verificarPedidos(); } catch (e) {}
      setTimeout(passo, INTERVALO);
    };
    passo();
  }));
}

export async function iniciarImpressaoFundo(loja) {
  if (!fundoDisponivel() || !loja) return false;
  lojaAtual = loja;
  if (rodando) return true;
  await notifee.requestPermission();
  await notifee.createChannel({ id: CANAL, name: 'Impressão de pedidos', importance: Tipos.importancia.LOW });
  rodando = true;
  await notifee.displayNotification({
    id: ID_AVISO,
    title: 'SambaFood imprimindo',
    body: 'Pedidos aceitos saem na impressora mesmo com o app minimizado.',
    android: {
      channelId: CANAL,
      asForegroundService: true,
      ongoing: true,
      pressAction: { id: 'default' },
      foregroundServiceTypes: [Tipos.servico.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE],
    },
  });
  return true;
}

export async function pararImpressaoFundo() {
  rodando = false;
  if (!notifee) return;
  try { await notifee.stopForegroundService(); } catch (e) {}
  if (pararServico) { pararServico(); pararServico = null; }
}

// Chamado quando o painel da loja abre: liga sozinho se a loja deixou ligado neste aparelho.
export async function ligarSeConfigurado(loja) {
  const cfg = await lerConfigImpressora();
  if (cfg.fundo && cfg.auto && cfg.endereco) return iniciarImpressaoFundo(loja);
  return false;
}

export async function definirFundo(ligado, loja) {
  const cfg = await salvarConfigImpressora({ ...(await lerConfigImpressora()), fundo: ligado });
  if (ligado && cfg.auto && cfg.endereco) await iniciarImpressaoFundo(loja);
  else await pararImpressaoFundo();
  return cfg;
}

// Alguns celulares (Xiaomi, Samsung, Motorola) matam apps em segundo plano: abre o ajuste de bateria.
export async function abrirAjusteBateria() {
  if (!notifee) return;
  try {
    if (await notifee.isBatteryOptimizationEnabled()) await notifee.openBatteryOptimizationSettings();
    else await notifee.openPowerManagerSettings();
  } catch (e) {}
}
