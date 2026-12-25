// Ajuda no pedido: textos e regras compartilhados (cliente, loja e admin)
import { supabase } from './supabase';

export const MOTIVOS = [
  { id: 'nao_recebi', texto: 'Não recebi o pedido' },
  { id: 'faltou_item', texto: 'Faltou item' },
  { id: 'item_errado', texto: 'Item errado ou com problema' },
  { id: 'atrasado', texto: 'Muito atrasado' },
  { id: 'codigo_entrega', texto: 'Problema com o código de entrega' },
  { id: 'cobranca', texto: 'Cobrança errada' },
  { id: 'outro', texto: 'Outro' },
];
export const textoMotivo = (id) => (MOTIVOS.find((m) => m.id === id) || {}).texto || 'Ocorrência';

export const STATUS = {
  aguardando_cliente: 'Entrega em análise',
  aberta: 'Aberta',
  com_loja: 'Com a loja',
  em_analise: 'Em análise',
  resolvida: 'Resolvida',
};
export const COR_STATUS = {
  aguardando_cliente: '#E65100', aberta: '#E65100', com_loja: '#1E88E5', em_analise: '#6A1B9A', resolvida: '#2E7D32',
};

export const reais = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');

export function textoResolucao(r) {
  if (!r || r.status !== 'resolvida') return '';
  if (r.resolucao_tipo === 'confirmado') return 'Você confirmou que recebeu o pedido.';
  if (r.resolucao_tipo === 'reenvio') return 'A loja vai reenviar o pedido.';
  if (r.resolucao_tipo === 'negada') return 'O SambaFood analisou e não aprovou o reembolso.';
  const quem = r.resolvido_por === 'admin' ? 'O SambaFood' : 'A loja';
  const tipo = r.resolucao_tipo === 'estorno_total' ? 'estorno total' : 'estorno parcial';
  if (r.dinheiro === 'cupom') return `${quem} aprovou ${tipo} de ${reais(r.resolucao_valor)} como cupom para o próximo pedido.`;
  return `${quem} aprovou ${tipo} de ${reais(r.resolucao_valor)} pelo Mercado Pago (Pix volta na hora; cartão pode levar até 2 faturas).`;
}

// O pedido ainda pode pedir ajuda? (da confirmação até 24h depois da entrega)
export function podePedirAjuda(p) {
  if (!p || ['aguardando_pagamento', 'cancelado'].includes(p.status)) return false;
  if (p.status !== 'entregue') return true;
  const fim = new Date(p.entregue_em || p.criado_em).getTime() + 24 * 3600 * 1000;
  return Date.now() < fim;
}

// Chama a função resolver-ocorrencia e devolve a mensagem de erro real
export async function resolverOcorrencia(body) {
  const { data, error } = await supabase.functions.invoke('resolver-ocorrencia', { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); msg = j.erro || msg; } catch (e) { /* mantém */ }
    throw new Error(msg);
  }
  if (data?.erro) throw new Error(data.erro);
  return data;
}
