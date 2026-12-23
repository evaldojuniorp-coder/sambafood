// Editor de grupos de opções de um produto (Tamanho, Sabores, Massa, Borda...), no painel da loja.
// "Modelo pizza" só cria um ponto de partida: tudo pode ser renomeado, reordenado, criado e removido depois.
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Switch, ActivityIndicator } from 'react-native';
import { supabase } from '../lib/supabase';
import { avisar, confirmar } from '../lib/avisar';
import { mapaGrupos, MODELO_PIZZA } from '../lib/opcoes';

const num = (v) => {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return isNaN(n) ? null : n;
};

// Campo que salva quando sai do campo (só se mudou)
function Campo({ valor, onSalvar, style, ...rest }) {
  const [txt, setTxt] = useState(valor == null ? '' : String(valor));
  useEffect(() => { setTxt(valor == null ? '' : String(valor)); }, [valor]);
  return (
    <TextInput
      style={[s.input, style]}
      value={txt}
      onChangeText={setTxt}
      onBlur={() => { if (txt !== (valor == null ? '' : String(valor))) onSalvar(txt); }}
      onSubmitEditing={() => { if (txt !== (valor == null ? '' : String(valor))) onSalvar(txt); }}
      {...rest}
    />
  );
}

function Chip({ ativo, onPress, children }) {
  return (
    <TouchableOpacity style={[s.chip, ativo && s.chipAtivo]} onPress={onPress}>
      <Text style={ativo ? s.txtBranco : s.txtEscuro}>{children}</Text>
    </TouchableOpacity>
  );
}

