// Aba "Notas" do admin: quanto faturar de cada loja no mês (nota fiscal de serviço).
// Os valores vêm do banco (admin_notas_mes, v33), com as regras que já existem:
// comissão dos pedidos entregues no mês (só sobre produtos), mensalidade do plano lançada no mês
// e estornos (a comissão do valor devolvido em ocorrência resolvida no mês sai da nota).
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { avisar } from '../lib/avisar';
import { copiar } from '../lib/compartilhar';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { CorrigirFiscalAdmin, SeloFiscal } from './DadosFiscais';

const DESCRICAO = 'Serviço de intermediação de pedidos – SambaFood';
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const fmt = (v) => Number(v || 0).toFixed(2).replace('.', ',');
const hojeBR = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const dataBR = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');

// Mês como 'AAAA-MM-01'
function somarMes(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}
const mesAnterior = () => somarMes(`${hojeBR().slice(0, 7)}-01`, -1);
const nomeMes = (mes) => `${MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;
const mesCurto = (mes) => `${mes.slice(5, 7)}/${mes.slice(0, 4)}`;

function formatarDoc(d) {
  const v = String(d || '').replace(/\D/g, '');
  if (v.length === 11) return v.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (v.length === 14) return v.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return v;
}
const tipoDoc = (d) => (String(d || '').replace(/\D/g, '').length === 14 ? 'CNPJ' : 'CPF');

// 'DD/MM/AAAA' -> 'AAAA-MM-DD' (ou null se inválida)
function lerData(txt) {
  const m = String(txt || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

export default function NotasAdmin() {
  const [mes, setMes] = useState(mesAnterior());
  const [linhas, setLinhas] = useState(null);
  const [editandoDoc, setEditandoDoc] = useState(null); // loja_id (corrigindo dados fiscais)
  const [emitindo, setEmitindo] = useState(null); // loja_id
  const [numero, setNumero] = useState('');
  const [dataEmissao, setDataEmissao] = useState('');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => { carregar(); }, [mes]);

  async function carregar() {
    setLinhas(null);
    const { data, error } = await supabase.rpc('admin_notas_mes', { p_mes: mes });
    if (error) { setLinhas([]); return avisar('Não foi possível carregar', error.message); }
    setLinhas(data || []);
  }

  async function copiarTexto(l) {
    const txt = [
      `Tomador: ${l.loja_nome}`,
      `${l.cpf_cnpj ? `${tipoDoc(l.cpf_cnpj)}: ${formatarDoc(l.cpf_cnpj)}` : 'CPF/CNPJ: não cadastrado'}`,
      ...(l.fiscal_nome ? [`${tipoDoc(l.cpf_cnpj) === 'CNPJ' ? 'Razão social' : 'Nome'}: ${l.fiscal_nome}`] : []),
      `Mês de referência: ${mesCurto(mes)}`,
      `Descrição: ${DESCRICAO}`,
      `Valor: R$ ${fmt(l.total)}`,
    ].join('\n');
    const ok = await copiar(txt);
    avisar(ok ? 'Texto copiado' : 'Não foi possível copiar', ok ? 'Cole no emissor de notas.' : txt);
  }

  async function marcarTeste(l, teste) {
    const { error } = await supabase.rpc('admin_marcar_teste', { p_loja: l.loja_id, p_teste: teste });
    if (error) return avisar('Não foi possível salvar', error.message);
    carregar();
  }

  // CPF/CNPJ, nome/razão social, selo e botão corrigir (correção só pelo admin)
  function blocoFiscal(l) {
    if (editandoDoc === l.loja_id) {
      return (
        <View style={{ marginTop: espaco.sm }}>
          <CorrigirFiscalAdmin lojaId={l.loja_id} onSalvo={() => { setEditandoDoc(null); carregar(); }} onCancelar={() => setEditandoDoc(null)} />
        </View>
      );
    }
    return (
      <View style={{ marginTop: espaco.xs }}>
        {l.cpf_cnpj ? (
          <View style={[st.linhaEntre, { justifyContent: 'flex-start', flexWrap: 'wrap' }]}>
            <Text style={st.txt}>{tipoDoc(l.cpf_cnpj)} {formatarDoc(l.cpf_cnpj)}</Text>
            <SeloFiscal verificado={l.verificado} />
          </View>
        ) : <Text style={[st.txt, { color: cores.erro }]}>CPF ou CNPJ não cadastrado</Text>}
        {!!l.fiscal_nome && <Text style={st.txt}>{l.fiscal_nome}{l.fiscal_situacao ? ` • ${l.fiscal_situacao}` : ''}</Text>}
        <View style={[st.linhaEntre, { justifyContent: 'flex-start', gap: espaco.lg }]}>
          <TouchableOpacity onPress={() => setEditandoDoc(l.loja_id)}><Text style={st.link}>{l.cpf_cnpj ? 'Corrigir dados fiscais' : 'Cadastrar dados fiscais'}</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => marcarTeste(l, true)}><Text style={[st.link, { color: cores.textoSuave }]}>Marcar como teste</Text></TouchableOpacity>
        </View>
      </View>
    );
  }

  function abrirEmissao(l) {
    setEmitindo(l.loja_id);
    setNumero(l.nota_numero || '');
    setDataEmissao(dataBR(l.nota_data || hojeBR()));
  }

  async function salvarNota(l) {
    const iso = lerData(dataEmissao);
    if (!numero.trim()) return avisar('Informe o número da nota');
    if (!iso) return avisar('Data inválida', 'Use o formato DD/MM/AAAA.');
    setSalvando(true);
    const { error } = await supabase.rpc('admin_marcar_nota', { p_loja: l.loja_id, p_mes: mes, p_numero: numero.trim(), p_data: iso });
    setSalvando(false);
    if (error) return avisar('Não foi possível salvar', error.message);
    setEmitindo(null);
    carregar();
  }

  const reais = (linhas || []).filter((l) => !l.teste);
  const lojasTeste = (linhas || []).filter((l) => l.teste);
  const comValor = reais.filter((l) => Number(l.total) > 0 || l.nota_numero);
  const semValor = reais.filter((l) => !(Number(l.total) > 0 || l.nota_numero));
  const totalGeral = comValor.reduce((a, l) => a + Number(l.total || 0), 0);
  const emitidas = comValor.filter((l) => l.nota_numero).length;
  const ehMesFuturo = mes > `${hojeBR().slice(0, 7)}-01`;

  return (
    <View>
      <View style={st.seletor}>
        <TouchableOpacity style={st.seta} onPress={() => setMes(somarMes(mes, -1))}>
          <Ionicons name="chevron-back" size={20} color={cores.primaria} />
        </TouchableOpacity>
        <Text style={st.mes}>{nomeMes(mes)}</Text>
        <TouchableOpacity style={[st.seta, ehMesFuturo && { opacity: 0.3 }]} disabled={ehMesFuturo} onPress={() => setMes(somarMes(mes, 1))}>
          <Ionicons name="chevron-forward" size={20} color={cores.primaria} />
        </TouchableOpacity>
      </View>

      {linhas === null ? <ActivityIndicator color={cores.primaria} style={{ marginTop: 20 }} /> : (
        <>
          <View style={[st.card, st.cardTotal]}>
            <Text style={st.rotulo}>Total das notas do mês</Text>
            <Text style={st.totalGeral}>R$ {fmt(totalGeral)}</Text>
            <Text style={st.txt}>{comValor.length} loja(s) com valor • {emitidas} nota(s) emitida(s)</Text>
          </View>

          {comValor.length === 0 && <Text style={st.txt}>Nenhuma loja com valor a faturar neste mês.</Text>}

          {comValor.map((l) => {
            const emitida = !!l.nota_numero;
            const mudou = emitida && Number(l.nota_valor) !== Number(l.total);
            return (
              <View key={l.loja_id} style={[st.card, emitida && st.cardEmitida]}>
                <View style={st.linhaEntre}>
                  <Text style={[st.titulo, { flex: 1 }]}>{l.loja_nome}</Text>
                  {emitida
                    ? <Text style={[st.selo, { color: cores.sucessoEscuro, backgroundColor: cores.sucessoClaro }]}>Emitida</Text>
                    : <Text style={[st.selo, { color: cores.alerta, backgroundColor: cores.alertaClaro }]}>A emitir</Text>}
                </View>

                {blocoFiscal(l)}

                <View style={st.valores}>
                  <View style={st.linhaEntre}><Text style={st.txt}>Comissão ({l.pedidos} pedido(s) entregue(s))</Text><Text style={st.valor}>R$ {fmt(l.comissao)}</Text></View>
                  <View style={st.linhaEntre}><Text style={st.txt}>Mensalidade do plano</Text><Text style={st.valor}>R$ {fmt(l.mensalidade)}</Text></View>
                  <View style={st.linhaEntre}><Text style={st.txt}>Estornos descontados</Text><Text style={st.valor}>- R$ {fmt(l.estornos)}</Text></View>
                  <View style={[st.linhaEntre, st.linhaTotal]}><Text style={st.rotuloTotal}>Total da nota</Text><Text style={st.valorTotal}>R$ {fmt(l.total)}</Text></View>
                </View>

                {emitida && (
                  <Text style={[st.txt, { color: cores.sucessoEscuro, marginTop: espaco.sm }]}>
                    Nota {l.nota_numero} emitida em {dataBR(l.nota_data)} • R$ {fmt(l.nota_valor)}
                  </Text>
                )}
                {mudou && (
                  <Text style={[st.txt, { color: cores.alerta, marginTop: 4 }]}>
                    O total mudou depois da emissão (nota de R$ {fmt(l.nota_valor)}, agora R$ {fmt(l.total)}).
                  </Text>
                )}

                {emitindo === l.loja_id ? (
                  <View style={{ marginTop: espaco.md }}>
                    <TextInput style={st.input} placeholder="Número da nota" value={numero} onChangeText={setNumero} maxLength={60} />
                    <TextInput style={st.input} placeholder="Data de emissão (DD/MM/AAAA)" value={dataEmissao} onChangeText={setDataEmissao} maxLength={10} />
                    <View style={st.botoes}>
                      <TouchableOpacity style={[st.btn, { backgroundColor: cores.sucesso }, salvando && { opacity: 0.6 }]} onPress={() => salvarNota(l)} disabled={salvando}>
                        <Text style={st.txtBranco}>Salvar nota</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={[st.btn, st.btnContorno]} onPress={() => setEmitindo(null)}>
                        <Text style={st.btnContornoTxt}>Voltar</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <View style={st.botoes}>
                    <TouchableOpacity style={[st.btn, st.btnContorno]} onPress={() => copiarTexto(l)}>
                      <Ionicons name="copy-outline" size={16} color={cores.primaria} />
                      <Text style={st.btnContornoTxt}>Copiar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[st.btn, emitida ? st.btnContorno : { backgroundColor: cores.primaria }]} onPress={() => abrirEmissao(l)}>
                      <Ionicons name={emitida ? 'create-outline' : 'checkmark-circle-outline'} size={16} color={emitida ? cores.primaria : cores.branco} />
                      <Text style={emitida ? st.btnContornoTxt : st.txtBranco}>{emitida ? 'Corrigir nota' : 'Nota emitida'}</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          })}

          {semValor.length > 0 && <Text style={[st.rotulo, { marginTop: espaco.sm, marginBottom: espaco.sm }]}>Sem valor no mês</Text>}
          {semValor.map((l) => (
            <View key={l.loja_id} style={st.card}>
              <Text style={st.titulo}>{l.loja_nome}</Text>
              {blocoFiscal(l)}
            </View>
          ))}

          {lojasTeste.length > 0 && (
            <View style={[st.card, { backgroundColor: cores.superficieAlt }]}>
              <Text style={st.rotulo}>Lojas de teste (isentas de dados fiscais e fora das notas)</Text>
              {lojasTeste.map((l) => (
                <View key={l.loja_id} style={[st.linhaEntre, { marginTop: espaco.sm }]}>
                  <Text style={[st.txt, { flex: 1 }]}>{l.loja_nome}</Text>
                  <TouchableOpacity onPress={() => marcarTeste(l, false)}><Text style={st.link}>Desmarcar teste</Text></TouchableOpacity>
                </View>
              ))}
            </View>
          )}
          <Text style={[st.txt, { marginTop: espaco.md, color: cores.textoSuave, fontSize: fonte.tamanho.sm }]}>
            Comissão dos pedidos entregues criados no mês (só sobre produtos). Mensalidade: a lançada no mês para o plano da loja. Estornos: a comissão do valor devolvido nas ocorrências resolvidas no mês.
          </Text>
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  seletor: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: cores.superficie, borderRadius: raio.pill, borderWidth: 1, borderColor: cores.borda, padding: espaco.xs, marginBottom: espaco.md },
  seta: { padding: espaco.sm, borderRadius: raio.pill },
  mes: { fontSize: fonte.tamanho.base + 1, fontWeight: fonte.peso.extra, color: cores.texto },
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave },
  cardTotal: { backgroundColor: cores.primariaClara, borderColor: '#FFD3D6' },
  cardEmitida: { borderColor: '#BFE6CF' },
  rotulo: { fontSize: fonte.tamanho.sm, fontWeight: fonte.peso.negrito, color: cores.textoMedio },
  totalGeral: { fontSize: fonte.tamanho.titulo, fontWeight: fonte.peso.extra, color: cores.primaria, marginVertical: espaco.xs },
  titulo: { fontSize: fonte.tamanho.base + 1, fontWeight: fonte.peso.extra, color: cores.texto },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, lineHeight: 20 },
  link: { color: cores.primaria, fontWeight: fonte.peso.negrito },
  linhaEntre: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: espaco.sm },
  selo: { fontSize: fonte.tamanho.xs, fontWeight: fonte.peso.extra, paddingHorizontal: espaco.sm + 2, paddingVertical: 4, borderRadius: raio.pill, overflow: 'hidden' },
  valores: { marginTop: espaco.md, gap: espaco.xs },
  valor: { color: cores.texto, fontWeight: fonte.peso.semi, fontSize: fonte.tamanho.md },
  linhaTotal: { borderTopWidth: 1, borderTopColor: cores.borda, paddingTop: espaco.sm, marginTop: espaco.xs },
  rotuloTotal: { fontWeight: fonte.peso.extra, color: cores.texto, fontSize: fonte.tamanho.base },
  valorTotal: { fontWeight: fonte.peso.extra, color: cores.texto, fontSize: fonte.tamanho.lg },
  linhaForm: { flexDirection: 'row', alignItems: 'center', gap: espaco.sm, marginTop: espaco.xs },
  input: { backgroundColor: cores.superficieAlt, borderRadius: raio.md, paddingVertical: espaco.md, paddingHorizontal: espaco.md, marginBottom: espaco.sm, fontSize: fonte.tamanho.base, color: cores.texto, borderWidth: 1, borderColor: cores.borda },
  botoes: { flexDirection: 'row', gap: espaco.sm, marginTop: espaco.md, flexWrap: 'wrap' },
  btn: { flex: 1, minWidth: 130, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: espaco.xs + 2, paddingVertical: espaco.md - 1, paddingHorizontal: espaco.md, borderRadius: raio.pill },
  btnContorno: { borderWidth: 1.5, borderColor: cores.primaria, backgroundColor: cores.superficie },
  btnContornoTxt: { color: cores.primaria, fontWeight: fonte.peso.negrito },
  btnPequeno: { backgroundColor: cores.primaria, paddingVertical: espaco.md - 2, paddingHorizontal: espaco.md, borderRadius: raio.pill, marginBottom: espaco.sm },
  btnTexto: { paddingVertical: espaco.sm, marginBottom: espaco.sm },
  btnTextoTxt: { color: cores.textoSuave, fontWeight: fonte.peso.negrito },
  txtBranco: { color: cores.branco, fontWeight: fonte.peso.negrito },
});
