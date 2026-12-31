// Eleve · landing pública (Social o Direct 18+), renderizada en el servidor.
// El HTML nunca contiene los destinos: cada botón apunta a /go/<token firmado>.
import { loadCfg, isCrmHost, rpc, signToken, classify, visitorHash, tsFor, esc, htmlHeaders, CSS, SOCIAL, notFound } from './_lb.mjs';

export const config = { runtime: 'edge' };

const T = {
  es: {
    adultT: 'Contenido para adultos (18+)', adultP: 'Al continuar confirmas que tienes 18 años o más.',
    yes: 'Sí, tengo 18 años o más', exit: 'Salir', back: 'Volver', online: 'Online ahora',
    helpT: 'Ábrelo en tu navegador', helpP: 'Toca ··· arriba a la derecha y elige «Abrir en el navegador».',
    retry: 'Abrir en el navegador', here: 'Continuar aquí',
    opening: 'Abriendo…', openingP: 'Un segundo, estamos comprobando que eres una persona.',
  },
  en: {
    adultT: 'Adults only (18+)', adultP: 'By continuing you confirm you are 18 or older.',
    yes: "Yes, I'm 18+", exit: 'Leave', back: 'Go back', online: 'Online now',
    helpT: 'Open in your browser', helpP: 'Tap ··· at the top right and choose “Open in browser”.',
    retry: 'Open in browser', here: 'Continue here',
    opening: 'Opening…', openingP: 'One second, we are checking that you are human.',
  },
};

