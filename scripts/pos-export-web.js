// Depois do "expo export -p web": coloca no index.html o manifesto do PWA,
// os ícones da Tela de Início (iPhone) e cria o 404.html para as rotas do app.
const fs = require('fs');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');
const base = '/sambafood/app/';
const arq = path.join(dist, 'index.html');
let html = fs.readFileSync(arq, 'utf8');

const extra = [
  `<link rel="manifest" href="${base}manifest.json">`,
  `<link rel="apple-touch-icon" href="${base}apple-touch-icon.png">`,
  `<link rel="icon" type="image/png" sizes="192x192" href="${base}icone-192.png">`,
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="default">',
  '<meta name="apple-mobile-web-app-title" content="SambaFood">',
].join('\n');

if (!html.includes('rel="manifest"')) html = html.replace('</head>', `${extra}\n</head>`);
html = html.replace('httpEquiv=', 'http-equiv=');
html = html.replace('content="width=device-width, initial-scale=1, shrink-to-fit=no"', 'content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover"');
fs.writeFileSync(arq, html);

// GitHub Pages: cada tela do app ganha sua própria pasta (/app/cliente/, /app/lojista/...)
// para o link direto e o "atualizar página" funcionarem.
for (const rota of ['cliente', 'lojista', 'entregador', 'admin']) {
  fs.mkdirSync(path.join(dist, rota), { recursive: true });
  fs.writeFileSync(path.join(dist, rota, 'index.html'), html);
}

// 404.html para a RAIZ do site (o GitHub Pages só usa o 404 da raiz):
// rotas dentro de /sambafood/app/ abrem o app; o resto mostra "página não encontrada".
const guarda = `<script>if(location.pathname.indexOf('${base}')!==0&&location.pathname!=='${base.slice(0, -1)}'){document.addEventListener('DOMContentLoaded',function(){document.body.innerHTML='<div style="font-family:sans-serif;padding:32px;text-align:center"><h2>Página não encontrada</h2><p><a href="/sambafood/">Voltar para o SambaFood</a></p></div>';});window.__semApp=true;}</script>`;
const html404 = html.replace('<head>', `<head>\n${guarda}`).replace(/<script src="([^"]+)" defer><\/script>/, '<script>if(!window.__semApp){var s=document.createElement("script");s.src="$1";s.defer=true;document.head.appendChild(s);}</script>');
fs.writeFileSync(path.join(dist, '404-raiz.html'), html404);
console.log('PWA pronto: manifest, ícones e 404.html');
