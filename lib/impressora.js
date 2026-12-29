// Impressão do pedido (v36).
// - Android: impressora térmica Bluetooth (pareada no celular, SPP) com comandos ESC/POS, sem toque extra.
//   Usa react-native-bluetooth-classic (precisa de APK novo; no Expo Go e no navegador o módulo não existe e nada quebra).
// - Navegador: monta o cupom em HTML (58/80 mm) num iframe escondido e chama imprimir.
//   Com o Chrome aberto pelo atalho com --kiosk-printing, imprime direto na impressora padrão, sem janela.
// Cada pedido imprime sozinho uma vez só (ids guardados no aparelho); o botão "Imprimir" do card imprime de novo quando quiser.
import { Platform, PermissionsAndroid } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { textoAdicionais, textoPagEntrega } from './lojas';

const CHAVE_CFG = 'sambafood_impressora_cfg';
const CHAVE_IMPRESSOS = 'sambafood_impressora_impressos';
const MAX_IMPRESSOS = 300;

export const CFG_PADRAO = { endereco: null, nome: null, auto: false, largura: 58, copias: 1, fundo: false };

export async function lerConfigImpressora() {
  try {
    const t = await AsyncStorage.getItem(CHAVE_CFG);
    return { ...CFG_PADRAO, ...(t ? JSON.parse(t) : {}) };
  } catch (e) {
    return { ...CFG_PADRAO };
  }
}

export async function salvarConfigImpressora(cfg) {
  const novo = { ...CFG_PADRAO, ...cfg };
  await AsyncStorage.setItem(CHAVE_CFG, JSON.stringify(novo));
  return novo;
}

async function lerImpressos() {
  try { return JSON.parse((await AsyncStorage.getItem(CHAVE_IMPRESSOS)) || '[]'); } catch (e) { return []; }
}
async function marcarImpresso(id) {
  const lista = (await lerImpressos()).filter((x) => x !== id);
  lista.push(id);
  await AsyncStorage.setItem(CHAVE_IMPRESSOS, JSON.stringify(lista.slice(-MAX_IMPRESSOS)));
}

// ---------- Texto do cupom ----------
// Tira acentos e caracteres fora do ASCII (a página de código da impressora varia de modelo para modelo)
export function semAcento(t) {
  return String(t == null ? '' : t)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[ºª°]/g, '.').replace(/[–—]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\n]/g, '');
}

