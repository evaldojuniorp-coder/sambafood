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

// Pergunta de confirmação (Sim/Não) que funciona no celular e no navegador.
// Uso: if (await confirmar('Título', 'Mensagem')) { ... }
export function confirmar(titulo, mensagem = '', textoOk = 'Confirmar') {
  if (Platform.OS === 'web') {
    return Promise.resolve(window.confirm(mensagem ? `${titulo}\n\n${mensagem}` : titulo));
  }
  return new Promise((resolve) => {
    Alert.alert(titulo, mensagem, [
      { text: 'Voltar', style: 'cancel', onPress: () => resolve(false) },
      { text: textoOk, onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}
