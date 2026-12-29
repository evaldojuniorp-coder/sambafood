// Mensalidade do plano (Parceiro), na aba Loja (v40).
// Vence no dia 10. A partir do dia 11: multa de 2% e juros de 1% ao mês, proporcional aos dias.
// É paga só pelo Pix gerado aqui (Edge Function mensalidade-pix); não é descontada das vendas.
// Banco: minha_mensalidade(p_loja) -> { aberto, multa, juros, total, vence, dias_atraso, itens, pix }.
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Image, StyleSheet } from 'react-native';
import { supabase } from '../lib/supabase';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { avisar } from '../lib/avisar';
import { copiar } from '../lib/compartilhar';

const fmt = (v) => Number(v || 0).toFixed(2).replace('.', ',');
const pct = (v) => String(Number(v || 0)).replace('.', ',');
const dataBR = (d) => (d ? String(d).slice(8, 10) + '/' + String(d).slice(5, 7) + '/' + String(d).slice(0, 4) : '');
const nomeMes = (d) => new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

export default function MensalidadeLoja({ loja, onMudou }) {
  const [plano, setPlano] = useState(null);
  const [res, setRes] = useState(null);
  const [pix, setPix] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function carregar() {
    const { data } = await supabase.rpc('minha_mensalidade', { p_loja: loja.id });
    setRes(data || null);
    setPix(data?.pix || null); // só vem o Pix ainda válido e do valor de hoje
  }

  useEffect(() => {
    if (!loja?.id) return;
    carregar();
    if (loja.plano_id) supabase.from('planos').select('nome, preco').eq('id', loja.plano_id).single().then(({ data }) => setPlano(data));
  }, [loja?.id, loja?.plano_id]);

  if (!loja) return null;
  const total = Number(res?.total || 0);
  const temPlanoPago = Number(plano?.preco || 0) > 0;
  if (!temPlanoPago && total < 0.01) return null;

  const atrasada = Number(res?.dias_atraso || 0) > 0;
  const cor = atrasada ? '#B3261E' : total > 0 ? '#E65100' : '#2E7D32';

  // Sempre recalcula: o valor muda a cada dia de atraso, então o Pix é gerado de novo quando o valor muda
  async function gerarPix() {
    setOcupado(true);
    const { data, error } = await supabase.functions.invoke('mensalidade-pix', { body: { acao: 'gerar', lojaId: loja.id } });
    setOcupado(false);
    if (error || data?.erro) return avisar('Não deu para gerar o Pix', data?.erro || error?.message || 'Tente de novo em instantes.');
    if (data.resumo) setRes(data.resumo);
    setPix(data);
  }

  async function conferir() {
    setOcupado(true);
    const { data, error } = await supabase.functions.invoke('mensalidade-pix', { body: { acao: 'conferir', lojaId: loja.id } });
    setOcupado(false);
    if (error || data?.erro) return avisar('Não deu para conferir', data?.erro || error?.message || 'Tente de novo.');
    if (data?.pago) {
      setPix(null);
      avisar('Pagamento recebido', 'Mensalidade paga. Obrigado!');
      onMudou && onMudou();
      carregar();
    } else avisar('Ainda não caiu', 'O Pix ainda não apareceu como pago. Se você já pagou, espere 1 minuto e confira de novo.');
  }

  const itens = res?.itens || [];

  return (
    <View style={[s.card, { borderLeftColor: cor }]}>
      <Text style={s.titulo}>Mensalidade do plano</Text>
      {temPlanoPago && <Text style={s.plano}>Plano {plano.nome}: R$ {fmt(plano.preco)}/mês, vence todo dia 10</Text>}

      {total < 0.01 ? (
        <Text style={[s.txt, { color: '#2E7D32', fontWeight: 'bold' }]}>Mensalidade em dia. A próxima é lançada no dia 1 e vence no dia 10.</Text>
      ) : (
        <>
          {itens.map((i) => (
            <View key={i.mes} style={s.linha}>
              <Text style={s.rotulo}>Mensalidade de {nomeMes(i.mes)} (vence {dataBR(i.vence)})</Text>
              <Text style={s.valorPeq}>R$ {fmt(i.aberto)}</Text>
            </View>
          ))}
          {Number(res.multa) > 0 && (
            <View style={s.linha}>
              <Text style={s.rotulo}>Multa {pct(res.multa_perc)}%</Text>
              <Text style={s.valorPeq}>R$ {fmt(res.multa)}</Text>
            </View>
          )}
          {Number(res.juros) > 0 && (
            <View style={s.linha}>
              <Text style={s.rotulo}>Juros ({res.dias_atraso} {Number(res.dias_atraso) === 1 ? 'dia' : 'dias'})</Text>
              <Text style={s.valorPeq}>R$ {fmt(res.juros)}</Text>
            </View>
          )}
          <View style={[s.linha, s.linhaTotal]}>
            <Text style={[s.rotulo, s.b]}>Total hoje</Text>
            <Text style={[s.valor, { color: cor }]}>R$ {fmt(total)}</Text>
          </View>
          <Text style={s.explica}>
            {atrasada
              ? 'Vencida. Enquanto não for paga, ela conta no limite do acerto e pode pausar a loja.'
              : 'Pague até o dia ' + dataBR(res.vence) + ' sem multa nem juros.'}
            {' '}Depois do vencimento: multa de {pct(res.multa_perc)}% e juros de {pct(res.juros_mes_perc)}% ao mês, proporcional aos dias. A mensalidade não é descontada das suas vendas.
          </Text>

          {pix && Math.abs(Number(pix.valor) - total) < 0.01 ? (
            <View style={s.bloco}>
              <Text style={s.sub}>Pix da mensalidade: R$ {fmt(pix.valor)}</Text>
              {pix.qr_base64 ? <Image source={{ uri: 'data:image/png;base64,' + pix.qr_base64 }} style={s.qr} /> : null}
              {pix.copia_cola ? <Text selectable numberOfLines={2} style={s.codigo}>{pix.copia_cola}</Text> : null}
              <TouchableOpacity style={s.btnSec} onPress={async () => { (await copiar(pix.copia_cola)) && avisar('Copiado', 'Cole no app do seu banco, em Pix copia e cola.'); }}>
                <Text style={s.btnSecTxt}>Copiar código Pix</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.btn} disabled={ocupado} onPress={conferir}>
                {ocupado ? <ActivityIndicator color="#FFF" /> : <Text style={s.btnTxt}>Já paguei, conferir</Text>}
              </TouchableOpacity>
              {pix.expira_em ? (
                <Text style={s.explica}>
                  Este Pix vale até {new Date(pix.expira_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}. Depois disso, gere outro (o valor pode mudar com os juros).
                </Text>
              ) : null}
            </View>
          ) : (
            <TouchableOpacity style={[s.btn, { marginTop: 12 }]} disabled={ocupado} onPress={gerarPix}>
              {ocupado ? <ActivityIndicator color="#FFF" /> : <Text style={s.btnTxt}>Gerar Pix da mensalidade (R$ {fmt(total)})</Text>}
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg - 2, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave, borderLeftWidth: 4 },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: 4 },
  plano: { fontSize: fonte.tamanho.md, fontWeight: fonte.peso.semi, color: cores.texto, marginBottom: espaco.sm },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, lineHeight: 20 },
  linha: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 5, gap: 10 },
  linhaTotal: { borderTopWidth: 1, borderTopColor: cores.borda, marginTop: 4, paddingTop: 8 },
  rotulo: { flex: 1, color: cores.textoMedio, fontSize: fonte.tamanho.md },
  b: { fontWeight: fonte.peso.negrito, color: cores.texto },
  valor: { fontSize: fonte.tamanho.lg + 1, fontWeight: fonte.peso.extra },
  valorPeq: { fontSize: fonte.tamanho.md, fontWeight: fonte.peso.semi, color: cores.texto },
  explica: { color: cores.textoSuave, fontSize: fonte.tamanho.sm + 1, marginTop: espaco.sm + 2, lineHeight: 18 },
  bloco: { marginTop: espaco.md, paddingTop: espaco.sm + 2, borderTopWidth: 1, borderTopColor: cores.borda },
  sub: { fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: 4 },
  codigo: { fontSize: fonte.tamanho.sm, color: cores.textoMedio, backgroundColor: cores.superficieAlt, borderRadius: raio.md, padding: espaco.sm, marginVertical: 6 },
  qr: { width: 180, height: 180, alignSelf: 'center', marginVertical: 8 },
  btn: { backgroundColor: cores.primaria, paddingVertical: espaco.md + 2, borderRadius: raio.pill, alignItems: 'center', marginTop: espaco.sm, ...sombras.suave },
  btnTxt: { color: cores.branco, fontWeight: fonte.peso.negrito },
  btnSec: { borderWidth: 1.5, borderColor: cores.primaria, paddingVertical: espaco.md, borderRadius: raio.pill, alignItems: 'center', marginTop: espaco.xs, backgroundColor: cores.superficie },
  btnSecTxt: { color: cores.primaria, fontWeight: fonte.peso.negrito },
});
