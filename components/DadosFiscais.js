// Dados fiscais da loja (v36): CPF ou CNPJ para a nota fiscal de serviço.
// Lojista: preenche uma vez (Loja > Dados fiscais); depois só vê. Admin corrige pela aba Notas (modo admin).
// CNPJ: consulta a Receita (edge function dados-fiscais) e só aceita situação ATIVA -> Verificado.
// CPF: nome completo; se a loja tem Mercado Pago conectado, confere com o titular da conta -> Verificado.
import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { avisar } from '../lib/avisar';
import { cores, espaco, raio, fonte } from '../lib/tema';

const so = (v) => String(v || '').replace(/\D/g, '');

export function cpfValido(v) {
  v = so(v);
  if (v.length !== 11 || /^(\d)\1{10}$/.test(v)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(v[i]) * (n + 1 - i); const d = (s * 10) % 11; return d === 10 ? 0 : d; };
  return dv(9) === Number(v[9]) && dv(10) === Number(v[10]);
}
export function cnpjValido(v) {
  v = so(v);
  if (v.length !== 14 || /^(\d)\1{13}$/.test(v)) return false;
  const dv = (n) => {
    const w = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let s = 0; for (let i = 0; i < n; i++) s += Number(v[i]) * w[i];
    return s % 11 < 2 ? 0 : 11 - (s % 11);
  };
  return dv(12) === Number(v[12]) && dv(13) === Number(v[13]);
}
export function formatarDoc(d) {
  const v = so(d);
  if (v.length === 11) return v.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (v.length === 14) return v.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return v;
}
function mascara(v, tipo) {
  const d = so(v).slice(0, tipo === 'cpf' ? 11 : 14);
  if (tipo === 'cpf') return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  return d.replace(/(\d{2})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1/$2').replace(/(\d{4})(\d{1,2})$/, '$1-$2');
}

export function SeloFiscal({ verificado }) {
  return verificado
    ? <Text style={[st.selo, { color: cores.sucessoEscuro, backgroundColor: cores.sucessoClaro }]}>✓ Verificado</Text>
    : <Text style={[st.selo, { color: cores.alerta, backgroundColor: cores.alertaClaro }]}>Não verificado</Text>;
}

const dataPrazo = (iso) => { try { return new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }); } catch (_) { return '01/01/2027'; } };

// Aviso curto para o topo da tela do lojista. fiscal = resultado de loja_fiscal_situacao
export function AvisoFiscal({ fiscal, onPress }) {
  if (!fiscal || fiscal.teste || fiscal.preenchido) return null;
  const txt = fiscal.bloqueada
    ? 'Sua loja não pode abrir para pedidos sem os dados fiscais. Toque para preencher.'
    : `Preencha os dados fiscais (CPF ou CNPJ) antes de ${dataPrazo(fiscal.prazo)}. Sem eles, a loja não abre para pedidos a partir desse dia.`;
  return (
    <TouchableOpacity style={[st.aviso, fiscal.bloqueada && st.avisoErro]} onPress={onPress}>
      <Ionicons name="document-text-outline" size={18} color={fiscal.bloqueada ? cores.erro : cores.alerta} />
      <Text style={[st.avisoTxt, fiscal.bloqueada && { color: cores.erro }]}>{txt}</Text>
    </TouchableOpacity>
  );
}

