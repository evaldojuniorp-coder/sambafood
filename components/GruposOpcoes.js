// Editor de grupos de opções de um produto, no painel da loja: serve para qualquer produto
// (marmita "Escolha até 2 carnes", açaí "Acompanhamentos", lanche, pizza com tamanho e sabores...).
// Os modelos só criam um ponto de partida: tudo pode ser renomeado, reordenado, criado e removido depois.
// Os controles de pizza (tamanho, sabores, regra de preço) ficam em "Opções avançadas" de cada grupo.
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Switch, ActivityIndicator } from 'react-native';
import { supabase } from '../lib/supabase';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { avisar, confirmar } from '../lib/avisar';
import { mapaGrupos, MODELO_PIZZA, MODELOS_OPCOES, regraGrupo, saborDoAnuncio } from '../lib/opcoes';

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
  const [nomeNovo, setNomeNovo] = useState('');
  const [avancado, setAvancado] = useState({}); // grupo_id -> aberto/fechado (se o lojista mexeu)
  const [umSabor, setUmSabor] = useState(produto?.sabores_separados !== false);

  // "Este anúncio é de um sabor": o sabor do anúncio já vem marcado para o cliente (ele escolhe só a outra metade)
  async function mudarUmSabor(v) {
    setUmSabor(v);
    const { error } = await supabase.from('produtos').update({ sabores_separados: v }).eq('id', produto.id);
    if (error) { setUmSabor(!v); return avisar('Não deu para salvar', error.message); }
    onMudou && onMudou();
  }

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
    const nome = nomeNovo.trim();
    if (!nome) return avisar('Dê um nome ao grupo', 'Ex.: Escolha a carne, Acompanhamentos, Adicionais, Molhos.');
    const ordem = grupos.length;
    setNomeNovo('');
    rodar(() => supabase.from('produto_grupos').insert({ produto_id: produto.id, loja_id: lojaId, nome, min: 0, max: 1, ordem }));
  }

  // Liga/desliga "Obrigatório": obrigatório = o cliente escolhe pelo menos 1
  const mudarObrigatorio = (g, v) => atualizarGrupo(g, v ? { min: Math.max(1, g.min), max: Math.max(g.max, 1) } : { min: 0 });

  const usaAvancado = (g) => !!g.eh_tamanho || !!g.segue_tamanho || (g.tipo_preco || 'soma') !== 'soma';
  const avancadoAberto = (g) => (avancado[g.id] !== undefined ? avancado[g.id] : usaAvancado(g));

  // Modelos genéricos (marmita, açaí, lanche): cria os grupos e opções de exemplo
  async function usarModelo(chave) {
    const M = MODELOS_OPCOES[chave];
    if (grupos.length > 0) return avisar('Já tem grupos', 'Os modelos só podem ser usados num produto sem grupos. Remova os grupos atuais primeiro.');
    const ok = await confirmar(`Usar modelo ${M.titulo}?`, `Vamos criar: ${M.descricao} Os nomes e preços são só exemplos: depois é só editar, adicionar ou remover à vontade.`, 'Criar');
    if (!ok) return;
    setOcupado(true);
    try {
      for (let i = 0; i < M.grupos.length; i++) {
        const { opcoes, ...campos } = M.grupos[i];
        const { data, error } = await supabase.from('produto_grupos').insert({ produto_id: produto.id, loja_id: lojaId, ordem: i, ...campos }).select();
        if (error) throw error;
        const { error: e2 } = await supabase.from('grupo_opcoes').insert(opcoes.map((o, k) => ({ grupo_id: data[0].id, ordem: k, ...o })));
        if (e2) throw e2;
      }
      avisar('Modelo criado!', 'Agora ajuste os nomes, os limites e os preços do jeito da sua loja.');
    } catch (e) {
      avisar('Não deu para criar o modelo', e.message || 'Tente de novo.');
    } finally {
      setOcupado(false);
      carregar();
    }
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
      avisar('Modelo criado!', 'Agora ajuste os tamanhos, sabores, massas e bordas com os nomes e preços da sua pizzaria.');
    } catch (e) {
      avisar('Não deu para criar o modelo', e.message || 'Tente de novo.');
    } finally {
      setOcupado(false);
      carregar();
    }
  }

  if (!grupos) return <ActivityIndicator style={{ margin: 12 }} color="#EA1D2C" />;
  const gTam = grupos.find((g) => g.eh_tamanho);
  const temSabores = grupos.some((g) => g.segue_tamanho);

  return (
    <View style={s.box}>
      <View style={[s.linha, { justifyContent: 'space-between' }]}>
        <Text style={s.titulo}>Opções do produto</Text>
        {ocupado && <ActivityIndicator color="#EA1D2C" />}
      </View>
      <Text style={s.txt}>Crie grupos de escolhas, como "Escolha a carne", "Acompanhamentos" ou "Adicionais". O cliente escolhe um grupo por tela, nesta ordem.</Text>
      {grupos.length === 0 && (
        <View style={{ marginTop: 8 }}>
          <Text style={[s.txtEscuro, { marginBottom: 4 }]}>Comece por um modelo (dá para editar tudo depois):</Text>
          <View style={[s.linha, { flexWrap: 'wrap' }]}>
            {Object.entries(MODELOS_OPCOES).map(([chave, m]) => (
              <TouchableOpacity key={chave} style={[s.btn, s.btnModelo]} onPress={() => usarModelo(chave)}>
                <Text style={s.txtEscuro}>{m.titulo}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={[s.btn, s.btnModelo]} onPress={modeloPizza}>
              <Text style={s.txtEscuro}>Pizza</Text>
            </TouchableOpacity>
          </View>
          <Text style={s.dica}>Ou crie seus próprios grupos logo abaixo.</Text>
        </View>
      )}

      {temSabores && (
        <View style={s.avancado}>
          <View style={s.linha}>
            <Text style={[s.txtEscuro, { flex: 1 }]}>Este anúncio é de um sabor (ex.: Pizza Calabresa)</Text>
            <Switch value={umSabor} onValueChange={mudarUmSabor} />
          </View>
          {umSabor ? (
            saborDoAnuncio({ ...produto, sabores_separados: true }, grupos) ? (
              <Text style={s.dica}>"{saborDoAnuncio({ ...produto, sabores_separados: true }, grupos).nome}" já vem marcado. O cliente só escolhe a outra metade, sem passar do limite do tamanho.</Text>
            ) : (
              <Text style={[s.dica, { color: '#B3261E' }]}>Coloque na lista de sabores um sabor com o mesmo nome do anúncio (ex.: anúncio "Pizza Calabresa", sabor "Calabresa"). Assim ele já vem marcado e o preço do meio a meio fica certo.</Text>
            )
          ) : (
            <Text style={s.dica}>Anúncio genérico (ex.: Pizza Salgada): o cliente escolhe todos os sabores.</Text>
          )}
        </View>
      )}

      {grupos.map((g, gi) => {
        const aberto = avancadoAberto(g);
        return (
        <View key={g.id} style={s.grupo}>
          <View style={s.linha}>
            <Campo valor={g.nome} style={{ flex: 1, marginBottom: 0, fontWeight: 'bold' }} onSalvar={(v) => v.trim() && atualizarGrupo(g, { nome: v.trim() })} />
            <TouchableOpacity style={s.seta} onPress={() => mover('produto_grupos', grupos, gi, -1)}><Text>▲</Text></TouchableOpacity>
            <TouchableOpacity style={s.seta} onPress={() => mover('produto_grupos', grupos, gi, 1)}><Text>▼</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => removerGrupo(g)}><Text style={s.remover}>Remover</Text></TouchableOpacity>
          </View>

          {g.eh_tamanho ? (
            <Text style={[s.txt, { marginTop: 8 }]}>O cliente escolhe 1 tamanho (obrigatório)</Text>
          ) : (
            <>
              <View style={[s.linha, { marginTop: 8, flexWrap: 'wrap' }]}>
                <Text style={s.txt}>O cliente escolhe</Text>
                {g.min > 0 && (
                  <>
                    <Text style={s.txt}>de</Text>
                    <Campo valor={g.min} style={s.inputMini} keyboardType="number-pad"
                      onSalvar={(v) => { const n = Math.max(1, Math.round(num(v) ?? 1)); atualizarGrupo(g, { min: n, max: Math.max(g.max, n) }); }} />
                  </>
                )}
                <Text style={s.txt}>até</Text>
                <Campo valor={g.max} style={s.inputMini} keyboardType="number-pad"
                  onSalvar={(v) => { const n = Math.min(20, Math.max(1, Math.round(num(v) ?? 1))); atualizarGrupo(g, { max: n, min: Math.min(g.min, n) }); }} />
              </View>
              <View style={[s.linha, { marginTop: 6 }]}>
                <Chip ativo={g.min > 0} onPress={() => g.min === 0 && mudarObrigatorio(g, true)}>Obrigatório</Chip>
                <Chip ativo={g.min === 0} onPress={() => g.min > 0 && mudarObrigatorio(g, false)}>Opcional</Chip>
              </View>
            </>
          )}
          <Text style={s.dica}>Cliente vê: {g.eh_tamanho ? 'Escolha 1' : regraGrupo(g)}{g.segue_tamanho ? ' • o máximo de sabores segue o tamanho escolhido' : ''}</Text>

          <TouchableOpacity onPress={() => setAvancado({ ...avancado, [g.id]: !aberto })} style={{ paddingVertical: 4 }}>
            <Text style={s.linkAvancado}>{aberto ? '▾' : '▸'} Opções avançadas (pizza e tamanhos)</Text>
          </TouchableOpacity>
          {aberto && (
            <View style={s.avancado}>
              <View style={s.linha}>
                <Text style={[s.txt, { flex: 1 }]}>É o grupo de tamanho (P, M, G...)</Text>
                <Switch value={!!g.eh_tamanho} onValueChange={(v) => {
                  if (v && gTam && gTam.id !== g.id) return avisar('Já existe', `"${gTam.nome}" já é o grupo de tamanho.`);
                  atualizarGrupo(g, v ? { eh_tamanho: true, segue_tamanho: false, min: 1, max: 1, tipo_preco: 'soma' } : { eh_tamanho: false });
                }} />
              </View>
              {!g.eh_tamanho && gTam && (
                <View style={s.linha}>
                  <Text style={[s.txt, { flex: 1 }]}>Sabores de pizza (limite e preço por tamanho)</Text>
                  <Switch value={!!g.segue_tamanho} onValueChange={(v) => atualizarGrupo(g, v ? { segue_tamanho: true, max: Math.max(g.max, 4), tipo_preco: g.tipo_preco === 'soma' ? 'maior' : g.tipo_preco } : { segue_tamanho: false })} />
                </View>
              )}
              {!g.eh_tamanho && !gTam && <Text style={s.dica}>Para sabores com preço por tamanho, marque primeiro um grupo como "grupo de tamanho".</Text>}
              {!g.eh_tamanho && (g.max > 1 || g.segue_tamanho) && (
                <View style={[s.linha, { flexWrap: 'wrap' }]}>
                  <Text style={s.txt}>Preço com vários:</Text>
                  <Chip ativo={g.tipo_preco === 'maior'} onPress={() => atualizarGrupo(g, { tipo_preco: 'maior' })}>Mais caro</Chip>
                  <Chip ativo={g.tipo_preco === 'media'} onPress={() => atualizarGrupo(g, { tipo_preco: 'media' })}>Média</Chip>
                  <Chip ativo={(g.tipo_preco || 'soma') === 'soma'} onPress={() => atualizarGrupo(g, { tipo_preco: 'soma' })}>Soma</Chip>
                </View>
              )}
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
                  <Text style={s.txt}>{g.eh_tamanho ? 'Preço a mais R$' : 'Preço R$'}</Text>
                  <Campo valor={Number(o.preco).toFixed(2)} style={s.inputPeq} keyboardType="decimal-pad"
                    onSalvar={(v) => { const n = num(v); if (n == null || n < 0) return avisar('Preço inválido', 'Use por exemplo 8,00.'); atualizarOpcao(o, { preco: n }); }} />
                  {Number(o.preco) === 0 && <Text style={s.dica}>{g.eh_tamanho ? 'sem acréscimo' : 'grátis / incluso'}</Text>}
                </View>
              )}
              {g.eh_tamanho && aberto && (temSabores || o.pedacos) ? (
                <View style={[s.linha, { flexWrap: 'wrap', marginTop: 6 }]}>
                  <Text style={s.txt}>Pedaços</Text>
                  <Campo valor={o.pedacos ?? ''} style={s.inputPeq} keyboardType="number-pad"
                    onSalvar={(v) => { const n = Math.round(num(v) ?? 0); atualizarOpcao(o, { pedacos: n >= 1 && n <= 32 ? n : null }); }} />
                  <Text style={s.txt}>Sabores até</Text>
                  {[1, 2, 3, 4].map((n) => (
                    <Chip key={n} ativo={(o.max_sabores || 1) === n} onPress={() => atualizarOpcao(o, { max_sabores: n })}>{n}</Chip>
                  ))}
                </View>
              ) : null}
              <TouchableOpacity onPress={() => removerOpcao(o)} style={{ alignSelf: 'flex-end', marginTop: 4 }}>
                <Text style={s.remover}>Remover</Text>
              </TouchableOpacity>
            </View>
          ))}
          <TouchableOpacity style={[s.btn, { backgroundColor: '#2E7D32' }]} onPress={() => novaOpcao(g)}>
            <Text style={s.txtBranco}>+ {g.eh_tamanho ? 'Tamanho' : g.segue_tamanho ? 'Sabor' : 'Opção'}</Text>
          </TouchableOpacity>
        </View>
        );
      })}

      <View style={[s.grupo, { marginBottom: 0 }]}>
        <Text style={s.txtEscuro}>Novo grupo de escolhas</Text>
        <TextInput style={[s.input, { marginTop: 6 }]} value={nomeNovo} onChangeText={setNomeNovo} onSubmitEditing={novoGrupo}
          placeholder="Ex.: Escolha a carne, Acompanhamentos, Molhos" />
        <TouchableOpacity style={[s.btn, { backgroundColor: '#555', marginTop: 0 }]} onPress={novoGrupo}>
          <Text style={s.txtBranco}>+ Novo grupo</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  box: { backgroundColor: cores.superficieAlt, borderRadius: raio.md, padding: espaco.md, marginTop: espaco.sm + 2, borderWidth: 1, borderColor: cores.borda },
  grupo: { backgroundColor: cores.superficie, borderRadius: raio.md, padding: espaco.sm + 2, marginBottom: espaco.sm + 2, borderWidth: 1, borderColor: cores.borda },
  opcao: { borderTopWidth: 1, borderTopColor: cores.borda, paddingVertical: espaco.sm },
  linha: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titulo: { fontSize: fonte.tamanho.base + 1, fontWeight: fonte.peso.negrito, color: cores.texto },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md },
  dica: { color: cores.textoSuave, fontSize: fonte.tamanho.sm, marginVertical: 4 },
  txtEscuro: { color: cores.texto, fontWeight: fonte.peso.semi },
  txtBranco: { color: cores.branco, fontWeight: fonte.peso.negrito },
  input: { backgroundColor: cores.superficie, borderRadius: raio.sm, padding: espaco.sm + 2, marginBottom: 6, fontSize: fonte.tamanho.base, color: cores.texto, borderWidth: 1, borderColor: cores.borda },
  inputPeq: { width: 72, marginBottom: 0, padding: 8 },
  inputMini: { width: 52, marginBottom: 0, padding: 8, textAlign: 'center' },
  btnModelo: { backgroundColor: cores.superficie, borderWidth: 1, borderColor: cores.borda },
  linkAvancado: { color: cores.primaria, fontWeight: fonte.peso.semi, fontSize: fonte.tamanho.sm + 1 },
  avancado: { backgroundColor: cores.superficieAlt, borderRadius: raio.sm, padding: 8, marginBottom: 6, gap: 6 },
  btn: { paddingHorizontal: espaco.lg - 2, paddingVertical: espaco.sm + 2, borderRadius: raio.pill, alignItems: 'center', marginTop: 6 },
  seta: { paddingHorizontal: 8, paddingVertical: 6, backgroundColor: cores.superficieAlt, borderRadius: raio.sm },
  remover: { color: cores.erro, fontWeight: fonte.peso.negrito },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: raio.pill, borderWidth: 1, borderColor: cores.borda, backgroundColor: cores.superficie },
  chipAtivo: { backgroundColor: cores.primaria, borderColor: cores.primaria },
});
