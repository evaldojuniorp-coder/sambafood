// Service worker do SambaFood (versão web / PWA)
// - recebe as notificações (Web Push) e mostra na tela
// - ao tocar na notificação, abre ou traz o app para frente
const BASE = '/sambafood/app/';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Necessário para o navegador oferecer "Instalar app". Não guarda nada em cache:
// o app sempre busca a versão mais nova na internet.
self.addEventListener('fetch', () => {});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { corpo: e.data && e.data.text() }; }
  const titulo = d.titulo || 'SambaFood';
  e.waitUntil((async () => {
    // Mensagem de chat com o app aberto na tela: o próprio app já avisa, não repete aqui
    if (String(d.tag || '').indexOf('chat-') === 0) {
      const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (abertas.some((c) => c.visibilityState === 'visible' && c.url.startsWith(self.location.origin + BASE))) return;
    }
    await self.registration.showNotification(titulo, {
    body: d.corpo || '',
    icon: BASE + 'icone-192.png',
    badge: BASE + 'badge-96.png',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    vibrate: [400, 200, 400],
    data: { url: d.url || BASE },
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const alvo = new URL((e.notification.data && e.notification.data.url) || BASE, self.location.origin).href;
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of abertas) {
      if (c.url.startsWith(self.location.origin + BASE)) {
        await c.focus();
        if ('navigate' in c && c.url !== alvo) { try { await c.navigate(alvo); } catch (err) {} }
        return;
      }
    }
    await self.clients.openWindow(alvo);
  })());
});
