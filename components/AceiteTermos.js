// Caixinha "Li e aceito os Termos de Uso e a Política de Privacidade".
import React from 'react';
import { View, Text, TouchableOpacity, Linking } from 'react-native';
import { SITE_SAMBAFOOD } from '../lib/links';

export const VERSAO_TERMOS = '2026-12-31b';

export default function AceiteTermos({ marcado, onAlternar, cor = '#2E7D32' }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginVertical: 10, alignSelf: 'stretch' }}>
      <TouchableOpacity onPress={onAlternar} accessibilityRole="checkbox" accessibilityState={{ checked: !!marcado }}
        style={{ width: 24, height: 24, borderRadius: 4, borderWidth: 2, borderColor: cor, backgroundColor: marcado ? cor : 'transparent', alignItems: 'center', justifyContent: 'center', marginRight: 10, marginTop: 1 }}>
        {marcado ? <Text style={{ color: '#FFF', fontWeight: 'bold', fontSize: 15 }}>✓</Text> : null}
      </TouchableOpacity>
      <Text style={{ flex: 1, fontSize: 14, color: '#333', lineHeight: 20 }} onPress={onAlternar}>
        Li e aceito os{' '}
        <Text style={{ color: cor, fontWeight: 'bold', textDecorationLine: 'underline' }} onPress={() => Linking.openURL(`${SITE_SAMBAFOOD}/termos.html`)}>Termos de Uso</Text>
        {' '}e a{' '}
        <Text style={{ color: cor, fontWeight: 'bold', textDecorationLine: 'underline' }} onPress={() => Linking.openURL(`${SITE_SAMBAFOOD}/privacidade.html`)}>Política de Privacidade</Text>
        .
      </Text>
    </View>
  );
}
