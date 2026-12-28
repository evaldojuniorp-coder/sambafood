// Extrato do acerto com o SambaFood, no painel da loja.
// Mostra a comissão pendente dos pedidos pagos na entrega, quanto foi abatido de cada venda online,
// o teto (passou dele, o app gera o Pix de acerto e a loja fecha no próximo turno se não pagar)
// e o Pix para acertar tudo de uma vez. Banco: minha_situacao_acerto, pedidos.abatimento_divida; edge acerto-pix.
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Image } from 'react-native';
import { supabase } from '../lib/supabase';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { avisar } from '../lib/avisar';
import { copiar } from '../lib/compartilhar';

const fmt = (v) => Number(v || 0).toFixed(2).replace('.', ',');
const dataBR = (d) => new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

export default function AcertoLoja({ loja, configApp, acertos, onMudou }) {
  const [sit, setSit] = useState(null);
  const [abatidos, setAbatidos] = useState([]);
  const [pix, setPix] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function carregar() {
    const [{ data: s }, { data: ab }] = await Promise.all([
      supabase.rpc('minha_situacao_acerto', { p_loja: loja.id }),
      supabase.from('pedidos').select('id, criado_em, total_cliente, abatimento_divida, status')
        .eq('loja_id', loja.id).gt('abatimento_divida', 0).eq('status', 'entregue')
        .order('criado_em', { ascending: false }).limit(5),
    ]);
    const linha = Array.isArray(s) ? s[0] : s;
    setSit(linha || null);
    setAbatidos(ab || []);
    if (linha?.pix_copia_cola) setPix({ copia_cola: linha.pix_copia_cola, qr_base64: linha.pix_qr, valor: linha.pix_valor, expira_em: linha.pix_expira });
  }
  useEffect(() => { carregar(); }, [loja.id, loja.saldo_carteira]);

  async function gerarPix() {
    setOcupado(true);
    const { data, error } = await supabase.functions.invoke('acerto-pix', { body: { acao: 'gerar', lojaId: loja.id } });
    setOcupado(false);
    if (error || data?.erro) return avisar('Não deu para gerar o Pix', data?.erro || error?.message || 'Tente de novo em instantes.');
    setPix(data);
  }

  async function conferir() {
    setOcupado(true);
    const { data, error } = await supabase.functions.invoke('acerto-pix', { body: { acao: 'conferir', lojaId: loja.id } });
    setOcupado(false);
    if (error || data?.erro) return avisar('Não deu para conferir', data?.erro || error?.message || 'Tente de novo.');
    if (data?.pago) {
      setPix(null);
      avisar('Pagamento recebido', 'Acerto feito. Obrigado!');
      onMudou && onMudou();
      carregar();
    } else avisar('Ainda não caiu', 'O Pix ainda não apareceu como pago. Se você já pagou, espere 1 minuto e confira de novo.');
  }

  const saldo = Number(loja.saldo_carteira) || 0;
  const divida = sit ? Number(sit.divida) : Math.max(-saldo, 0);
  const mensal = Number(sit?.mensalidade_aberta || 0);
  const mensalPrazo = Number(sit?.mensalidade_no_prazo || 0);
  const comissao = Math.max(divida - mensal, 0);
  const contaTrava = sit && sit.divida_trava != null ? Number(sit.divida_trava) : divida;
  const vence = sit?.mensalidade_vence ? String(sit.mensalidade_vence).slice(8, 10) + '/' + String(sit.mensalidade_vence).slice(5, 7) : '';
  const teto = Number(sit?.teto ?? configApp?.teto_acerto ?? 100);
  const perc = String(Number(configApp?.abatimento_divida_perc ?? 30)).replace('.', ',');
  const marcado = !!sit?.marcado;
  const bloqueada = !!sit?.bloqueada;
  const cor = bloqueada ? '#B3261E' : divida > 0 ? '#E65100' : '#2E7D32';

  return (
    <View style={[s.card, { borderLeftColor: cor }]}>
      <Text style={s.titulo}>Acerto com o SambaFood</Text>

      {bloqueada && (
        <View style={[s.alerta, { backgroundColor: '#FDECEA' }]}>
          <Text style={[s.alertaTxt, { color: '#B3261E' }]}>Loja pausada até o acerto. Pague o Pix abaixo e ela volta a receber pedidos na hora.</Text>
        </View>
      )}
      {!bloqueada && marcado && (
        <View style={[s.alerta, { backgroundColor: '#FFF4E5' }]}>
          <Text style={[s.alertaTxt, { color: '#8A4B00' }]}>O valor pendente passou de R$ {fmt(teto)}. Pague o Pix de acerto antes de fechar hoje; se não pagar, a loja não abre no próximo turno.</Text>
        </View>
      )}

      <View style={s.linha}>
        <Text style={s.rotulo}>Comissão pendente de pedidos pagos na entrega</Text>
        <Text style={[s.valor, { color: comissao > 0 ? '#B3261E' : '#2E7D32' }]}>R$ {fmt(comissao)}</Text>
      </View>
      {mensal > 0 && (
        <View style={s.linha}>
          <Text style={s.rotulo}>{mensalPrazo > 0 ? 'Mensalidade do plano (vence ' + vence + ', ainda não conta no limite)' : 'Mensalidade do plano (vencida, conta no limite)'}</Text>
          <Text style={[s.valor, { color: mensalPrazo > 0 ? '#E65100' : '#B3261E' }]}>R$ {fmt(mensal)}</Text>
        </View>
      )}
      {saldo > 0 && (
        <View style={s.linha}>
          <Text style={s.rotulo}>A receber do SambaFood (cupons do app)</Text>
          <Text style={[s.valor, { color: '#2E7D32' }]}>R$ {fmt(saldo)}</Text>
        </View>
      )}
      <View style={s.linha}>
        <Text style={s.rotulo}>Limite antes do Pix de acerto</Text>
        <Text style={s.valorPeq}>R$ {fmt(teto)}</Text>
      </View>
      {contaTrava > 0 && teto > 0 && (
        <View style={s.barra}><View style={[s.barraCheia, { width: `${Math.min(100, (contaTrava / teto) * 100)}%`, backgroundColor: cor }]} /></View>
      )}

      <Text style={s.explica}>
        Como funciona: nos pedidos pagos na entrega, o dinheiro fica com você e a comissão do app fica pendente. Ela é abatida sozinha das suas vendas pelo app (Pix ou cartão), no máximo {perc}% do valor de cada pedido, além da taxa normal do Mercado Pago. Por isso, nesses pedidos, entra um pouco menos na sua conta Mercado Pago.
      </Text>

      {abatidos.length > 0 && (
        <View style={s.bloco}>
          <Text style={s.sub}>Abatido nas últimas vendas online</Text>
          {abatidos.map((p) => (
            <View key={p.id} style={s.linha}>
              <Text style={s.rotulo}>{dataBR(p.criado_em)} • Pedido #{p.id.slice(0, 6).toUpperCase()} (R$ {fmt(p.total_cliente)})</Text>
              <Text style={s.valorPeq}>- R$ {fmt(p.abatimento_divida)}</Text>
            </View>
          ))}
        </View>
      )}

      {(acertos || []).length > 0 && (
        <View style={s.bloco}>
          <Text style={s.sub}>Últimos acertos</Text>
          {acertos.map((a) => (
            <View key={a.criado_em} style={s.linha}>
              <Text style={s.rotulo}>{dataBR(a.criado_em)} • {Number(a.valor) >= 0 ? 'Recebido do SambaFood' : 'Pago por Pix'}</Text>
              <Text style={s.valorPeq}>R$ {fmt(Math.abs(Number(a.valor)))}</Text>
            </View>
          ))}
        </View>
      )}

      {divida >= 1 && (
        pix ? (
          <View style={s.bloco}>
            <Text style={s.sub}>Pix de acerto: R$ {fmt(pix.valor)}</Text>
            {pix.qr_base64 ? <Image source={{ uri: `data:image/png;base64,${pix.qr_base64}` }} style={s.qr} /> : null}
            <TouchableOpacity style={s.btnSec} onPress={async () => { (await copiar(pix.copia_cola)) && avisar('Copiado', 'Cole no app do seu banco, em Pix copia e cola.'); }}>
              <Text style={s.btnSecTxt}>Copiar código Pix</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.btn} disabled={ocupado} onPress={conferir}>
              {ocupado ? <ActivityIndicator color="#FFF" /> : <Text style={s.btnTxt}>Já paguei, conferir</Text>}
            </TouchableOpacity>
            {pix.expira_em ? <Text style={s.explica}>Vale até {new Date(pix.expira_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.</Text> : null}
          </View>
        ) : (
          <TouchableOpacity style={[s.btn, { marginTop: 12 }]} disabled={ocupado} onPress={gerarPix}>
            {ocupado ? <ActivityIndicator color="#FFF" /> : <Text style={s.btnTxt}>Acertar agora por Pix (R$ {fmt(divida)})</Text>}
          </TouchableOpacity>
        )
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg - 2, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave, borderLeftWidth: 4 },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: espaco.sm + 2 },
  linha: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 5, gap: 10 },
  rotulo: { flex: 1, color: cores.textoMedio, fontSize: fonte.tamanho.md },
  valor: { fontSize: fonte.tamanho.lg + 1, fontWeight: fonte.peso.extra },
  valorPeq: { fontSize: fonte.tamanho.md, fontWeight: fonte.peso.semi, color: cores.texto },
  barra: { height: 6, backgroundColor: cores.superficieAlt, borderRadius: raio.pill, overflow: 'hidden', marginTop: 4 },
  barraCheia: { height: 6, borderRadius: raio.pill },
  explica: { color: cores.textoSuave, fontSize: fonte.tamanho.sm + 1, marginTop: espaco.sm + 2, lineHeight: 18 },
  bloco: { marginTop: espaco.md, paddingTop: espaco.sm + 2, borderTopWidth: 1, borderTopColor: cores.borda },
  sub: { fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: 4 },
  alerta: { borderRadius: raio.md, padding: espaco.md, marginBottom: espaco.sm + 2 },
  alertaTxt: { fontSize: fonte.tamanho.md, fontWeight: fonte.peso.semi, lineHeight: 19 },
  qr: { width: 180, height: 180, alignSelf: 'center', marginVertical: 8 },
  btn: { backgroundColor: cores.primaria, paddingVertical: espaco.md + 2, borderRadius: raio.pill, alignItems: 'center', marginTop: espaco.sm, ...sombras.suave },
  btnTxt: { color: cores.branco, fontWeight: fonte.peso.negrito },
  btnSec: { borderWidth: 1.5, borderColor: cores.primaria, paddingVertical: espaco.md, borderRadius: raio.pill, alignItems: 'center', marginTop: espaco.xs, backgroundColor: cores.superficie },
  btnSecTxt: { color: cores.primaria, fontWeight: fonte.peso.negrito },
});
