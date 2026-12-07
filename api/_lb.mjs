// Eleve · motor de links (código compartido por api/page y api/go).
// Se ejecuta en el servidor (Vercel Edge). Nada de este archivo llega al navegador.

const enc = new TextEncoder();

export function env(name) {
  const v = (typeof process !== 'undefined' && process.env && process.env[name]) || '';
  return String(v).trim();
}

export function loadCfg() {
  return {
    sbUrl: env('LB_SUPABASE_URL').replace(/\/+$/, ''),
    sbKey: env('LB_SUPABASE_KEY') || env('LB_STAGING_PUBLISHABLE_KEY'),
    serverKey: env('LB_SERVER_KEY'),
    signing: env('LB_SIGNING_SECRET'),
    tsSite: env('TURNSTILE_SITE_KEY'),
    tsSecret: env('TURNSTILE_SECRET'),
    crmHosts: env('CRM_HOSTS').toLowerCase().split(',').map(s => s.trim()).filter(Boolean),
  };
}

export function isCrmHost(host, cfg) {
  const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
  return h.endsWith('.vercel.app') || h === 'localhost' || cfg.crmHosts.includes(h);
}

export async function rpc(cfg, fn, args) {
  const r = await fetch(cfg.sbUrl + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: { apikey: cfg.sbKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(args),
    cache: 'no-store',
  });
  if (!r.ok) throw new Error('rpc ' + fn + ' ' + r.status);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// ---------- firma HMAC ----------
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uText = s => b64u(enc.encode(s));
const unb64u = s => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return new TextDecoder().decode(Uint8Array.from(b, c => c.charCodeAt(0)));
};
const keyCache = new Map();
async function hmacKey(secret) {
  if (!keyCache.has(secret)) {
    keyCache.set(secret, crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']));
  }
  return keyCache.get(secret);
}
export async function hmac(secret, data) {
  return b64u(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(data)));
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

// Token de un botón: visita + página + botón + caducidad (6 h), firmado.
export async function signToken(cfg, data) {
  const body = b64uText(JSON.stringify({ ...data, x: Date.now() + 6 * 3600 * 1000 }));
  return body + '.' + (await hmac(cfg.signing, 'go.' + body)).slice(0, 32);
}
export async function readToken(cfg, tok) {
  if (typeof tok !== 'string' || tok.length > 600 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{32}$/.test(tok)) return null;
  const [body, sig] = tok.split('.');
  const want = (await hmac(cfg.signing, 'go.' + body)).slice(0, 32);
  if (!sameText(sig, want)) return null;
  let d;
  try { d = JSON.parse(unb64u(body)); } catch (e) { return null; }
  if (!d || typeof d.x !== 'number' || d.x < Date.now()) return null;
  return d;
}

// ---------- visitante ----------
const BOT = /\bbot\b|bot\/|bot;|crawl|spider|slurp|facebookexternalhit|facebot|meta-externalagent|meta-externalfetcher|whatsapp|telegrambot|discordbot|slackbot|skypeuripreview|linkedinbot|embedly|pinterest|redditbot|applebot|bingpreview|google-inspectiontool|lighthouse|headlesschrome|phantomjs|puppeteer|playwright|curl\/|wget\/|python-|python\/|httpclient|okhttp|go-http-client|java\/|axios|node-fetch|scrapy|ahrefs|semrush|mj12|dotbot|petalbot|bytespider|amazonbot|gptbot|claudebot|ccbot|preview/i;

export function classify(req) {
  const ua = req.headers.get('user-agent') || '';
  let ref = '';
  try { ref = new URL(req.headers.get('referer') || '').hostname.toLowerCase(); } catch (e) {}
  const ios = /iPhone|iPad|iPod/i.test(ua);
  const android = /Android/i.test(ua);
  let app = null;
  if (/Barcelona|Threads/i.test(ua)) app = 'threads';
  else if (/Instagram/i.test(ua)) app = 'instagram';
  else if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) app = 'facebook';
  else if (/TikTok|BytedanceWebview|musical_ly|Aweme|trill/i.test(ua)) app = 'tiktok';
  else if (/Snapchat/i.test(ua)) app = 'snapchat';
  else if (/Twitter/i.test(ua) || (ios && /^(t\.co|(mobile\.)?(x|twitter)\.com)$/.test(ref))) app = 'x';
  else if (/LinkedInApp/i.test(ua)) app = 'linkedin';
  else if ((ios && /AppleWebKit/i.test(ua) && !/Safari\//i.test(ua)) || (android && /\bwv\b/.test(ua))) app = 'webview';
  const device = /iPad|Tablet/i.test(ua) ? 'tablet' : (/Mobi|iPhone|Android/i.test(ua) ? 'mobile' : 'desktop');
  const bot = !ua || BOT.test(ua);
  const ip = (req.headers.get('x-real-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0] || '').trim();
  const country = (req.headers.get('x-vercel-ip-country') || '').slice(0, 2).toUpperCase() || null;
  return { ua, ios, android, app, device, bot, ip, country, os: ios ? 'ios' : android ? 'android' : 'other' };
}

export async function visitorHash(cfg, c) {
  const day = new Date().toISOString().slice(0, 10);
  return (await hmac(cfg.signing, 'v.' + day + '|' + c.ip + '|' + c.ua)).slice(0, 32);
}

// ---------- Turnstile ----------
// Widget para un dominio: el asignado en el CRM (tabla lb_turnstile) o, si no hay, el de las variables de Vercel.
export async function tsFor(cfg, host) {
  if (!isCrmHost(host, cfg)) {
    try {
      const w = await rpc(cfg, 'lb_ts_for', { p_key: cfg.serverKey, p_host: host });
      if (w && w.site && w.secret) return { site: w.site, secret: w.secret };
    } catch (e) { console.error('lb_ts_for', e.message); }
  }
  return { site: cfg.tsSite, secret: cfg.tsSecret };
}

export async function turnstileOk(ts, token, ip) {
  if (!ts.secret) return true; // sin configurar: no se bloquea a nadie (se avisa en los logs)
  if (!token || typeof token !== 'string' || token.length > 4096) return false;
  const body = new URLSearchParams({ secret: ts.secret, response: token });
  if (ip) body.set('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    const j = await r.json();
    if (!(j && j.success)) {
      const codes = (j && j['error-codes']) || [];
      // Errores de configuración (clave secreta mal copiada, dominio no autorizado…) se ven en los logs de Vercel.
      if (codes.some(c => /secret|sitekey|internal/.test(c))) console.error('turnstile config error', codes.join(','));
      else console.warn('turnstile rejected', codes.join(','));
    }
    return !!(j && j.success);
  } catch (e) {
    console.error('turnstile siteverify failed', e && e.message);
    return false;
  }
}

// ---------- HTML ----------
export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export function htmlHeaders(extra) {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': [
      "default-src 'none'",
      "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
      "frame-src https://challenges.cloudflare.com",
      "connect-src 'self' https://challenges.cloudflare.com",
      "img-src https: data:",
      "style-src 'unsafe-inline'",
      "form-action 'self' https:",
      "base-uri 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
    ...(extra || {}),
  };
}

export const CSS = `*{box-sizing:border-box}html,body{min-height:100%;margin:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif;background:#0b0b0c;color:#fafafa;-webkit-font-smoothing:antialiased}
#bg{position:fixed;inset:0;background:#0b0b0c center/cover no-repeat;z-index:0}
#bg.blur{filter:blur(22px) brightness(.7);transform:scale(1.15)}
#shade{position:fixed;inset:0;z-index:1;background:linear-gradient(180deg,#0000 30%,#000c 78%,#000 100%)}
main{position:relative;z-index:2;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;padding:24px 18px calc(28px + env(safe-area-inset-bottom))}
.card{width:min(440px,100%);text-align:center}
body.warm #shade{background:#0005}body.warm main{justify-content:center}
body.warm .card{background:#f6efe6;color:#2a211a;border-radius:28px;padding:22px 18px 20px;box-shadow:0 20px 60px #0008}
body.warm .ph{width:100%;aspect-ratio:4/5;border-radius:20px;background:#ddd center/cover no-repeat;margin-bottom:14px}
h1{font-size:30px;margin:0 0 6px;font-weight:800;letter-spacing:-.01em}
.on{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;padding:4px 10px;border-radius:99px;background:#0f2a17;color:#6ee787;margin-bottom:8px}
.on i{width:8px;height:8px;border-radius:50%;background:#2fd35a}
body.warm .on{background:#dff3e3;color:#17703a}
.bio{font-size:15px;line-height:1.45;opacity:.9;margin:0 0 14px;white-space:pre-wrap}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:54px;padding:12px 16px;margin-top:10px;border-radius:16px;border:1px solid #ffffff2e;background:#ffffff1c;color:inherit;font:inherit;font-size:16px;font-weight:700;text-decoration:none;cursor:pointer;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.btn:focus-visible{outline:3px solid #6cb6ff;outline-offset:2px}
.btn.main{background:#00aff0;border-color:#00aff0;color:#fff}
.btn.img{padding:0;overflow:hidden;min-height:0;border:0;display:block}.btn.img img{display:block;width:100%}
.btn.busy{opacity:.6;pointer-events:none}
body.warm .btn{background:#2a211a;color:#f6efe6;border-color:#2a211a}body.warm .btn.main{background:#00aff0;border-color:#00aff0;color:#fff}
.gate{width:min(400px,100%);margin:auto;background:#151517;border:1px solid #2c2c30;border-radius:22px;padding:26px 20px;text-align:center}
.gate .b18{width:64px;height:64px;border-radius:50%;background:#fafafa;color:#0b0b0c;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:20px;margin:0 auto 14px}
.gate h2{margin:0 0 6px;font-size:21px}.gate p{margin:0 0 16px;color:#b5b5ba;font-size:15px;line-height:1.45}
.gate .btn{background:#fafafa;color:#0b0b0c;border-color:#fafafa}.gate .btn.sec{background:none;color:#b5b5ba;border-color:#2c2c30;font-weight:600}
.sheet{position:fixed;inset:0;z-index:9;background:#000b;display:flex;align-items:flex-end;justify-content:center;padding:16px}
.sheet[hidden]{display:none}.sheet .gate{margin:0 0 env(safe-area-inset-bottom)}
#tsw{display:flex;justify-content:center;margin-top:12px;min-height:0}#tsw[hidden]{display:none}
.tip{font-size:13px;color:#b5b5ba;margin-top:12px;line-height:1.4}.err{color:#ff8a8a}
@media (prefers-reduced-motion:no-preference){.btn{transition:transform .12s}.btn:active{transform:scale(.98)}}
body.pf{background:#141416}body.pf main{justify-content:flex-start;padding:16px 0 0}
body.pf #bg{filter:blur(44px) brightness(.55) saturate(1.15);transform:scale(1.25)}
.col{position:relative;width:min(470px,100%);display:flex;flex-direction:column;gap:14px;text-align:center;background:#232325;border-radius:30px 30px 0 0;min-height:calc(100vh - 16px);min-height:calc(100dvh - 16px);padding-bottom:calc(26px + env(safe-area-inset-bottom));overflow:hidden;box-shadow:0 0 60px #0007}
.col>*:not(.hero){margin-left:14px;margin-right:14px}
@media (max-width:500px){body.pf main{padding:0}.col{border-radius:0;min-height:100vh;min-height:100dvh;box-shadow:none}}
.hero{position:relative;background:#232325}
.hero.ph1{aspect-ratio:5/4}.hero img.cv{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% var(--cy,20%)}
.hero.ph1:after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,#23232500 38%,#23232566 58%,#232325d9 82%,#232325 100%)}
.hero .ht{position:relative;z-index:1;padding:28px 16px 4px}.hero.ph1 .ht{position:absolute;left:0;right:0;bottom:0;padding-bottom:6px}
.hero h1{font-size:32px;line-height:1.1;margin:0;font-weight:800;letter-spacing:-.015em;display:flex;align-items:center;justify-content:center;gap:8px;text-shadow:0 2px 14px #0007}
.vf{width:26px;height:26px;flex:none}
.sub{font-size:15px;opacity:.95;display:flex;gap:10px;justify-content:center;align-items:center;margin-top:8px;flex-wrap:wrap;text-shadow:0 1px 8px #0008}
.sub .sep{width:1px;height:18px;background:#ffffff73}
.dot{width:9px;height:9px;border-radius:50%;background:#34c759;display:inline-block;margin-right:-4px}
.pf .bio{margin-top:-4px;margin-bottom:0;opacity:.85}
.soc{display:flex;flex-wrap:wrap;justify-content:center;gap:12px;margin-top:2px;margin-bottom:6px}
.soc a{width:50px;height:50px;border-radius:50%;background:#ffffff26;display:flex;align-items:center;justify-content:center;position:relative;color:#fff;font-weight:700;font-size:13px;text-decoration:none}
.soc a img{width:24px;height:24px;position:absolute;inset:0;margin:auto}
.soc a:has(img) span{display:none}
.feat{position:relative;display:block;border-radius:22px;overflow:hidden;background:#2b2b30;color:#fff;text-decoration:none;min-height:64px;box-shadow:0 6px 24px #0005}
.feat img{width:100%;aspect-ratio:16/10;object-fit:cover;object-position:50% 30%;display:block}
.feat span{position:absolute;left:0;right:0;bottom:0;padding:44px 16px 14px;font-weight:800;font-size:22px;letter-spacing:-.01em;background:linear-gradient(180deg,#0000,#0008);text-shadow:0 1px 10px #0009}
.feat.noimg{background:#00aff0}.feat.noimg span{position:static;display:block;background:none;padding:20px 16px;text-shadow:none}
.col .btn{width:auto;position:relative;margin-top:0;min-height:58px;padding:12px 58px;border:0;border-radius:16px;background:#18181a;font-size:17px;backdrop-filter:none;-webkit-backdrop-filter:none}
.col .btn .bi{position:absolute;left:20px;top:0;bottom:0;margin:auto;width:28px;height:28px}
.col .btn.img{padding:0}
#going{position:fixed;inset:0;z-index:50;background:#141416;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:24px;text-align:center}
#going .gt{margin:10px 0 0;font-size:19px;font-weight:700}#going .gp{margin:0;max-width:300px;font-size:14px;opacity:.7}
.spin{width:36px;height:36px;border:3px solid #ffffff2e;border-top-color:#fff;border-radius:50%;animation:lbSpin .8s linear infinite}
@keyframes lbSpin{to{transform:rotate(360deg)}}
body.going #tsw:not([hidden]){position:fixed;left:0;right:0;top:calc(50% + 90px);z-index:60;margin:0}
.an-pulse{animation:lbPulse 1.8s ease-in-out infinite}
.an-bounce{animation:lbBounce 2.4s ease infinite}
.an-pop{animation:lbPop 2.6s ease infinite}
.an-shake{animation:lbShake 3s ease infinite}
.an-wobble{animation:lbWobble 3s ease-in-out infinite}
.an-glow{animation:lbGlow 2s ease-in-out infinite alternate}
@keyframes lbPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.035)}}
@keyframes lbBounce{0%,45%,100%{transform:translateY(0)}15%{transform:translateY(-9px)}30%{transform:translateY(0)}38%{transform:translateY(-4px)}}
@keyframes lbPop{0%,70%,100%{transform:scale(1)}80%{transform:scale(1.07)}90%{transform:scale(.98)}}
@keyframes lbShake{0%,76%,100%{transform:translateX(0) rotate(0)}79%{transform:translateX(-5px) rotate(-1.5deg)}83%{transform:translateX(5px) rotate(1.5deg)}87%{transform:translateX(-4px) rotate(-1deg)}91%{transform:translateX(3px) rotate(1deg)}95%{transform:translateX(0) rotate(0)}}
@keyframes lbWobble{0%,60%,100%{transform:rotate(0)}68%{transform:rotate(-2.5deg)}76%{transform:rotate(2deg)}84%{transform:rotate(-1.2deg)}92%{transform:rotate(.6deg)}}
@keyframes lbGlow{from{box-shadow:0 0 0 0 #00aff000}to{box-shadow:0 0 22px 3px #00aff0aa}}
@media (prefers-reduced-motion:reduce){[class*="an-"]{animation:none!important}}
.btn .bi{width:20px;height:20px;flex:none}`;

// Iconos de redes (Simple Icons). Si una imagen no carga se ve la abreviatura.
export const SOCIAL = {
  Instagram: ['instagram', 'IG'], TikTok: ['tiktok', 'TT'], X: ['x', 'X'], YouTube: ['youtube', 'YT'], Snapchat: ['snapchat', 'SC'],
  Threads: ['threads', '@'], Facebook: ['facebook', 'f'], Telegram: ['telegram', 'TG'], Reddit: ['reddit', 'r/'], Twitch: ['twitch', 'TW'],
  Kick: ['kick', 'K'], Discord: ['discord', 'DC'], Spotify: ['spotify', 'SP'], 'Apple Music': ['applemusic', '♪'], SoundCloud: ['soundcloud', 'SC'],
  Pinterest: ['pinterest', 'P'], WhatsApp: ['whatsapp', 'WA'], Tumblr: ['tumblr', 't'], Bluesky: ['bluesky', 'BS'], Patreon: ['patreon', 'PT'],
  'Amazon Wishlist': ['amazon', 'AZ'], Fansly: ['', 'FS'], Email: ['', '@'], Website: ['', 'WWW'],
};

export function notFound(status) {
  const body = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>No disponible</title><style>${CSS}</style></head><body><main><div class="gate"><h2>Página no disponible</h2><p>Este enlace no existe o ya no está activo.</p></div></main></body></html>`;
  return new Response(body, { status: status || 404, headers: htmlHeaders() });
}
