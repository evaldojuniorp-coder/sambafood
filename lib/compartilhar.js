// Copiar e compartilhar que funcionam no celular E no navegador.
import { Clipboard, Platform, Share } from 'react-native';
import { avisar } from './avisar';

export async function copiar(texto) {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(texto); return true; } catch (e) { /* cai no modo antigo */ }
  }
  try { Clipboard.setString(texto); return true; } catch (e) { return false; }
}

// No navegador sem "compartilhar" (ex.: computador), copia o texto e avisa.
export async function compartilhar(mensagem) {
  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try { await navigator.share({ text: mensagem }); return; } catch (e) { if (e?.name === 'AbortError') return; }
    }
    await copiar(mensagem);
    avisar('Texto copiado!', 'Cole no WhatsApp, no Instagram ou onde quiser.');
    return;
  }
  try { await Share.share({ message: mensagem }); } catch (e) {}
}
