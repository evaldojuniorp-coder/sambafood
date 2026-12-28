import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet, Share } from 'react-native';
import { supabase } from '../lib/supabase';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { compartilhar } from '../lib/compartilhar';
import { baixarPdfExtrato } from '../lib/extratoPdf';

// Aba "Extrato" do lojista: vendas entregues no período, totais, mais vendidos e lista de pedidos.
// Só lê pedidos e itens que já existem no banco (não cria tabela nem guarda nada novo).

const fmt = (v) => Number(v || 0).toFixed(2).replace('.', ',');
const dataBR = (iso) => {
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const PERIODOS = [
  { id: 'hoje', nome: 'Hoje' },
  { id: '7d', nome: '7 dias' },
  { id: 'mes', nome: 'Este mês' },
  { id: 'mes_ant', nome: 'Mês passado' },
];

function intervalo(id) {
  const agora = new Date();
  const ini = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  let fim = new Date(ini); fim.setDate(fim.getDate() + 1);
  if (id === '7d') ini.setDate(ini.getDate() - 6);
  if (id === 'mes') { ini.setDate(1); fim = new Date(agora.getFullYear(), agora.getMonth() + 1, 1); }
  if (id === 'mes_ant') {
    const i = new Date(agora.getFullYear(), agora.getMonth() - 1, 1);
    return { ini: i, fim: new Date(agora.getFullYear(), agora.getMonth(), 1) };
  }
  return { ini, fim };
}

const pagoOnline = (p) => p.metodo_pagamento !== 'entrega';

export default function ExtratoLoja({ loja }) {
  const [periodo, setPeriodo] = useState('hoje');
  const [pedidos, setPedidos] = useState([]);
  const [carregando, setCarregando] = useState(false);
  const [aberto, setAberto] = useState(null);
  const [gerandoPdf, setGerandoPdf] = useState(false);

  useEffect(() => { if (loja?.id) carregar(); }, [loja?.id, periodo]);

  async function carregar() {
    setCarregando(true);
    const { ini, fim } = intervalo(periodo);
    const { data } = await supabase
      .from('pedidos')
      .select('id, criado_em, status, metodo_pagamento, tipo_entrega, total_cliente, repasse_lojista, abatimento_divida, comissao_app, taxa_conveniencia, desconto_cupom, cupom_codigo, cupom_pago_por, perfis(nome), pedido_itens(id, nome_produto, quantidade, preco_unitario)')
      .eq('loja_id', loja.id)
      .eq('status', 'entregue')
      .gte('criado_em', ini.toISOString())
      .lt('criado_em', fim.toISOString())
      .order('criado_em', { ascending: false });
    setPedidos(data || []);
    setCarregando(false);
  }

  if (!loja) return <Text style={st.aviso}>Cadastre sua loja na aba "Loja".</Text>;

  const qtd = pedidos.length;
  const bruto = pedidos.reduce((s, p) => s + Number(p.total_cliente || 0), 0);
  const liquido = pedidos.reduce((s, p) => s + Number(p.repasse_lojista || 0), 0);
  const online = pedidos.filter(pagoOnline).reduce((s, p) => s + Number(p.total_cliente || 0), 0);
  const naEntrega = bruto - online;
  const ticket = qtd ? bruto / qtd : 0;

  const porProduto = {};
  pedidos.forEach((p) => (p.pedido_itens || []).forEach((i) => {
    const k = i.nome_produto || 'Produto';
    if (!porProduto[k]) porProduto[k] = { qtd: 0, valor: 0 };
    porProduto[k].qtd += Number(i.quantidade || 0);
    porProduto[k].valor += Number(i.quantidade || 0) * Number(i.preco_unitario || 0);
  }));
  const ranking = Object.entries(porProduto).sort((a, b) => b[1].qtd - a[1].qtd);

  async function baixarPdf() {
    setGerandoPdf(true);
    const { ini, fim } = intervalo(periodo);
    await baixarPdfExtrato({ loja, nomePeriodo: PERIODOS.find((x) => x.id === periodo)?.nome, ini, fim, pedidos });
    setGerandoPdf(false);
  }

  async function compartilharTexto() {
    const nomePeriodo = PERIODOS.find((x) => x.id === periodo)?.nome;
    let txt = `Extrato ${loja.nome} - ${nomePeriodo}\n\n`;
    txt += `Pedidos entregues: ${qtd}\nFaturamento: R$ ${fmt(bruto)}\nSeu ganho líquido: R$ ${fmt(liquido)}\n`;
    txt += `Pago online: R$ ${fmt(online)}\nPago na entrega/retirada: R$ ${fmt(naEntrega)}\nTicket médio: R$ ${fmt(ticket)}\n\n`;
    txt += 'Mais vendidos:\n';
    ranking.forEach(([nome, v]) => { txt += `${v.qtd}x ${nome} - R$ ${fmt(v.valor)}\n`; });
    txt += '\nPedidos:\n';
    pedidos.forEach((p) => {
      txt += `#${p.id.slice(0, 6).toUpperCase()} ${dataBR(p.criado_em)} - R$ ${fmt(p.total_cliente)} (${pagoOnline(p) ? 'online' : 'na entrega'})\n`;
    });
    await compartilhar(txt);
  }

  return (
    <View>
      <View style={st.periodos}>
        {PERIODOS.map((x) => (
          <TouchableOpacity key={x.id} style={[st.chip, periodo === x.id && st.chipAtivo]} onPress={() => setPeriodo(x.id)}>
            <Text style={[st.chipTxt, periodo === x.id && st.chipTxtAtivo]}>{x.nome}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {carregando ? <ActivityIndicator color="#EA1D2C" style={{ marginTop: 20 }} /> : (
        <>
          <View style={st.card}>
            <Text style={st.titulo}>Resumo</Text>
            <View style={st.linha}><Text style={st.txt}>Pedidos entregues</Text><Text style={st.valor}>{qtd}</Text></View>
            <View style={st.linha}><Text style={st.txt}>Faturamento</Text><Text style={st.valor}>R$ {fmt(bruto)}</Text></View>
            <View style={st.linha}><Text style={[st.txt, st.verde]}>Seu ganho líquido</Text><Text style={[st.valor, st.verde]}>R$ {fmt(liquido)}</Text></View>
            <View style={st.linha}><Text style={st.txt}>Pago online</Text><Text style={st.valor}>R$ {fmt(online)}</Text></View>
            <View style={st.linha}><Text style={st.txt}>Pago na entrega/retirada</Text><Text style={st.valor}>R$ {fmt(naEntrega)}</Text></View>
            <View style={st.linha}><Text style={st.txt}>Ticket médio</Text><Text style={st.valor}>R$ {fmt(ticket)}</Text></View>
            <TouchableOpacity style={[st.btn, { backgroundColor: cores.primaria }]} onPress={baixarPdf} disabled={gerandoPdf}>
              <Text style={st.btnTxt}>{gerandoPdf ? 'Gerando PDF...' : 'Baixar PDF'}</Text>
            </TouchableOpacity>
            {qtd > 0 && (
              <TouchableOpacity style={st.btn} onPress={compartilharTexto}>
                <Text style={st.btnTxt}>Compartilhar extrato</Text>
              </TouchableOpacity>
            )}
          </View>

          {ranking.length > 0 && (
            <View style={st.card}>
              <Text style={st.titulo}>Mais vendidos</Text>
              {ranking.slice(0, 10).map(([nome, v]) => (
                <View key={nome} style={st.linha}>
                  <Text style={[st.txt, { flex: 1 }]}>{v.qtd}x {nome}</Text>
                  <Text style={st.valor}>R$ {fmt(v.valor)}</Text>
                </View>
              ))}
            </View>
          )}

          <Text style={st.sub}>Pedidos do período</Text>
          {qtd === 0 ? <Text style={st.aviso}>Nenhum pedido entregue neste período.</Text> : pedidos.map((p) => (
            <TouchableOpacity key={p.id} style={st.card} onPress={() => setAberto(aberto === p.id ? null : p.id)}>
              <View style={st.linha}>
                <Text style={st.titulo}>#{p.id.slice(0, 6).toUpperCase()}</Text>
                <Text style={st.valor}>R$ {fmt(p.total_cliente)}</Text>
              </View>
              <Text style={st.txt}>{dataBR(p.criado_em)} • {p.perfis?.nome || 'Cliente'} • {pagoOnline(p) ? 'Pago online' : 'Na entrega'}</Text>
              {aberto === p.id && (
                <View style={st.itens}>
                  {(p.pedido_itens || []).map((i) => (
                    <Text key={i.id} style={st.txt}>{i.quantidade}x {i.nome_produto} (R$ {fmt(i.preco_unitario)})</Text>
                  ))}
                  <Text style={[st.txt, st.verde, { marginTop: 4 }]}>Seu ganho: R$ {fmt(p.repasse_lojista)}</Text>
                  {Number(p.abatimento_divida) > 0 && <Text style={st.txt}>Abatido da comissão pendente de entregas: R$ {fmt(p.abatimento_divida)}</Text>}
                </View>
              )}
            </TouchableOpacity>
          ))}
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  periodos: { flexDirection: 'row', flexWrap: 'wrap', gap: espaco.sm, marginBottom: espaco.md },
  chip: { paddingVertical: espaco.sm, paddingHorizontal: espaco.lg - 2, borderRadius: raio.pill, backgroundColor: cores.superficie, borderWidth: 1, borderColor: cores.borda },
  chipAtivo: { backgroundColor: cores.primaria, borderColor: cores.primaria },
  chipTxt: { color: cores.textoMedio, fontWeight: fonte.peso.semi },
  chipTxtAtivo: { color: cores.branco },
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg - 2, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: espaco.sm - 2 },
  sub: { fontSize: fonte.tamanho.base, fontWeight: fonte.peso.negrito, color: cores.texto, marginVertical: espaco.sm },
  linha: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  txt: { fontSize: fonte.tamanho.md, color: cores.textoMedio },
  valor: { fontSize: fonte.tamanho.md, fontWeight: fonte.peso.negrito, color: cores.texto },
  verde: { color: cores.sucesso },
  itens: { marginTop: espaco.sm, paddingTop: espaco.sm, borderTopWidth: 1, borderTopColor: cores.borda },
  btn: { marginTop: espaco.md, backgroundColor: cores.info, paddingVertical: espaco.md + 1, borderRadius: raio.pill, alignItems: 'center' },
  btnTxt: { color: cores.branco, fontWeight: fonte.peso.negrito },
  aviso: { textAlign: 'center', color: cores.textoSuave, marginTop: espaco.xl },
});