const CLIENT = `(function(){'use strict';
var C=JSON.parse(document.getElementById('lbc').textContent),tok=null,wait=[],busy=false,pend=null,inter=false;
function $(s){return document.querySelector(s)}
function acked(){try{return sessionStorage.getItem('lb18')==='1'}catch(e){return false}}
function ack(){try{sessionStorage.setItem('lb18','1')}catch(e){}}
window.lbTs=function(){try{turnstile.render('#ts',{sitekey:C.site,appearance:'interaction-only',
 callback:function(t){tok=t;wait.splice(0).forEach(function(f){f(t)})},
 'expired-callback':function(){tok=null},'error-callback':function(){return true},
 'before-interactive-callback':function(){inter=true;if(document.body.classList.contains('going'))$('#tsw').hidden=false}})}catch(e){}};
function ts(ms){if(!C.site)return Promise.resolve(null);if(tok)return Promise.resolve(tok);
 return new Promise(function(r){wait.push(r);setTimeout(function(){r(null)},ms)})}
function tab(){if(C.app)return null;var w=null;try{w=window.open('','_blank');if(w){w.opener=null;try{var d=w.document;d.title=C.open;d.documentElement.style.background='#141416';d.body.style.cssText='margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#141416;color:#fff;font:600 17px -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif';d.body.textContent=C.open}catch(e){}}}catch(e){w=null}return w}
function unveil(){var g=$('#going');if(g)g.remove();document.body.classList.remove('going');var w=$('#tsw');if(w)w.hidden=true}
function veil(){if(!$('#going')){var g=document.createElement('div'),s=document.createElement('div'),p=document.createElement('p'),q=document.createElement('p');g.id='going';g.setAttribute('role','status');g.setAttribute('aria-live','polite');
 s.className='spin';s.setAttribute('aria-hidden','true');p.className='gt';p.textContent=C.open;q.className='gp';q.textContent=C.openP;g.appendChild(s);g.appendChild(p);g.appendChild(q);document.body.insertBefore(g,document.body.firstChild)}
 document.body.classList.add('going');if(inter)$('#tsw').hidden=false}
function go(a,same){if(busy)return;busy=true;a.classList.add('busy');var g=a.getAttribute('data-g')==='1';
 if(g&&C.site&&!tok&&!same){same=true;veil()}
 var w=same?null:tab();
 ts(g?($('#tsw').hidden?(same?25000:8000):90000):0).then(function(t){var h=a.getAttribute('href');
  if(t&&g){h+='?c='+encodeURIComponent(t);tok=null;try{turnstile.reset('#ts')}catch(e){}}
  var nw=false;if(w&&!w.closed){try{w.location.replace(h);nw=true}catch(e){try{w.close()}catch(x){}}}
  if(!nw)location.href=h;setTimeout(function(){busy=false;a.classList.remove('busy')},nw?800:4000);if(same&&!C.go)setTimeout(unveil,10000)})}
function sheet(id,show){var s=$(id);if(s)s.hidden=!show}
function escapeApp(a){var url=location.origin+location.pathname+'?go='+encodeURIComponent(a.getAttribute('data-id'))+'&e=1',
 s=url.replace(/^https?:\\/\\//,''),x;
 if(C.os==='android')x='intent://'+s+'#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url='+encodeURIComponent(url)+';end';
 else if(C.app==='instagram')x='instagram://extbrowser/?url='+encodeURIComponent(url);
 else if(C.app==='threads')x='barcelona://extbrowser/?url='+encodeURIComponent(url);
 else x='x-safari-'+url;
 var gone=false,h=function(){if(document.visibilityState==='hidden')gone=true};
 document.addEventListener('visibilitychange',h);window.addEventListener('pagehide',h);
 pend=a;setTimeout(function(){if(!gone&&document.visibilityState!=='hidden')sheet('#help',true)},C.os==='ios'?2500:1600);
 location.href=x}
function next(a){if(C.escape&&C.app&&a.getAttribute('data-g')==='1')escapeApp(a);else go(a)}
document.addEventListener('click',function(e){var t=e.target;if(!t||!t.closest)return;
 var a=t.closest('a[data-go]');
 if(a){e.preventDefault();if(a.getAttribute('data-adult')==='1'&&!acked()){pend=a;sheet('#age',true)}else{if(a.getAttribute('data-adult')==='0'&&a.getAttribute('data-g')==='1')ack();next(a)}return}
 if(t.closest('[data-yes]')){ack();sheet('#age',false);if(pend)next(pend);return}
 if(t.closest('[data-no]')){sheet('#age',false);pend=null;return}
 if(t.closest('[data-retry]')){sheet('#help',false);if(pend)escapeApp(pend);return}
 if(t.closest('[data-here]')){sheet('#help',false);if(pend)go(pend);return}
 if(t.closest('[data-exit]')){if(history.length>1)history.back();else location.replace('about:blank')}});
window.addEventListener('pageshow',function(e){if(e.persisted){unveil();busy=false;var b=document.querySelector('a.busy');if(b)b.classList.remove('busy')}});
if(C.go){try{history.replaceState(null,'',location.pathname)}catch(e){}var a=document.querySelector('a[data-go][data-id="'+C.go+'"]');if(a){ack();if(inter)$('#tsw').hidden=false;go(a,true);setTimeout(unveil,30000)}else unveil()}
})();`;

// img:<ruta> → /i/<ruta> (servida desde el dominio de la modelo)
const imgSrc = (v, abs) => (typeof v === 'string' && v.startsWith('img:') ? (abs || '') + '/i/' + v.slice(4) : v);
// Simple Icons: con color usa el de la marca, salvo las marcas negras (no se verían sobre fondo oscuro)
const DARK_BRANDS = new Set(['x', 'tiktok', 'threads', 'applemusic']);
const iconUrl = (slug, color) => 'https://cdn.simpleicons.org/' + slug + (color && !DARK_BRANDS.has(slug) ? '' : '/ffffff');
// Estilo de iconos: mix = redes en blanco y botones en color (como Julia) · color · white
const ANIMS = new Set(['pulse', 'bounce', 'pop', 'shake', 'wobble', 'glow']);
const iconStyle = (p) => (['mix', 'color', 'white'].includes(p.icon_style) ? p.icon_style : p.icon_color ? 'color' : 'mix');

