// Extrato da loja em PDF: celular via expo-print + expo-sharing; navegador abre a página e chama imprimir (salvar como PDF).
import { Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { avisar } from './avisar';

const fmt = (v) => Number(v || 0).toFixed(2).replace('.', ',');
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dataBR = (iso) => {
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const diaBR = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

// Cupom do "Indique um vizinho" (código VIZ..., pago pelo SambaFood) vira crédito para a loja
export const creditoVizinho = (p) => (p.cupom_pago_por === 'app' && String(p.cupom_codigo || '').toUpperCase().startsWith('VIZ') ? Number(p.desconto_cupom || 0) : 0);

export function linhasExtrato(pedidos) {
  const linhas = [];
  pedidos.forEach((p) => {
    const valor = Number(p.total_cliente || 0);
    const cred = creditoVizinho(p);
    const liquido = Number(p.repasse_lojista || 0);
    const taxa = Math.max(0, valor + cred - liquido);
    linhas.push({ data: dataBR(p.criado_em), pedido: '#' + p.id.slice(0, 6).toUpperCase(), desc: p.metodo_pagamento === 'entrega' ? 'Pago na loja/entrega' : 'Pago online', valor, taxa, liquido: liquido - cred });
    if (cred > 0) linhas.push({ data: dataBR(p.criado_em), pedido: '#' + p.id.slice(0, 6).toUpperCase(), desc: 'Crédito Indique um vizinho', valor: cred, taxa: 0, liquido: cred, credito: true });
  });
  return linhas;
}

export function htmlExtrato({ loja, nomePeriodo, ini, fim, pedidos }) {
  const linhas = linhasExtrato(pedidos);
  const tot = linhas.reduce((t, l) => ({ valor: t.valor + l.valor, taxa: t.taxa + l.taxa, liquido: t.liquido + l.liquido }), { valor: 0, taxa: 0, liquido: 0 });
  const fimIncl = new Date(fim); fimIncl.setDate(fimIncl.getDate() - 1);
  const corpo = linhas.length ? linhas.map((l) => `<tr${l.credito ? ' class="cred"' : ''}><td>${esc(l.data)}</td><td>${esc(l.pedido)}<br><small>${esc(l.desc)}</small></td><td>R$ ${fmt(l.valor)}</td><td>R$ ${fmt(l.taxa)}</td><td>R$ ${fmt(l.liquido)}</td></tr>`).join('')
    : '<tr><td colspan="5" style="text-align:center;color:#777">Nenhum pedido entregue neste período.</td></tr>';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Extrato ${esc(loja.nome)}</title>
<style>
body{font-family:Helvetica,Arial,sans-serif;color:#222;margin:24px;font-size:12px}
.topo{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #EA1D2C;padding-bottom:8px;margin-bottom:14px}
.marca{color:#EA1D2C;font-size:24px;font-weight:bold}
h1{font-size:16px;margin:0}
table{width:100%;border-collapse:collapse}
th{background:#EA1D2C;color:#fff;text-align:left;padding:6px}
td{padding:6px;border-bottom:1px solid #eee;vertical-align:top}
td:nth-child(n+3),th:nth-child(n+3){text-align:right}
small{color:#777}
tr.cred td{color:#2E7D32}
tfoot td{font-weight:bold;border-top:2px solid #222;background:#fafafa}
.rod{margin-top:16px;color:#777;font-size:10px}
@media print{body{margin:10mm}}
</style></head><body>
<div class="topo"><div><div class="marca">SambaFood</div><h1>Extrato — ${esc(loja.nome)}</h1></div>
<div>${esc(nomePeriodo)}: ${diaBR(ini)} a ${diaBR(fimIncl)}<br>Pedidos entregues: ${pedidos.length}</div></div>
<table><thead><tr><th>Data</th><th>Pedido</th><th>Valor</th><th>Taxa</th><th>Líquido</th></tr></thead>
<tbody>${corpo}</tbody>
<tfoot><tr><td colspan="2">Totais</td><td>R$ ${fmt(tot.valor)}</td><td>R$ ${fmt(tot.taxa)}</td><td>R$ ${fmt(tot.liquido)}</td></tr></tfoot></table>
<p class="rod">Taxa = comissão do app e taxas de pagamento. Gerado em ${dataBR(new Date().toISOString())} pelo app SambaFood.</p>
</body></html>`;
}

export async function baixarPdfExtrato(dados) {
  const html = htmlExtrato(dados);
  if (Platform.OS === 'web') {
    const w = window.open('', '_blank');
    if (!w) return avisar('Janela bloqueada', 'Permita pop-ups para baixar o PDF.');
    w.document.open(); w.document.write(html); w.document.close();
    w.focus();
    setTimeout(() => { try { w.print(); } catch (e) {} }, 400);
    return;
  }
  try {
    const { uri } = await Print.printToFileAsync({ html });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Extrato em PDF' });
    } else {
      avisar('PDF criado', uri);
    }
  } catch (e) {
    avisar('Erro', 'Não foi possível gerar o PDF.');
  }
}
