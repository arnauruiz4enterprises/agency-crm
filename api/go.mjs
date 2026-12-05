// Eleve · salida de un botón: /go/<token>.
// 1) comprueba la firma y la caducidad del token; 2) si el botón está protegido (OnlyFans / +18)
// exige la verificación humana de Cloudflare; 3) registra el clic y redirige (302) al destino.
import { loadCfg, rpc, readToken, classify, tsFor, turnstileOk, esc, htmlHeaders, CSS, notFound } from './_lb.mjs';

export const config = { runtime: 'edge' };

const T = {
  es: { t: 'Comprobación rápida', p: 'Estamos comprobando que eres una persona. Continuarás automáticamente.', bad: 'No se pudo verificar. Vuelve a intentarlo.', exp: 'Este enlace ha caducado', expP: 'Vuelve a la página para continuar.', back: 'Volver' },
  en: { t: 'Quick check', p: "We're checking you're human. You'll continue automatically.", bad: "We couldn't verify you. Please try again.", exp: 'This link has expired', expP: 'Go back to the page to continue.', back: 'Go back' },
};

function page(lang, inner, status, script) {
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer"><title>${esc(T[lang].t)}</title><style>${CSS}</style></head>
<body><main>${inner}</main>${script || ''}</body></html>`;
  return new Response(html, { status, headers: htmlHeaders() });
}

function challenge(ts, tok, d, failed) {
  const lang = d.l === 'es' ? 'es' : 'en', t = T[lang];
  const inner = `<form class="gate" method="POST" action="/go/${esc(tok)}"><h2>${esc(t.t)}</h2><p>${esc(t.p)}</p>
${failed ? `<p class="err" role="alert">${esc(t.bad)}</p>` : ''}
<div id="tsw"><div class="cf-turnstile" data-sitekey="${esc(ts.site)}" data-theme="dark" data-callback="lbOk"></div></div>
<noscript><p class="err">JavaScript is required.</p></noscript></form>`;
  const script = `<script>function lbOk(t){setTimeout(function(){location.replace(location.pathname+'?c='+encodeURIComponent(t))},200)}</script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`;
  return page(lang, inner, failed ? 403 : 200, script);
}

function expired(d) {
  const lang = d && d.l === 'es' ? 'es' : 'en', t = T[lang];
  const back = '/' + (d && /^[a-z0-9_-]{1,80}$/.test(d.s || '') ? d.s : '');
  return page(lang, `<div class="gate"><h2>${esc(t.exp)}</h2><p>${esc(t.expP)}</p><a class="btn" href="${esc(back)}">${esc(t.back)}</a></div>`, 410);
}

export default async function handler(req) {
  const cfg = loadCfg();
  if (!cfg.sbUrl || !cfg.sbKey || !cfg.serverKey || !cfg.signing) { console.error('link engine: missing configuration'); return notFound(503); }
  if (req.method !== 'GET' && req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  const url = new URL(req.url);
  const tok = url.searchParams.get('t') || '';
  const d = await readToken(cfg, tok);
  if (!d || typeof d.v !== 'string' || typeof d.p !== 'string' || typeof d.b !== 'string') return expired(null);

  const c = classify(req);
  const gated = d.g === 1;
  let cap = url.searchParams.get('c');
  if (req.method === 'POST') {
    try { const f = await req.formData(); cap = f.get('cf-turnstile-response'); } catch (e) { cap = null; }
  }
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || url.host).toLowerCase().replace(/:\d+$/, '');
  const ts = gated ? await tsFor(cfg, host) : null;
  if (gated) {
    if (!ts.secret || !ts.site) {
      console.error('link engine: Turnstile not configured; gated click allowed without check');
    } else if (!cap) {
      if (c.bot) { try { await rpc(cfg, 'lb_block', { p_key: cfg.serverKey, p_page: d.p }); } catch (e) {} }
      return challenge(ts, tok, d, false);
    } else if (!(await turnstileOk(ts, cap, c.ip))) {
      try { await rpc(cfg, 'lb_block', { p_key: cfg.serverKey, p_page: d.p }); } catch (e) {}
      return challenge(ts, tok, d, true);
    }
  }
  let dest = null;
  try {
    dest = await rpc(cfg, 'lb_go', { p_key: cfg.serverKey, p_visit: d.v, p_page: d.p, p_button: d.b, p_verified: gated && !!(ts && ts.secret) });
  } catch (e) { console.error('lb_go', e.message); return notFound(503); }
  if (typeof dest !== 'string' || !/^https:\/\//.test(dest)) return expired(d);
  return new Response(null, {
    status: 302,
    headers: { Location: dest, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' },
  });
}
