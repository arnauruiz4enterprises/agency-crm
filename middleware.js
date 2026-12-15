// Eleve · enrutado por dominio (Vercel Routing Middleware, se ejecuta antes que los archivos estáticos).
// En los dominios de las modelos solo existen las landings y /go/…: el CRM, config.js y el resto
// de archivos del repositorio no se sirven nunca ahí.
export const config = { matcher: '/:path*' };

function crmHost(host) {
  const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
  const extra = String((typeof process !== 'undefined' && process.env && process.env.CRM_HOSTS) || '')
    .toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  return h.endsWith('.vercel.app') || h === 'localhost' || extra.includes(h);
}

const SITE_HOSTS = ['elevecreators.com', 'www.elevecreators.com'];
const rewrite = (req, path) => new Response(null, { headers: { 'x-middleware-rewrite': new URL(path, req.url).toString() } });

export default function middleware(req) {
  const url = new URL(req.url);
  // Web corporativa de Eleve Creators: en sus dominios solo se sirve /web/ (nunca el CRM ni las landings)
  const host = String(req.headers.get('host') || url.hostname).toLowerCase().replace(/:\d+$/, '');
  if (SITE_HOSTS.includes(host)) {
    if (host.startsWith('www.')) return Response.redirect('https://' + host.slice(4) + url.pathname + url.search, 308);
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\n', { headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'public, max-age=3600' } });
    if (url.pathname === '/' || url.pathname === '/index.html') return rewrite(req, '/web/');
    if (url.pathname === '/web' || url.pathname === '/web/') return;
    return Response.redirect('https://' + host + '/', 308);
  }
  if (crmHost(req.headers.get('host') || url.hostname)) return; // CRM y previews: comportamiento normal
  const p = url.pathname;
  if (p.startsWith('/api/page') || p.startsWith('/api/go') || p.startsWith('/api/img')) return; // destino interno de las reescrituras
  if (p === '/robots.txt') {
    // Los robots de vista previa (Meta, X, Telegram, WhatsApp, Discord, Slack) pueden leer la página y la foto,
    // nunca /go/. Los buscadores y el resto, nada.
    const prev = ['facebookexternalhit', 'Facebot', 'Twitterbot', 'TelegramBot', 'WhatsApp', 'Discordbot', 'Slackbot-LinkExpanding'];
    const txt = prev.map(b => 'User-agent: ' + b).join('\n') + '\nAllow: /\nDisallow: /go/\n\nUser-agent: *\nDisallow: /\n';
    return new Response(txt, { headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'public, max-age=3600' } });
  }
  const im = p.match(/^\/i\/([A-Za-z0-9][A-Za-z0-9\/_.-]{2,200})$/);
  if (im && !im[1].includes('..')) return rewrite(req, '/api/img?p=' + encodeURIComponent(im[1]));
  let m = p.match(/^\/go\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/);
  if (m) return rewrite(req, '/api/go?t=' + encodeURIComponent(m[1]) + (url.searchParams.get('c') ? '&c=' + encodeURIComponent(url.searchParams.get('c')) : ''));
  m = p.match(/^\/([a-z0-9_-]{1,80})?\/?$/i);
  if (m) {
    const q = new URLSearchParams();
    q.set('slug', (m[1] || '').toLowerCase());
    for (const k of ['go', 'e']) if (url.searchParams.get(k)) q.set(k, url.searchParams.get(k));
    return rewrite(req, '/api/page?' + q.toString());
  }
  return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'X-Robots-Tag': 'noindex' } });
}
