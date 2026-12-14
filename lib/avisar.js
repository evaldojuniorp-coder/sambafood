// Avisos que funcionam no celular E no navegador.
// (O Alert.alert do React Native não mostra nada na web.)
import { Alert, Platform } from 'react-native';

export function avisar(titulo, mensagem = '') {
  if (Platform.OS === 'web') {
    window.alert(mensagem ? `${titulo}\n\n${mensagem}` : titulo);
  } else {
    Alert.alert(titulo, mensagem);
  }
}
