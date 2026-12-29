// Seção "Impressora" na aba Loja (v36).
// Android: escolhe a impressora térmica Bluetooth já pareada no celular. Navegador: usa a impressora do computador.
// Tudo fica salvo só neste aparelho (AsyncStorage).
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, Switch, StyleSheet, Platform, ActivityIndicator } from 'react-native';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import { avisar } from '../lib/avisar';
import { fundoDisponivel, definirFundo, iniciarImpressaoFundo, pararImpressaoFundo, abrirAjusteBateria } from '../lib/impressoraFundo';
import { lerConfigImpressora, salvarConfigImpressora, listarPareadas, imprimirTeste, bluetoothDisponivel } from '../lib/impressora';

const WEB = Platform.OS === 'web';

export default function ImpressoraLoja({ loja }) {
  const [cfg, setCfg] = useState(null);
  const [aparelhos, setAparelhos] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const [testando, setTestando] = useState(false);
  const [ajuda, setAjuda] = useState(false);

  useEffect(() => { lerConfigImpressora().then(setCfg); }, []);

  async function mudar(campos) {
    const novo = await salvarConfigImpressora({ ...cfg, ...campos });
    setCfg(novo);
    // Mantém o modo minimizado em dia com a impressora e o "imprimir sozinho"
    if (fundoDisponivel()) {
      if (novo.fundo && novo.auto && novo.endereco) iniciarImpressaoFundo(loja);
      else pararImpressaoFundo();
    }
  }

  async function mudarFundo(v) {
    const novo = await definirFundo(v, loja);
    if (novo) setCfg(novo);
    if (v && !(cfg.auto && cfg.endereco)) avisar('Quase lá', 'Escolha a impressora e ligue "Imprimir sozinho ao aceitar" para o modo minimizado funcionar.');
  }

  async function buscar() {
    setBuscando(true);
    try {
      const lista = await listarPareadas();
      setAparelhos(lista);
      if (!lista.length) avisar('Nenhuma impressora pareada', 'Pareie a impressora nas configurações de Bluetooth do Android e toque de novo em "Ver impressoras pareadas".');
    } catch (e) {
      avisar('Bluetooth', e.message || 'Não foi possível listar as impressoras.');
    }
    setBuscando(false);
  }

  async function teste() {
    setTestando(true);
    try {
      await imprimirTeste(loja, cfg);
    } catch (e) {
      avisar('Não imprimiu', (e.message || 'Erro') + ' Confira se a impressora está ligada, com papel e perto do celular.');
    }
    setTestando(false);
  }

  if (!cfg) return null;
  const btOk = WEB || bluetoothDisponivel();

  return (
    <View style={st.card}>
      <Text style={st.titulo}>Impressora</Text>
      <Text style={st.txt}>
        {WEB
          ? 'Imprime o pedido na impressora deste computador assim que você aceitar.'
          : 'Imprime o pedido na impressora térmica Bluetooth assim que você aceitar.'}
      </Text>

      {!btOk && (
        <Text style={[st.txt, st.alerta]}>Para imprimir pelo Bluetooth, instale a versão nova do app (APK). Nesta versão a impressão não funciona.</Text>
      )}

      {!WEB && btOk && (
        <>
          <Text style={st.sub}>Impressora escolhida</Text>
          <Text style={st.txt}>{cfg.nome ? cfg.nome : 'Nenhuma ainda.'}</Text>
          <TouchableOpacity style={[st.btn, { backgroundColor: cores.info }]} onPress={buscar} disabled={buscando}>
            {buscando ? <ActivityIndicator color={cores.branco} /> : <Text style={st.btnTxt}>Ver impressoras pareadas</Text>}
          </TouchableOpacity>
          {aparelhos.map((a) => (
            <TouchableOpacity key={a.endereco} style={[st.opcao, cfg.endereco === a.endereco && st.opcaoAtiva]} onPress={() => mudar({ endereco: a.endereco, nome: a.nome })}>
              <Text style={[st.opcaoTxt, cfg.endereco === a.endereco && st.opcaoTxtAtiva]}>{a.nome}</Text>
              <Text style={st.mini}>{a.endereco}</Text>
            </TouchableOpacity>
          ))}
          <Text style={st.mini}>A impressora precisa estar pareada antes, nas configurações de Bluetooth do Android.</Text>
        </>
      )}

      <View style={st.linha}>
        <Text style={[st.txt, { flex: 1 }]}>Imprimir sozinho ao aceitar</Text>
        <Switch value={!!cfg.auto} onValueChange={(v) => mudar({ auto: v })} />
      </View>

      {fundoDisponivel() && (
        <>
          <View style={st.linha}>
            <Text style={[st.txt, { flex: 1 }]}>Continuar imprimindo com o app minimizado</Text>
            <Switch value={!!cfg.fundo} onValueChange={mudarFundo} />
          </View>
          {cfg.fundo ? (
            <>
              <Text style={st.txt}>Fica um aviso fixo "SambaFood imprimindo" na barra. Pode minimizar o app, mas não feche ele pela lista de apps recentes.</Text>
              <TouchableOpacity onPress={abrirAjusteBateria}>
                <Text style={[st.txt, { color: cores.info, fontWeight: 'bold', marginTop: 6 }]}>Se parar de imprimir: tirar o SambaFood da economia de bateria</Text>
              </TouchableOpacity>
            </>
          ) : null}
        </>
      )}

      <Text style={st.sub}>Largura do papel</Text>
      <View style={st.chips}>
        {[58, 80].map((l) => (
          <TouchableOpacity key={l} style={[st.chip, cfg.largura === l && st.chipAtivo]} onPress={() => mudar({ largura: l })}>
            <Text style={[st.chipTxt, cfg.largura === l && st.chipTxtAtivo]}>{l} mm</Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={st.sub}>Vias</Text>
      <View style={st.chips}>
        {[1, 2, 3].map((n) => (
          <TouchableOpacity key={n} style={[st.chip, cfg.copias === n && st.chipAtivo]} onPress={() => mudar({ copias: n })}>
            <Text style={[st.chipTxt, cfg.copias === n && st.chipTxtAtivo]}>{n}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <TouchableOpacity style={[st.btn, { backgroundColor: cores.primaria }]} onPress={teste} disabled={testando || !btOk}>
        <Text style={st.btnTxt}>{testando ? 'Imprimindo...' : 'Imprimir teste'}</Text>
      </TouchableOpacity>

      {WEB && (
        <>
          <TouchableOpacity onPress={() => setAjuda(!ajuda)} style={{ marginTop: espaco.md }}>
            <Text style={[st.txt, { color: cores.info, fontWeight: fonte.peso.negrito }]}>Imprimir sem abrir a janela de impressão {ajuda ? '▲' : '▼'}</Text>
          </TouchableOpacity>
          {ajuda && (
            <View style={{ marginTop: 4 }}>
              <Text style={st.item}>O navegador sempre mostra a janela de impressão, a não ser que o Chrome seja aberto por um atalho especial. No Windows:</Text>
              <Text style={st.item}>1. Deixe a impressora térmica como padrão: Configurações &gt; Bluetooth e dispositivos &gt; Impressoras &gt; escolha a impressora &gt; Definir como padrão.</Text>
              <Text style={st.item}>2. Clique com o botão direito no atalho do Chrome na área de trabalho &gt; Propriedades.</Text>
              <Text style={st.item}>3. No campo Destino, depois de chrome.exe" , deixe um espaço e escreva: --kiosk-printing</Text>
              <Text style={st.item}>4. Clique em OK, feche todas as janelas do Chrome e abra pelo atalho. Entre no painel da loja e use sempre esse atalho.</Text>
              <Text style={st.item}>Pronto: ao aceitar o pedido, ele sai direto na impressora padrão, sem perguntar nada. Sem o atalho, a janela aparece já preenchida e é só clicar em Imprimir.</Text>
            </View>
          )}
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  card: { backgroundColor: cores.superficie, borderRadius: raio.lg, padding: espaco.lg - 2, marginBottom: espaco.md, borderWidth: 1, borderColor: cores.borda, ...sombras.suave, borderLeftWidth: 4, borderLeftColor: cores.info },
  titulo: { fontSize: fonte.tamanho.lg - 1, fontWeight: fonte.peso.negrito, color: cores.texto, marginBottom: espaco.sm - 2 },
  sub: { fontSize: fonte.tamanho.base, fontWeight: fonte.peso.negrito, color: cores.texto, marginTop: espaco.md, marginBottom: 4 },
  txt: { color: cores.textoMedio, fontSize: fonte.tamanho.md, lineHeight: 20 },
  item: { color: cores.textoMedio, fontSize: fonte.tamanho.md, marginBottom: 4, lineHeight: 20 },
  mini: { color: cores.textoSuave, fontSize: 12, marginTop: 2 },
  alerta: { color: cores.erro, fontWeight: fonte.peso.negrito, marginTop: espaco.sm },
  linha: { flexDirection: 'row', alignItems: 'center', marginTop: espaco.md },
  chips: { flexDirection: 'row', gap: espaco.sm },
  chip: { paddingVertical: espaco.sm, paddingHorizontal: espaco.lg - 2, borderRadius: raio.pill, backgroundColor: cores.superficie, borderWidth: 1, borderColor: cores.borda },
  chipAtivo: { backgroundColor: cores.primaria, borderColor: cores.primaria },
  chipTxt: { color: cores.textoMedio, fontWeight: fonte.peso.semi },
  chipTxtAtivo: { color: cores.branco },
  opcao: { marginTop: espaco.sm, padding: espaco.md, borderRadius: raio.md || 10, borderWidth: 1, borderColor: cores.borda },
  opcaoAtiva: { borderColor: cores.primaria, backgroundColor: '#FFF1F2' },
  opcaoTxt: { color: cores.texto, fontWeight: fonte.peso.semi },
  opcaoTxtAtiva: { color: cores.primaria },
  btn: { marginTop: espaco.md, paddingVertical: espaco.md + 1, borderRadius: raio.pill, alignItems: 'center' },
  btnTxt: { color: cores.branco, fontWeight: fonte.peso.negrito },
});