function render(page, toks, c, tsSite, goId, lang, host) {
  const t = T[lang] || T.en;
  const direct = page.format === 'Direct (18+)';
  const warm = page.theme === 'Warm minimal';
  // Vista previa al compartir (Instagram, WhatsApp, Telegram…): la imagen elegida o, si no hay, la portada
  const ogRaw = direct ? null : (page.og_auto || page.og_image || page.photo || null);
  page = { ...page, photo: imgSrc(page.photo), buttons: page.buttons.map(b => ({ ...b, img: imgSrc(b.img) })) };
  const photo = page.photo ? `url(${JSON.stringify(page.photo)})` : '';
  const ist = iconStyle(page);
  const bIcon = (b) => { const ic = SOCIAL[b.platform]; return ic && ic[0] ? `<img class="bi" src="${iconUrl(ic[0], ist !== 'white')}" alt="" onerror="this.remove()">` : ''; };
  const btn = (b) => {
    const a = `href="/go/${esc(toks[b.id])}" data-go data-id="${esc(b.id)}" data-g="${b.main || b.adult ? 1 : 0}" data-adult="${b.adult || b.main ? 1 : 0}"`;
    const an = ANIMS.has(b.anim) ? ' an-' + b.anim : '';
    if (b.img) return `<a class="btn img${an}" ${a} aria-label="${esc(b.label)}"><img src="${esc(b.img)}" alt="${esc(b.label)}"></a>`;
    return `<a class="btn${b.main ? ' main' : ''}${an}" ${a}>${bIcon(b)}${esc(b.label)}</a>`;
  };
  const card = !direct && page.theme !== 'Dark' && page.theme !== 'Warm minimal';
  const attrs = (b) => `href="/go/${esc(toks[b.id])}" data-go data-id="${esc(b.id)}" data-g="${b.main || b.adult ? 1 : 0}" data-adult="${b.adult || b.main ? 1 : 0}"`;
  let body;
  if (card) {
    const main = page.buttons.find(b => b.main);
    const socials = page.buttons.filter(b => b.social);
    const rest = page.buttons.filter(b => !b.main && !b.social);
    const vf = '<svg class="vf" viewBox="0 0 24 24" aria-label="Verified"><path fill="#1d9bf0" d="M12 1.5l2.6 1.9 3.2-.2 1 3 2.7 1.8-.9 3.1.9 3.1-2.7 1.8-1 3-3.2-.2L12 22.5l-2.6-1.9-3.2.2-1-3-2.7-1.8.9-3.1-.9-3.1 2.7-1.8 1-3 3.2.2z"/><path fill="#fff" d="M10.4 15.6l-3.2-3.2 1.4-1.4 1.8 1.8 4.9-4.9 1.4 1.4z"/></svg>';
    const sub = [page.username ? '@' + esc(page.username) : '', page.online ? `<span class="dot"></span>${esc(t.online)}` : ''].filter(Boolean).join('<span class="sep" aria-hidden="true"></span>');
    const icon = (b) => {
      const ic = SOCIAL[b.platform] || ['', (b.platform || b.label || '?').slice(0, 2)];
      const img = ic[0] ? `<img src="${iconUrl(ic[0], ist === 'color')}" alt="" loading="lazy" onerror="this.remove()">` : '';
      return `<a ${attrs(b)} aria-label="${esc(b.label || b.platform)}" title="${esc(b.label || b.platform)}"><span aria-hidden="true">${esc(ic[1])}</span>${img}</a>`;
    };
    const feat = main ? (main.img
      ? `<a class="feat${ANIMS.has(main.anim) ? ' an-' + main.anim : ''}" ${attrs(main)}><img src="${esc(main.img)}" alt="" fetchpriority="high" style="object-position:50% ${Number.isInteger(page.card_y) ? Math.max(0, Math.min(100, page.card_y)) : 30}%"><span>${esc(main.label)}</span></a>`
      : `<a class="feat noimg${ANIMS.has(main.anim) ? ' an-' + main.anim : ''}" ${attrs(main)}><span>${esc(main.label)}</span></a>`) : '';
    const cy = Number.isInteger(page.cover_y) ? Math.max(0, Math.min(100, page.cover_y)) : 20;
    body = `${photo ? `<div id="bg" class="blur" style="background-image:${esc(photo)}"></div>` : ''}<main><div class="col">
<header class="hero${page.photo ? ' ph1' : ''}" style="--cy:${cy}%">${page.photo ? `<img class="cv" src="${esc(page.photo)}" alt="" fetchpriority="high">` : ''}<div class="ht"><h1>${esc(page.name)}${page.verified ? vf : ''}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div></header>
${page.bio ? `<p class="bio">${esc(page.bio)}</p>` : ''}${socials.length ? `<nav class="soc" aria-label="Social">${socials.map(icon).join('')}</nav>` : ''}
${feat}
${rest.map(btn).join('\n')}
<div id="tsw" hidden><div id="ts"></div></div></div></main>
<div class="sheet" id="age" hidden role="dialog" aria-modal="true" aria-labelledby="ageT"><div class="gate"><div class="b18">18+</div><h2 id="ageT">${esc(t.adultT)}</h2><p>${esc(t.adultP)}</p>
<button class="btn" type="button" data-yes>${esc(t.yes)}</button><button class="btn sec" type="button" data-no>${esc(t.back)}</button></div></div>`;
  } else if (direct) {
    const main = page.buttons.find(b => b.id === 'main');
    body = `<main><div class="gate"><div class="b18">18+</div><h2>${esc(t.adultT)}</h2><p>${esc(t.adultP)}</p>
${main ? `<a class="btn" href="/go/${esc(toks.main)}" data-go data-id="main" data-g="1" data-adult="0">${esc(t.yes)}</a>` : ''}
<button class="btn sec" type="button" data-exit>${esc(t.exit)}</button><div id="tsw" hidden><div id="ts"></div></div></div></main>`;
  } else {
    body = `<div id="bg"${warm && photo ? ' class="blur"' : ''}${photo ? ` style="background-image:${esc(photo)}"` : ''}></div><div id="shade"></div>
<main><div class="card">${warm && photo ? `<div class="ph" style="background-image:${esc(photo)}"></div>` : ''}
<h1>${esc(page.name)}</h1>${page.online ? `<div><span class="on"><i></i>${esc(t.online)}</span></div>` : ''}${page.bio ? `<p class="bio">${esc(page.bio)}</p>` : ''}
${page.buttons.map(btn).join('\n')}
<div id="tsw" hidden><div id="ts"></div></div></div></main>
<div class="sheet" id="age" hidden role="dialog" aria-modal="true" aria-labelledby="ageT"><div class="gate"><div class="b18">18+</div><h2 id="ageT">${esc(t.adultT)}</h2><p>${esc(t.adultP)}</p>
<button class="btn" type="button" data-yes>${esc(t.yes)}</button><button class="btn sec" type="button" data-no>${esc(t.back)}</button></div></div>`;
  }
  const help = `<div class="sheet" id="help" hidden role="dialog" aria-modal="true" aria-labelledby="helpT"><div class="gate"><h2 id="helpT">${esc(t.helpT)}</h2><p>${esc(t.helpP)}</p>
<button class="btn" type="button" data-retry>${esc(t.retry)}</button><button class="btn sec" type="button" data-here>${esc(t.here)}</button></div></div>`;
  const conf = JSON.stringify({ site: tsSite || '', escape: !!page.escape, app: c.app, os: c.os, go: goId || null, open: t.opening, openP: t.openingP }).replace(/</g, '\\u003c');
  const title = direct ? (lang === 'es' ? 'Solo adultos' : 'Adults only') : (page.name || '');
  const bodyCls = [card ? 'pf' : warm && !direct ? 'warm' : '', goId ? 'going' : ''].filter(Boolean).join(' ');
  // Las fotos que se ven primero se piden antes que nada (sin esperar al CSS)
  const firstImgs = direct ? [] : [page.photo, (page.buttons.find((b) => b.main) || {}).img].filter(Boolean);
  const preload = firstImgs.map((u) => `<link rel="preload" as="image" href="${esc(u)}" fetchpriority="high">`).join('');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer"><meta name="theme-color" content="#0b0b0c">
<title>${esc(title)}</title><meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}">${ogRaw ? `<meta property="og:image" content="${esc(imgSrc(ogRaw, 'https://' + host))}">${page.og_auto && ogRaw === page.og_auto && page.og_w && page.og_h ? `<meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="${page.og_w}"><meta property="og:image:height" content="${page.og_h}">` : ''}<meta property="og:image:alt" content="${esc(title)}"><meta name="twitter:card" content="summary_large_image">` : ''}
${preload}${tsSite ? '<link rel="preconnect" href="https://challenges.cloudflare.com">' : ''}<style>${CSS}body.going main{position:static;z-index:auto}</style></head><body${bodyCls ? ` class="${bodyCls}"` : ''}>
${goId ? `<div id="going" role="status" aria-live="polite"><div class="spin" aria-hidden="true"></div><p class="gt">${esc(t.opening)}</p><p class="gp">${esc(t.openingP)}</p></div>` : ''}${body}${help}
<script type="application/json" id="lbc">${conf}</script>
<script>${CLIENT}</script>
${tsSite ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=lbTs" async defer></script>' : ''}
</body></html>`;
}

export default async function handler(req) {
  const cfg = loadCfg();
  if (!cfg.sbUrl || !cfg.sbKey || !cfg.serverKey || !cfg.signing) {
    console.error('link engine: missing configuration');
    return notFound(503);
  }
  const url = new URL(req.url);
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || url.host).toLowerCase().replace(/:\d+$/, '');
  const slug = (url.searchParams.get('slug') || '').toLowerCase();
  if (slug && !/^[a-z0-9_-]{1,80}$/.test(slug)) return notFound();
  const anyHost = isCrmHost(host, cfg);
  if (anyHost && !slug) return notFound();
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });

  let page;
  try { page = await rpc(cfg, 'lb_page', { p_key: cfg.serverKey, p_host: host, p_slug: slug, p_any_host: anyHost }); }
  catch (e) { console.error('lb_page', e.message); return notFound(503); }
  if (!page || !Array.isArray(page.buttons)) return notFound();

  const c = classify(req);
  const visit = crypto.randomUUID();
  const entry = url.searchParams.get('e') === '1' ? 'escape' : !slug ? 'root' : 'direct';
  // La comprobación de salud del CRM (funnel-check) no cuenta como visita ni como bot. Sin visita registrada,
  // los botones de esa respuesta no llevan a ningún sitio (lb_go exige la visita), así que imitar este User-Agent no sirve de nada.
  const healthCheck = /^EleveFunnelCheck\//.test(c.ua);
  if (!healthCheck) try {
    await rpc(cfg, 'lb_visit', {
      p_key: cfg.serverKey, p_page: page.id, p_visit: visit,
      p_meta: { host, slug: page.slug, visitor: await visitorHash(cfg, c), app: c.app, device: c.device, country: c.country, bot: c.bot, entry },
    });
  } catch (e) { console.error('lb_visit', e.message); }

  const lang = page.lang === 'es' || page.lang === 'en' ? page.lang : 'en';
  const toks = {};
  for (const b of page.buttons) {
    toks[b.id] = await signToken(cfg, { v: visit, p: page.id, b: b.id, s: page.slug, l: lang, g: b.main || b.adult ? 1 : 0 });
  }
  let goId = url.searchParams.get('go');
  if (!goId || !/^[a-zA-Z0-9_-]{1,80}$/.test(goId) || !toks[goId] || c.app || c.bot) goId = null;
  const ts = await tsFor(cfg, host);
  const html = render(page, toks, c, ts.site, goId, lang, host);
  return new Response(req.method === 'HEAD' ? null : html, { status: 200, headers: htmlHeaders() });
}
