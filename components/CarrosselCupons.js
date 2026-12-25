import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import { copiar } from '../lib/compartilhar';
import { avisar } from '../lib/avisar';

// Cupons em carrossel horizontal (tela inicial e página da loja): passa sozinho
// a cada 4 s, dá pra arrastar. Com muitos cupons, ocupa só uma faixa.
// Sem aoTocar, tocar copia o código. Na loja, aoTocar põe o código no carrinho.
const CORES = [
  ['#EA1D2C', '#FF6B35'],
  ['#2E7D32', '#43A047'],
  ['#6A1B9A', '#AB47BC'],
  ['#E65100', '#FFA000'],
  ['#1565C0', '#42A5F5'],
];

export default function CarrosselCupons({ cupons, aoTocar, naLoja = false }) {
  const { width } = useWindowDimensions();
  const larguraTela = Math.min(width, 700);
  const largura = cupons.length > 1 ? Math.round(larguraTela * 0.78) : larguraTela - 32;
  const passo = largura + 12;
  const ref = useRef(null);
  const [atual, setAtual] = useState(0);
  const mexendo = useRef(false);

  useEffect(() => {
    if (cupons.length < 2) return undefined;
    const t = setInterval(() => {
      if (mexendo.current) return;
      setAtual((i) => {
        const prox = (i + 1) % cupons.length;
        ref.current?.scrollTo({ x: prox * passo, animated: true });
        return prox;
      });
    }, 4000);
    return () => clearInterval(t);
  }, [cupons.length, passo]);

  if (!cupons.length) return null;

  return (
    <View style={{ marginBottom: 14 }}>
      <ScrollView
        ref={ref}
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={passo}
        decelerationRate="fast"
        contentContainerStyle={{ gap: 12, paddingRight: 16 }}
        onScrollBeginDrag={() => { mexendo.current = true; }}
        onScrollEndDrag={() => { setTimeout(() => { mexendo.current = false; }, 3000); }}
        onMomentumScrollEnd={(e) => setAtual(Math.round(e.nativeEvent.contentOffset.x / passo))}
        scrollEventThrottle={100}
        onScroll={(e) => {
          const i = Math.round(e.nativeEvent.contentOffset.x / passo);
          if (i !== atual && i >= 0 && i < cupons.length) setAtual(i);
        }}
      >
        {cupons.map((c, i) => {
          const [cor1, cor2] = CORES[i % CORES.length];
          return (
            <TouchableOpacity
              key={c.id}
              activeOpacity={0.85}
              onPress={async () => {
                if (aoTocar) return aoTocar(c);
                await copiar(c.codigo);
                avisar('Código copiado', `${c.codigo}: cole no campo de cupom ao finalizar o pedido.`);
              }}
              style={[st.card, { width: largura, backgroundColor: cor1 }]}
            >
              <View style={[st.bolha, { backgroundColor: cor2 }]} />
              <View style={[st.bolha2, { backgroundColor: cor2 }]} />
              <Text style={st.valor}>R$ {Number(c.valor_desconto).toFixed(2).replace('.', ',')} OFF</Text>
              <Text style={st.regra} numberOfLines={1}>
                Pedidos a partir de R$ {Number(c.pedido_minimo).toFixed(2).replace('.', ',')}
              </Text>
              <View style={st.rodape}>
                <View style={st.codigoBox}>
                  <Text style={st.codigo}>{c.codigo}</Text>
                </View>
                <Text style={st.onde} numberOfLines={1}>
                  {naLoja
                    ? `${c.cliente_id ? 'Seu cupom de indicação' : c.loja_id ? 'Cupom da loja' : 'Cupom SambaFood'} • toque p/ usar`
                    : `${c.loja_id ? `Só na ${c.lojas?.nome || 'loja'}` : 'Todas as lojas'} • toque p/ copiar`}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
      {cupons.length > 1 && (
        <View style={st.pontos}>
          {cupons.map((c, i) => (
            <View key={c.id} style={[st.ponto, i === atual && st.pontoAtivo]} />
          ))}
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  card: {
    borderRadius: 18, padding: 16, minHeight: 118, overflow: 'hidden', justifyContent: 'space-between',
    elevation: 3, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 3 },
  },
  bolha: { position: 'absolute', width: 140, height: 140, borderRadius: 70, right: -40, top: -50, opacity: 0.55 },
  bolha2: { position: 'absolute', width: 80, height: 80, borderRadius: 40, right: 50, bottom: -45, opacity: 0.35 },
  valor: { color: '#FFF', fontSize: 24, fontWeight: '900' },
  regra: { color: '#FFF', opacity: 0.92, fontSize: 13, marginTop: 2 },
  rodape: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  codigoBox: { backgroundColor: 'rgba(255,255,255,0.95)', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderStyle: 'dashed', borderColor: '#999' },
  codigo: { color: '#222', fontWeight: 'bold', fontSize: 13, letterSpacing: 1 },
  onde: { color: '#FFF', fontSize: 12, flex: 1, opacity: 0.95 },
  pontos: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 10 },
  ponto: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#D0D0D0' },
  pontoAtivo: { width: 18, backgroundColor: '#EA1D2C' },
});
