import '../lib/gpsEntrega'; // registra a tarefa de GPS em segundo plano
import '../lib/impressoraFundo'; // registra o serviço de impressão com o app minimizado (Android)
import React, { useEffect } from 'react';
import { Platform } from 'react-native';
import { Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import AvisoWebPush from '../components/AvisoWebPush';
import { registrarServiceWorker } from '../lib/webPush';

export default function RootLayout() {
  const caminho = usePathname() || '';
  const papelWeb = caminho.startsWith('/lojista') ? 'loja' : caminho.startsWith('/cliente') ? 'cliente' : null;

  // Versão web (PWA): service worker para notificações e "Adicionar à Tela de Início"
  useEffect(() => { if (Platform.OS === 'web') registrarServiceWorker(); }, []);

  return (
    <>
      {/* SDK 54: Android sempre edge-to-edge; ícones claros sobre o cabeçalho vermelho, escuros na tela de login */}
      <StatusBar style={caminho === '/' || caminho === '' ? 'dark' : 'light'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: '#EA1D2C' },
          headerTintColor: '#FFF',
          headerTitleStyle: { fontWeight: 'bold' },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'SambaFood', headerShown: false }} />
        <Stack.Screen name="cliente" options={{ title: 'Lojas do Bairro' }} />
        <Stack.Screen name="lojista" options={{ title: 'Painel da Loja' }} />
        <Stack.Screen name="entregador" options={{ title: 'Entrega' }} />
        <Stack.Screen name="admin" options={{ title: 'Administração SambaFood' }} />
      </Stack>
      {Platform.OS === 'web' && papelWeb ? <AvisoWebPush papel={papelWeb} /> : null}
    </>
  );
}