const dinheiro = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
const dois = (n) => String(n).padStart(2, '0');
const dataHora = (iso) => {
  const d = iso ? new Date(iso) : new Date();
  return dois(d.getDate()) + '/' + dois(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + dois(d.getHours()) + ':' + dois(d.getMinutes());
};
export const codigoPedido = (p) => '#' + String(p.id || '').slice(0, 6).toUpperCase();

function quebrar(texto, largura) {
  const linhas = [];
  String(texto).split('\n').forEach((parte) => {
    let resto = parte;
    while (resto.length > largura) {
      let corte = resto.lastIndexOf(' ', largura);
      if (corte <= 0) corte = largura;
      linhas.push(resto.slice(0, corte));
      resto = resto.slice(corte).replace(/^ /, '');
    }
    linhas.push(resto);
  });
  return linhas;
}
function colunas(esq, dir, largura) {
  const e = String(esq); const d = String(dir);
  const espaco = largura - e.length - d.length;
  if (espaco >= 1) return [e + ' '.repeat(espaco) + d];
  return [...quebrar(e, largura), ' '.repeat(Math.max(0, largura - d.length)) + d];
}

export function formaPagamento(p) {
  if (p.metodo_pagamento === 'pix_online') return 'Pix pelo app';
  if (p.metodo_pagamento === 'cartao_online') return 'Cartao pelo app';
  return textoPagEntrega(p);
}

// Monta o cupom em partes: { t: texto, negrito, grande, centro }
export function partesCupom(p, loja, largura = 58) {
  const L = largura >= 80 ? 48 : 32;
  const traco = '-'.repeat(L);
  const out = [];
  const add = (t, o = {}) => out.push({ t: semAcento(t), ...o });
  const linhas = (t, o) => quebrar(semAcento(t), o && o.grande ? Math.floor(L / 2) : L).forEach((x) => add(x, o));

  linhas(loja?.nome || 'SambaFood', { negrito: true, grande: true, centro: true });
  add('Pedido ' + codigoPedido(p), { negrito: true, grande: true, centro: true });
  add(dataHora(p.criado_em), { centro: true });
  add(traco);
  linhas('Cliente: ' + (p.perfis?.nome || 'Cliente'), { negrito: true });
  if (p.tipo_entrega === 'retirada') {
    add('RETIRADA NO LOCAL', { negrito: true });
  } else {
    add('ENTREGA', { negrito: true });
    linhas(p.endereco_entrega || '');
  }
  add(traco);
  (p.pedido_itens || []).forEach((i) => {
    const qtd = Number(i.quantidade || 1);
    colunas(semAcento(qtd + 'x ' + (i.nome_produto || 'Produto')), dinheiro(Number(i.preco_unitario || 0) * qtd), L).forEach((x) => add(x, { negrito: true }));
    if ((i.adicionais || []).length) quebrar(semAcento('  + ' + textoAdicionais(i.adicionais)), L).forEach((x) => add(x));
    if (i.observacao) quebrar(semAcento('  OBS: ' + i.observacao), L).forEach((x) => add(x, { negrito: true }));
  });
  add(traco);
  colunas('Subtotal', dinheiro(p.subtotal_produtos), L).forEach((x) => add(x));
  if (p.tipo_entrega !== 'retirada') colunas('Frete', dinheiro(p.valor_entrega), L).forEach((x) => add(x));
  if (Number(p.taxa_conveniencia) > 0) colunas('Taxa de servico', dinheiro(p.taxa_conveniencia), L).forEach((x) => add(x));
  if (Number(p.desconto_cupom) > 0) colunas('Desconto', '- ' + dinheiro(p.desconto_cupom), L).forEach((x) => add(x));
  colunas('TOTAL', dinheiro(p.total_cliente), L).forEach((x) => add(x, { negrito: true }));
  add(traco);
  linhas('Pagamento: ' + formaPagamento(p));
  add(p.metodo_pagamento === 'entrega' ? 'COBRAR NA ENTREGA' : 'PAGO ONLINE', { negrito: true, grande: true, centro: true });
  add(traco);
  add('SambaFood', { centro: true });
  return out;
}

export function textoCupom(p, loja, largura) {
  return partesCupom(p, loja, largura).map((x) => x.t).join('\n');
}

// ---------- ESC/POS ----------
function bytesEscPos(partes, copias = 1) {
  const b = [];
  const cmd = (...x) => b.push(...x);
  const txt = (s) => { for (let i = 0; i < s.length; i++) b.push(s.charCodeAt(i) & 0x7f); };
  for (let c = 0; c < Math.max(1, Math.min(5, copias)); c++) {
    cmd(0x1b, 0x40); // inicia
    cmd(0x1b, 0x74, 0x00); // página de código padrão (só ASCII é usado)
    partes.forEach((x) => {
      cmd(0x1b, 0x61, x.centro ? 1 : 0);
      cmd(0x1b, 0x45, x.negrito ? 1 : 0);
      cmd(0x1d, 0x21, x.grande ? 0x11 : 0x00);
      txt(x.t);
      cmd(0x0a);
    });
    cmd(0x1b, 0x45, 0, 0x1d, 0x21, 0, 0x1b, 0x61, 0);
    cmd(0x0a, 0x0a, 0x0a, 0x0a);
    cmd(0x1d, 0x56, 0x42, 0x00); // corte parcial (quem não tem guilhotina ignora)
  }
  return b;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]; const b = bytes[i + 1]; const c = bytes[i + 2];
    s += B64[a >> 2] + B64[((a & 3) << 4) | ((b || 0) >> 4)]
      + (b === undefined ? '=' : B64[((b & 15) << 2) | ((c || 0) >> 6)])
      + (c === undefined ? '=' : B64[c & 63]);
  }
  return s;
}

// ---------- Bluetooth (Android) ----------
let moduloBT;
function bt() {
  if (moduloBT !== undefined) return moduloBT;
  moduloBT = null;
  if (Platform.OS !== 'android') return null;
  try {
    // btModulo.native.js faz o require com try/catch; no navegador entra btModulo.js (null)
    const m = require('./btModulo');
    moduloBT = (m && m.default) || null;
  } catch (e) {
    moduloBT = null;
  }
  return moduloBT;
}

export const bluetoothDisponivel = () => !!bt();

async function pedirPermissoes() {
  if (Platform.OS !== 'android') return false;
  try {
    if (Platform.Version >= 31) {
      const r = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      ]);
      return r[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] === PermissionsAndroid.RESULTS.GRANTED;
    }
    return true;
  } catch (e) {
    return false;
  }
}

export async function listarPareadas() {
  const m = bt();
  if (!m) throw new Error('Impressão Bluetooth precisa do app instalado pelo APK novo.');
  if (!(await pedirPermissoes())) throw new Error('Permita o acesso a "Dispositivos próximos" nas configurações do Android.');
  const ligado = await m.isBluetoothEnabled();
  if (!ligado) {
    try { await m.requestBluetoothEnabled(); } catch (e) { throw new Error('Ligue o Bluetooth do celular.'); }
  }
  const lista = await m.getBondedDevices();
  return (lista || []).map((d) => ({ endereco: d.address, nome: d.name || d.address }));
}

async function enviarBluetooth(endereco, bytes) {
  const m = bt();
  if (!m) throw new Error('Impressão Bluetooth precisa do app instalado pelo APK novo.');
  if (!(await pedirPermissoes())) throw new Error('Sem permissão de Bluetooth.');
  let conectado = false;
  try { conectado = await m.isDeviceConnected(endereco); } catch (e) { conectado = false; }
  if (!conectado) await m.connectToDevice(endereco);
  const PEDACO = 512;
  for (let i = 0; i < bytes.length; i += PEDACO) {
    await m.writeToDevice(endereco, base64(bytes.slice(i, i + PEDACO)), 'base64');
  }
}

