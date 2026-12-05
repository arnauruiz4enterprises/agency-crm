// Eleve · fotos de las landings: /i/<ruta> en el dominio de la modelo → bucket público "linkpages".
// Así la página no enlaza directamente a Supabase.
import { loadCfg } from './_lb.mjs';

export const config = { runtime: 'edge' };

export default async function handler(req) {
  const cfg = loadCfg();
  const p = new URL(req.url).searchParams.get('p') || '';
  if (!cfg.sbUrl || !/^[A-Za-z0-9][A-Za-z0-9/_.-]{2,200}$/.test(p) || p.includes('..')) return new Response('Not found', { status: 404 });
  const r = await fetch(cfg.sbUrl + '/storage/v1/object/public/linkpages/' + p.split('/').map(encodeURIComponent).join('/'));
  const type = r.headers.get('content-type') || '';
  if (!r.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return new Response('Not found', { status: 404 });
  return new Response(r.body, {
    status: 200,
    headers: {
      'Content-Type': type,
      'Cache-Control': 'public, max-age=86400, s-maxage=604800, immutable',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
    },
  });
}
