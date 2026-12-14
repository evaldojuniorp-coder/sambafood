// Contatos: WhatsApp e e-mail do suporte
import { Linking } from 'react-native';
import { avisar } from './avisar';

export const EMAIL_SUPORTE = 'sambafood.app@gmail.com';

// Deixa só os números e coloca o 55 do Brasil quando faltar
export function numeroWhatsApp(telefone) {
  let n = String(telefone || '').replace(/\D/g, '');
  if (!n) return '';
  if (n.startsWith('0')) n = n.replace(/^0+/, '');
  if (n.length === 10 || n.length === 11) n = '55' + n;
  return n;
}

export function abrirWhatsApp(telefone, texto = '') {
  const n = numeroWhatsApp(telefone);
  if (n.length < 12) return avisar('WhatsApp indisponível', 'Este número não está completo.');
  const url = `https://wa.me/${n}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;
  Linking.openURL(url).catch(() => avisar('Não foi possível abrir', 'Verifique se o WhatsApp está instalado.'));
}

export function abrirEmailSuporte(assunto = 'Suporte SambaFood', corpo = '') {
  const url = `mailto:${EMAIL_SUPORTE}?subject=${encodeURIComponent(assunto)}${corpo ? `&body=${encodeURIComponent(corpo)}` : ''}`;
  Linking.openURL(url).catch(() => avisar('Escreva para o suporte', EMAIL_SUPORTE));
}