// ---------- Navegador ----------
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function htmlCupom(partes, largura = 58, copias = 1) {
  const mm = largura >= 80 ? 80 : 58;
  const corpo = partes.map((x) => '<div class="l' + (x.negrito ? ' b' : '') + (x.grande ? ' g' : '') + (x.centro ? ' c' : '') + '">' + (esc(x.t) || '&nbsp;') + '</div>').join('');
  let todas = '';
  for (let c = 0; c < Math.max(1, Math.min(5, copias)); c++) todas += '<div class="cupom">' + corpo + '</div>';
  return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Pedido</title><style>'
    + '@page{size:' + mm + 'mm auto;margin:0}'
    + 'html,body{margin:0;padding:0;background:#fff}'
    + 'body{width:' + (mm - 4) + 'mm;padding:2mm;font-family:"Courier New",monospace;font-size:' + (mm >= 80 ? 12 : 10.5) + 'px;color:#000}'
    + '.l{white-space:pre-wrap;word-break:break-word;line-height:1.25}.b{font-weight:bold}.g{font-size:1.5em}.c{text-align:center}'
    + '.cupom{page-break-after:always}.cupom:last-child{page-break-after:auto}'
    + '@media screen{body{display:none}}'
    + '</style></head><body>' + todas + '</body></html>';
}

function imprimirWeb(html) {
  if (typeof document === 'undefined') throw new Error('Impressão indisponível aqui.');
  const ifr = document.createElement('iframe');
  ifr.setAttribute('aria-hidden', 'true');
  ifr.style.position = 'fixed'; ifr.style.right = '0'; ifr.style.bottom = '0';
  ifr.style.width = '0'; ifr.style.height = '0'; ifr.style.border = '0';
  document.body.appendChild(ifr);
  const doc = ifr.contentWindow.document;
  doc.open(); doc.write(html); doc.close();
  setTimeout(() => {
    try { ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch (e) {}
    setTimeout(() => { try { document.body.removeChild(ifr); } catch (e) {} }, 60000);
  }, 300);
}

// ---------- Uso no painel ----------
export async function imprimirPedido(pedido, loja, cfgDada) {
  const cfg = cfgDada || (await lerConfigImpressora());
  const partes = partesCupom(pedido, loja, cfg.largura);
  if (Platform.OS === 'web') {
    imprimirWeb(htmlCupom(partes, cfg.largura, cfg.copias));
  } else {
    if (!cfg.endereco) throw new Error('Escolha a impressora em Loja > Impressora.');
    await enviarBluetooth(cfg.endereco, bytesEscPos(partes, cfg.copias));
  }
  if (pedido.id) await marcarImpresso(pedido.id);
}

// Chamado quando a loja aceita o pedido: imprime sozinho (se ligado) e uma vez só por pedido.
// Devolve null quando não precisou imprimir, true quando imprimiu, ou a mensagem de erro.
export async function imprimirAoAceitar(pedido, loja) {
  try {
    const cfg = await lerConfigImpressora();
    if (!cfg.auto) return null;
    if (Platform.OS !== 'web' && !cfg.endereco) return null;
    if ((await lerImpressos()).includes(pedido.id)) return null;
    await imprimirPedido(pedido, loja, cfg);
    return true;
  } catch (e) {
    return (e && e.message) || 'Não foi possível imprimir.';
  }
}

export async function imprimirTeste(loja, cfg) {
  const agora = new Date().toISOString();
  const exemplo = {
    id: 'teste0', criado_em: agora, perfis: { nome: 'Cliente Teste' }, tipo_entrega: 'entrega',
    endereco_entrega: 'Rua Exemplo, 123 - Centro', metodo_pagamento: 'entrega', pag_entrega_forma: 'dinheiro', troco_para: 50,
    pedido_itens: [
      { quantidade: 1, nome_produto: 'Pizza Grande', preco_unitario: 45, adicionais: [{ nome: 'Calabresa', grupo: 'Sabores' }, { nome: 'Frango com catupiry', grupo: 'Sabores' }], observacao: 'Sem cebola' },
      { quantidade: 2, nome_produto: 'Refrigerante lata', preco_unitario: 6, adicionais: [] },
    ],
    subtotal_produtos: 57, valor_entrega: 5, desconto_cupom: 0, taxa_conveniencia: 0, total_cliente: 62,
  };
  const partes = partesCupom(exemplo, loja, cfg.largura);
  if (Platform.OS === 'web') return imprimirWeb(htmlCupom(partes, cfg.largura, 1));
  if (!cfg.endereco) throw new Error('Escolha a impressora primeiro.');
  await enviarBluetooth(cfg.endereco, bytesEscPos(partes, 1));
}