// Formulário. lojaId obrigatório. admin = true: correção pelo admin (pode sobrescrever).
function Formulario({ lojaId, admin, onSalvo, onCancelar }) {
  const [tipo, setTipo] = useState('cnpj');
  const [doc, setDoc] = useState('');
  const [nome, setNome] = useState('');
  const [receita, setReceita] = useState(null); // { razao_social, situacao, endereco }
  const [confirmo, setConfirmo] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const digitos = so(doc);
  const completo = digitos.length === (tipo === 'cpf' ? 11 : 14);
  const valido = tipo === 'cpf' ? cpfValido(digitos) : cnpjValido(digitos);

  function trocarTipo(t) { setTipo(t); setDoc(''); setReceita(null); setConfirmo(false); }
  function mudarDoc(v) { setDoc(mascara(v, tipo)); setReceita(null); setConfirmo(false); }

  async function chamar(body) {
    const { data, error } = await supabase.functions.invoke('dados-fiscais', { body });
    if (error) {
      let msg = error.message;
      try { const j = await error.context.json(); if (j?.erro) msg = j.erro; } catch (_) { /* usa a mensagem padrão */ }
      throw new Error(msg);
    }
    if (data?.erro) throw new Error(data.erro);
    return data;
  }

  async function consultar() {
    if (!valido) return avisar('Número inválido');
    setOcupado(true);
    try { setReceita(await chamar({ acao: 'consultar', cnpj: digitos })); }
    catch (e) { avisar('Não foi possível consultar', e.message); }
    setOcupado(false);
  }

  async function salvar() {
    if (!valido) return avisar('Número inválido');
    if (tipo === 'cnpj' && !confirmo) return avisar('Confirme', 'Marque "Esses dados são da minha empresa".');
    if (tipo === 'cpf' && nome.trim().split(/\s+/).length < 2) return avisar('Nome completo', 'Informe o nome completo, igual ao documento.');
    setOcupado(true);
    try {
      const r = await chamar({ acao: 'salvar', lojaId, tipo, documento: digitos, nome: nome.trim(), confirmo });
      avisar('Dados fiscais salvos', r.verificado ? 'Documento verificado.' : (r.aviso || 'Salvo como Não verificado.'));
      onSalvo && onSalvo();
    } catch (e) { avisar('Não foi possível salvar', e.message); }
    setOcupado(false);
  }

  const podeSalvar = valido && (tipo === 'cpf' ? true : receita && receita.situacao === 'ATIVA' && confirmo);

  return (
    <View>
      <View style={st.abas}>
        {['cnpj', 'cpf'].map((t) => (
          <TouchableOpacity key={t} style={[st.aba, tipo === t && st.abaAtiva]} onPress={() => trocarTipo(t)}>
            <Text style={[st.abaTxt, tipo === t && st.abaTxtAtiva]}>{t.toUpperCase()}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <TextInput style={[st.input, completo && !valido && st.inputErro]} placeholder={tipo === 'cpf' ? '000.000.000-00' : '00.000.000/0000-00'}
        keyboardType="number-pad" value={doc} onChangeText={mudarDoc} maxLength={18} />
      {completo && !valido && <Text style={st.erro}>Número inválido</Text>}

      {tipo === 'cnpj' ? (
        <>
          {!receita && (
            <TouchableOpacity style={[st.btn, (!valido || ocupado) && { opacity: 0.5 }]} disabled={!valido || ocupado} onPress={consultar}>
              {ocupado ? <ActivityIndicator color={cores.branco} /> : <Text style={st.txtBranco}>Consultar na Receita</Text>}
            </TouchableOpacity>
          )}
          {receita && (
            <View style={st.receita}>
              <Text style={st.rotulo}>Razão social</Text>
              <Text style={st.valor}>{receita.razao_social}</Text>
              <Text style={st.rotulo}>Situação</Text>
              <Text style={[st.valor, { color: receita.situacao === 'ATIVA' ? cores.sucessoEscuro : cores.erro }]}>{receita.situacao || '—'}</Text>
              {!!receita.endereco && <><Text style={st.rotulo}>Endereço</Text><Text style={st.valor}>{receita.endereco}</Text></>}
              {receita.situacao !== 'ATIVA' ? (
                <Text style={[st.erro, { marginTop: espaco.sm }]}>Só aceitamos CNPJ com situação ATIVA na Receita.</Text>
              ) : (
                <TouchableOpacity style={st.marcar} onPress={() => setConfirmo(!confirmo)}>
                  <Ionicons name={confirmo ? 'checkbox' : 'square-outline'} size={22} color={cores.primaria} />
                  <Text style={st.txt}>{admin ? 'Conferi que esses dados são da empresa da loja' : 'Esses dados são da minha empresa'}</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </>
      ) : (
        <>
          <TextInput style={st.input} placeholder="Nome completo (igual ao documento)" value={nome} onChangeText={setNome} autoCapitalize="words" maxLength={200} />
          <Text style={st.dica}>Se a loja tem Mercado Pago conectado, conferimos o CPF com o titular da conta.</Text>
        </>
      )}

      {(tipo === 'cpf' || receita) && (
        <TouchableOpacity style={[st.btn, { backgroundColor: cores.sucesso }, (!podeSalvar || ocupado) && { opacity: 0.5 }]} disabled={!podeSalvar || ocupado} onPress={salvar}>
          {ocupado && tipo === 'cpf' ? <ActivityIndicator color={cores.branco} /> : <Text style={st.txtBranco}>Salvar dados fiscais</Text>}
        </TouchableOpacity>
      )}
      {!admin && <Text style={st.dica}>Depois de salvo, só o suporte do SambaFood pode corrigir.</Text>}
      {onCancelar && (
        <TouchableOpacity style={{ alignItems: 'center', paddingVertical: espaco.sm }} onPress={onCancelar}>
          <Text style={st.voltar}>Voltar</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

export function CorrigirFiscalAdmin({ lojaId, onSalvo, onCancelar }) {
  return <Formulario lojaId={lojaId} admin onSalvo={onSalvo} onCancelar={onCancelar} />;
}

// Card da tela do lojista (Loja > Dados fiscais)
export default function DadosFiscais({ loja, fiscal, onSalvo }) {
  if (!loja || !fiscal) return null;
  return (
    <View style={st.card}>
      <View style={st.linhaEntre}>
        <Text style={st.titulo}>Dados fiscais</Text>
        {fiscal.preenchido && <SeloFiscal verificado={fiscal.verificado} />}
      </View>
      {fiscal.preenchido ? (
        <>
          <Text style={st.rotulo}>{fiscal.tipo === 'cnpj' ? 'CNPJ' : 'CPF'}</Text>
          <Text style={st.valor}>{formatarDoc(fiscal.documento)}</Text>
          <Text style={st.rotulo}>{fiscal.tipo === 'cnpj' ? 'Razão social' : 'Nome completo'}</Text>
          <Text style={st.valor}>{fiscal.nome || '—'}</Text>
          {!!fiscal.situacao && <><Text style={st.rotulo}>Situação na Receita</Text><Text style={st.valor}>{fiscal.situacao}</Text></>}
          <Text style={st.dica}>Para corrigir, fale com o suporte do SambaFood. Esses dados não aparecem para os clientes.</Text>
        </>
      ) : (
        <>
          <Text style={st.txt}>
            CPF ou CNPJ para a nota fiscal dos serviços do SambaFood. Não aparece para os clientes.
            {fiscal.teste ? ' (Loja de teste: não é obrigatório.)' : fiscal.bloqueada ? ' Sem ele, a loja não abre para pedidos.' : ` Obrigatório a partir de ${dataPrazo(fiscal.prazo)}.`}
          </Text>
          <Formulario lojaId={loja.id} onSalvo={onSalvo} />
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda },
  titulo: { fontSize: fonte.tamanho.base + 1, fontWeight: fonte.peso.extra, color: cores.texto },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, lineHeight: 20, flexShrink: 1 },
  dica: { color: cores.textoSuave, fontSize: fonte.tamanho.sm, marginTop: espaco.sm },
  rotulo: { color: cores.textoSuave, fontSize: fonte.tamanho.sm, marginTop: espaco.sm },
  valor: { color: cores.texto, fontSize: fonte.tamanho.md, fontWeight: fonte.peso.semi },
  linhaEntre: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: espaco.sm, marginBottom: espaco.xs },
  selo: { fontSize: fonte.tamanho.xs, fontWeight: fonte.peso.extra, paddingHorizontal: espaco.sm + 2, paddingVertical: 4, borderRadius: raio.pill, overflow: 'hidden' },
  abas: { flexDirection: 'row', gap: espaco.sm, marginVertical: espaco.sm },
  aba: { flex: 1, alignItems: 'center', paddingVertical: espaco.sm, borderRadius: raio.pill, borderWidth: 1.5, borderColor: cores.borda },
  abaAtiva: { borderColor: cores.primaria, backgroundColor: cores.primariaClara },
  abaTxt: { fontWeight: fonte.peso.negrito, color: cores.textoMedio },
  abaTxtAtiva: { color: cores.primaria },
  input: { backgroundColor: cores.superficieAlt, borderRadius: raio.md, paddingVertical: espaco.md, paddingHorizontal: espaco.md, marginBottom: espaco.sm, fontSize: fonte.tamanho.base, color: cores.texto, borderWidth: 1, borderColor: cores.borda },
  inputErro: { borderColor: cores.erro },
  erro: { color: cores.erro, fontWeight: fonte.peso.negrito, marginBottom: espaco.sm },
  btn: { backgroundColor: cores.primaria, alignItems: 'center', paddingVertical: espaco.md, borderRadius: raio.pill, marginTop: espaco.xs },
  txtBranco: { color: cores.branco, fontWeight: fonte.peso.negrito },
  receita: { backgroundColor: cores.superficieAlt, borderRadius: raio.md, padding: espaco.md, marginBottom: espaco.sm },
  marcar: { flexDirection: 'row', alignItems: 'center', gap: espaco.sm, marginTop: espaco.md },
  voltar: { color: cores.textoSuave, fontWeight: fonte.peso.negrito },
  aviso: { flexDirection: 'row', alignItems: 'center', gap: espaco.sm, backgroundColor: cores.alertaClaro, borderRadius: raio.md, padding: espaco.md, marginBottom: espaco.md },
  avisoErro: { backgroundColor: '#FDECEC' },
  avisoTxt: { flex: 1, color: cores.alerta, fontWeight: fonte.peso.semi, fontSize: fonte.tamanho.md },
});
