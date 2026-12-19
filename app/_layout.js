import '../lib/gpsEntrega'; // registra a tarefa de GPS em segundo plano
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

export default function RootLayout() {
  return (
    <>
      <StatusBar style="dark" />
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
    </>
  );
}