export default function GruposOpcoes({ produto, lojaId, onMudou }) {
  const [grupos, setGrupos] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function carregar() {
    const { data, error } = await supabase.from('produto_grupos').select('*, grupo_opcoes(*)').eq('produto_id', produto.id);
    if (error) return avisar('Erro ao carregar opções', error.message);
    setGrupos(mapaGrupos(data, false)[produto.id] || []);
    onMudou && onMudou();
  }
  useEffect(() => { carregar(); }, [produto.id]);

  async function rodar(fn) {
    setOcupado(true);
    try {
      const { error } = await fn();
      if (error) avisar('Não deu para salvar', error.message || 'Tente de novo.');
    } finally {
      setOcupado(false);
      carregar();
    }
  }

  const atualizarGrupo = (g, campos) => rodar(() => supabase.from('produto_grupos').update(campos).eq('id', g.id));
  const atualizarOpcao = (o, campos) => rodar(() => supabase.from('grupo_opcoes').update(campos).eq('id', o.id));

  // Troca a posição com o vizinho (renumera tudo para não empatar)
  async function mover(tabela, lista, i, d) {
    const j = i + d;
    if (j < 0 || j >= lista.length) return;
    const nova = [...lista];
    [nova[i], nova[j]] = [nova[j], nova[i]];
    setOcupado(true);
    try {
      for (let k = 0; k < nova.length; k++) {
        if (nova[k].ordem !== k) await supabase.from(tabela).update({ ordem: k }).eq('id', nova[k].id);
      }
    } finally {
      setOcupado(false);
      carregar();
    }
  }

  async function novoGrupo() {
    const ordem = grupos.length;
    rodar(() => supabase.from('produto_grupos').insert({ produto_id: produto.id, loja_id: lojaId, nome: 'Novo grupo', min: 0, max: 1, ordem }));
  }

  async function removerGrupo(g) {
    if (!(await confirmar('Remover grupo?', `"${g.nome}" e todas as opções dele serão apagados.`, 'Remover'))) return;
    rodar(() => supabase.from('produto_grupos').delete().eq('id', g.id));
  }

  async function novaOpcao(g) {
    const campos = { grupo_id: g.id, nome: g.eh_tamanho ? 'Novo tamanho' : 'Nova opção', preco: 0, ordem: g.opcoes.length };
    if (g.eh_tamanho) Object.assign(campos, { pedacos: 8, max_sabores: 2 });
    rodar(() => supabase.from('grupo_opcoes').insert(campos));
  }

  async function removerOpcao(o) {
    if (!(await confirmar('Remover opção?', `"${o.nome}" sai do cardápio.`, 'Remover'))) return;
    rodar(() => supabase.from('grupo_opcoes').delete().eq('id', o.id));
  }

  async function modeloPizza() {
    if (grupos.length > 0) return avisar('Já tem grupos', 'O modelo pizza só pode ser usado num produto sem grupos. Remova os grupos atuais primeiro.');
    const ok = await confirmar('Usar modelo pizza?',
      'Vamos criar os grupos Tamanho (Pequena, Média e Grande), Sabores (com preço por tamanho), Massa e Borda, com nomes e preços de exemplo. ' +
      'O preço deste produto passa a vir do tamanho e dos sabores (o preço base fica R$ 0). Depois é só editar, adicionar ou remover à vontade.',
      'Criar');
    if (!ok) return;
    setOcupado(true);
    try {
      const M = MODELO_PIZZA;
      const ins = async (tabela, linhas) => {
        const { data, error } = await supabase.from(tabela).insert(linhas).select();
        if (error) throw error;
        return data;
      };
      const [gT] = await ins('produto_grupos', [{ produto_id: produto.id, loja_id: lojaId, nome: 'Tamanho', min: 1, max: 1, eh_tamanho: true, ordem: 0 }]);
      const [gS] = await ins('produto_grupos', [{ produto_id: produto.id, loja_id: lojaId, nome: 'Sabores', min: 1, max: 4, tipo_preco: 'maior', segue_tamanho: true, ordem: 1 }]);
      const [gM] = await ins('produto_grupos', [{ produto_id: produto.id, loja_id: lojaId, nome: 'Massa', min: 1, max: 1, ordem: 2 }]);
      const [gB] = await ins('produto_grupos', [{ produto_id: produto.id, loja_id: lojaId, nome: 'Borda', min: 1, max: 1, ordem: 3 }]);
      const tams = await ins('grupo_opcoes', M.tamanhos.map((t, i) => ({ grupo_id: gT.id, ordem: i, ...t })));
      tams.sort((a, b) => a.ordem - b.ordem);
      await ins('grupo_opcoes', M.sabores.map((sb, i) => ({
        grupo_id: gS.id, ordem: i, nome: sb.nome, preco: sb.precos[0],
        precos_por_tamanho: Object.fromEntries(tams.map((t, k) => [t.id, sb.precos[k]])),
      })));
      await ins('grupo_opcoes', M.massas.map((m, i) => ({ grupo_id: gM.id, ordem: i, ...m })));
      await ins('grupo_opcoes', M.bordas.map((b, i) => ({ grupo_id: gB.id, ordem: i, ...b })));
      const cat = String(produto.categoria || '').trim().toLowerCase();
      await supabase.from('produtos').update({ preco: 0, ...(cat === '' || cat === 'geral' ? { categoria: 'Pizzas' } : {}) }).eq('id', produto.id);
      avisar('🍕 Modelo criado!', 'Agora ajuste os tamanhos, sabores, massas e bordas com os nomes e preços da sua pizzaria.');
    } catch (e) {
      avisar('Não deu para criar o modelo', e.message || 'Tente de novo.');
    } finally {
      setOcupado(false);
      carregar();
    }
  }

  if (!grupos) return <ActivityIndicator style={{ margin: 12 }} color="#EA1D2C" />;
  const gTam = grupos.find((g) => g.eh_tamanho);

  return (
    <View style={s.box}>
      <View style={[s.linha, { justifyContent: 'space-between' }]}>
        <Text style={s.titulo}>Grupos de opções</Text>
        {ocupado && <ActivityIndicator color="#EA1D2C" />}
      </View>
      <Text style={s.txt}>Ex.: Tamanho, Sabores, Massa, Borda. O cliente escolhe um grupo por tela, nesta ordem.</Text>
      {grupos.length === 0 && (
        <TouchableOpacity style={[s.btn, { backgroundColor: '#EA1D2C', marginBottom: 8 }]} onPress={modeloPizza}>
          <Text style={s.txtBranco}>🍕 Modelo pizza (Tamanho, Sabores, Massa, Borda)</Text>
        </TouchableOpacity>
      )}

      {grupos.map((g, gi) => (
        <View key={g.id} style={s.grupo}>
          <View style={s.linha}>
            <Campo valor={g.nome} style={{ flex: 1, marginBottom: 0, fontWeight: 'bold' }} onSalvar={(v) => v.trim() && atualizarGrupo(g, { nome: v.trim() })} />
            <TouchableOpacity style={s.seta} onPress={() => mover('produto_grupos', grupos, gi, -1)}><Text>▲</Text></TouchableOpacity>
            <TouchableOpacity style={s.seta} onPress={() => mover('produto_grupos', grupos, gi, 1)}><Text>▼</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => removerGrupo(g)}><Text style={s.remover}>Remover</Text></TouchableOpacity>
          </View>

          <View style={[s.linha, { marginTop: 8 }]}>
            <Text style={s.txt}>Mínimo</Text>
            <Campo valor={g.min} style={s.inputPeq} keyboardType="number-pad"
              onSalvar={(v) => { const n = Math.max(0, Math.round(num(v) ?? 0)); atualizarGrupo(g, { min: n, max: Math.max(g.max, n, 1) }); }} />
            {!g.eh_tamanho && (
              <>
                <Text style={s.txt}>Máximo</Text>
                <Campo valor={g.max} style={s.inputPeq} keyboardType="number-pad"
                  onSalvar={(v) => { const n = Math.min(20, Math.max(1, Math.round(num(v) ?? 1))); atualizarGrupo(g, { max: n, min: Math.min(g.min, n) }); }} />
              </>
            )}
          </View>
          <Text style={s.dica}>{g.min > 0 ? 'Obrigatório' : 'Opcional'}{g.segue_tamanho ? ' • o máximo de sabores segue o tamanho escolhido' : ''}</Text>

          <View style={s.linha}>
            <Text style={s.txt}>É o grupo de tamanho</Text>
            <Switch value={!!g.eh_tamanho} onValueChange={(v) => {
              if (v && gTam && gTam.id !== g.id) return avisar('Já existe', `"${gTam.nome}" já é o grupo de tamanho.`);
              atualizarGrupo(g, v ? { eh_tamanho: true, segue_tamanho: false, min: 1, max: 1, tipo_preco: 'soma' } : { eh_tamanho: false });
            }} />
          </View>
          {!g.eh_tamanho && gTam && (
            <View style={s.linha}>
              <Text style={s.txt}>Sabores de pizza (limite e preço por tamanho)</Text>
              <Switch value={!!g.segue_tamanho} onValueChange={(v) => atualizarGrupo(g, v ? { segue_tamanho: true, max: Math.max(g.max, 4), tipo_preco: g.tipo_preco === 'soma' ? 'maior' : g.tipo_preco } : { segue_tamanho: false })} />
            </View>
          )}
          {!g.eh_tamanho && (g.max > 1 || g.segue_tamanho) && (
            <View style={[s.linha, { flexWrap: 'wrap' }]}>
              <Text style={s.txt}>Preço com vários:</Text>
              <Chip ativo={g.tipo_preco === 'maior'} onPress={() => atualizarGrupo(g, { tipo_preco: 'maior' })}>Mais caro</Chip>
              <Chip ativo={g.tipo_preco === 'media'} onPress={() => atualizarGrupo(g, { tipo_preco: 'media' })}>Média</Chip>
              <Chip ativo={g.tipo_preco === 'soma'} onPress={() => atualizarGrupo(g, { tipo_preco: 'soma' })}>Soma</Chip>
            </View>
          )}

          {g.opcoes.map((o, oi) => (
            <View key={o.id} style={[s.opcao, !o.ativo && { opacity: 0.5 }]}>
              <View style={s.linha}>
                <Campo valor={o.nome} style={{ flex: 1, marginBottom: 0 }} onSalvar={(v) => v.trim() && atualizarOpcao(o, { nome: v.trim() })} />
                <TouchableOpacity style={s.seta} onPress={() => mover('grupo_opcoes', g.opcoes, oi, -1)}><Text>▲</Text></TouchableOpacity>
                <TouchableOpacity style={s.seta} onPress={() => mover('grupo_opcoes', g.opcoes, oi, 1)}><Text>▼</Text></TouchableOpacity>
                <Switch value={!!o.ativo} onValueChange={(v) => atualizarOpcao(o, { ativo: v })} />
              </View>
              {g.segue_tamanho && gTam && gTam.opcoes.length > 0 ? (
                <View style={[s.linha, { flexWrap: 'wrap', marginTop: 6 }]}>
                  {gTam.opcoes.map((t) => (
                    <View key={t.id} style={{ marginRight: 8 }}>
                      <Text style={s.dica}>{t.nome}</Text>
                      <Campo valor={o.precos_por_tamanho?.[t.id] ?? ''} style={s.inputPeq} keyboardType="decimal-pad" placeholder={String(o.preco)}
                        onSalvar={(v) => {
                          const p = { ...(o.precos_por_tamanho || {}) };
                          const n = num(v);
                          if (n == null || n < 0) delete p[t.id]; else p[t.id] = n;
                          atualizarOpcao(o, { precos_por_tamanho: p });
                        }} />
                    </View>
                  ))}
                </View>
              ) : (
                <View style={[s.linha, { marginTop: 6 }]}>
                  <Text style={s.txt}>{g.eh_tamanho ? 'Preço extra R$' : 'Preço R$'}</Text>
                  <Campo valor={Number(o.preco).toFixed(2)} style={s.inputPeq} keyboardType="decimal-pad"
                    onSalvar={(v) => { const n = num(v); if (n == null || n < 0) return avisar('Preço inválido', 'Use por exemplo 8,00.'); atualizarOpcao(o, { preco: n }); }} />
                </View>
              )}
              {g.eh_tamanho && (
                <View style={[s.linha, { flexWrap: 'wrap', marginTop: 6 }]}>
                  <Text style={s.txt}>Pedaços</Text>
                  <Campo valor={o.pedacos ?? ''} style={s.inputPeq} keyboardType="number-pad"
                    onSalvar={(v) => { const n = Math.round(num(v) ?? 0); atualizarOpcao(o, { pedacos: n >= 1 && n <= 32 ? n : null }); }} />
                  <Text style={s.txt}>Sabores até</Text>
                  {[1, 2, 3, 4].map((n) => (
                    <Chip key={n} ativo={(o.max_sabores || 1) === n} onPress={() => atualizarOpcao(o, { max_sabores: n })}>{n}</Chip>
                  ))}
                </View>
              )}
              <TouchableOpacity onPress={() => removerOpcao(o)} style={{ alignSelf: 'flex-end', marginTop: 4 }}>
                <Text style={s.remover}>Remover</Text>
              </TouchableOpacity>
            </View>
          ))}
          <TouchableOpacity style={[s.btn, { backgroundColor: '#2E7D32' }]} onPress={() => novaOpcao(g)}>
            <Text style={s.txtBranco}>+ {g.eh_tamanho ? 'Tamanho' : g.segue_tamanho ? 'Sabor' : 'Opção'}</Text>
          </TouchableOpacity>
        </View>
      ))}

      <TouchableOpacity style={[s.btn, { backgroundColor: '#555' }]} onPress={novoGrupo}>
        <Text style={s.txtBranco}>+ Novo grupo</Text>
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  box: { backgroundColor: '#FAFAFA', borderRadius: 10, padding: 12, marginTop: 10, borderWidth: 1, borderColor: '#EEE' },
  grupo: { backgroundColor: '#FFF', borderRadius: 10, padding: 10, marginBottom: 10, borderWidth: 1, borderColor: '#E0E0E0' },
  opcao: { borderTopWidth: 1, borderTopColor: '#EEE', paddingVertical: 8 },
  linha: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titulo: { fontSize: 16, fontWeight: 'bold', color: '#222' },
  txt: { color: '#555', fontSize: 14 },
  dica: { color: '#888', fontSize: 12, marginVertical: 4 },
  txtEscuro: { color: '#222', fontWeight: '600' },
  txtBranco: { color: '#FFF', fontWeight: 'bold' },
  input: { backgroundColor: '#F2F2F2', borderRadius: 8, padding: 10, marginBottom: 6, fontSize: 15 },
  inputPeq: { width: 72, marginBottom: 0, padding: 8 },
  btn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, alignItems: 'center', marginTop: 6 },
  seta: { paddingHorizontal: 8, paddingVertical: 6, backgroundColor: '#EEE', borderRadius: 6 },
  remover: { color: '#C62828', fontWeight: 'bold' },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: '#CCC', backgroundColor: '#FFF' },
  chipAtivo: { backgroundColor: '#EA1D2C', borderColor: '#EA1D2C' },
});
