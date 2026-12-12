// Eleve Creators CRM · Salud del tracking de cada cuenta (Supabase Edge Function "funnel-check")
//
// Cada 15 min (pg_cron) y con el botón "Comprobar ahora" del CRM. Para cada link page publicada y asignada a una cuenta:
//   1. Abre el link (https://dominio/slug) como lo haría un visitante: tiene que responder 200 y traer el botón de OnlyFans.
//   2. Revisa la configuración: destino de OnlyFans con código de tracking (/cNN), no repetido en otra cuenta,
//      y que coincide con el "OF Tracking Link" apuntado en la cuenta.
//   3. Mira el tráfico real (personas, sin bots): si entra gente y nadie llega a OnlyFans, o si llegan muchos menos
//      de lo normal, o si las visitas se han hundido.
// Lo que NO se puede saber desde fuera: si el perfil o el código de tracking siguen existiendo dentro de OnlyFans
// (OnlyFans responde igual para cualquier dirección). Eso se detecta por el tráfico real y por los subs.
//
// Resultado: docs col='linkhealth' (id = id de la link page) + doc '_run' con la hora de la última pasada.
// Solo se escribe una fila cuando cambia su estado o cada hora (para refrescar las cifras).
// POST {action:'run'} · cabecera x-zernio-key = token con scope 'funnel' (cron) o sesión de un admin.
// Desplegada con verify_jwt=false (comprueba ella misma la clave o la sesión).

import { createClient } from "npm:@supabase/supabase-js@2";

function serviceKey(): string {
  const k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (k) return k;
  try {
    const all = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const v = all.default || Object.values(all)[0];
    if (v) return String(v);
  } catch (_) { /* nada */ }
  throw new Error("Falta la clave de servicio de Supabase en la función");
}
const sb = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-zernio-key", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const UA = "EleveFunnelCheck/1.0 (bot; salud de links del CRM)";
const normDom = (d: unknown) => String(d || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
const normUrl = (u: unknown) => String(u || "").trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : 0);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string, ua: string, ms = 9000): Promise<{ status: number; body: string; ms: number; err?: string }> {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { "User-Agent": ua, Accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(ms) });
    const body = await r.text();
    return { status: r.status, body, ms: Date.now() - t0 };
  } catch (e) {
    const m = String((e as Error)?.message || e);
    return { status: 0, body: "", ms: Date.now() - t0, err: /timed? ?out|abort/i.test(m) ? "no responde (tiempo agotado)" : /dns|resolve|lookup|not known/i.test(m) ? "el dominio no resuelve (DNS)" : /certificate|ssl|tls/i.test(m) ? "certificado HTTPS no válido" : "no se pudo conectar" };
  }
}
/* el link funciona si responde 200 y trae el botón principal (OnlyFans) firmado */
async function probe(url: string) {
  let last: any = null;
  for (let i = 0; i < 2; i++) {
    const r = await get(url, UA);
    const hasBtn = /href="\/go\/[A-Za-z0-9_.-]+"[^>]*data-id="main"/.test(r.body);
    const site = (/"site":"([^"]*)"/.exec(r.body) || [])[1] || "";
    last = { ...r, ok: r.status === 200 && hasBtn, hasBtn, site };
    if (last.ok) break;
    await sleep(1500);
  }
  return last;
}

type Issue = { lvl: "down" | "warn"; code: string; msg: string };

async function run() {
  const t0 = Date.now();
  const { data: docs, error } = await sb.from("docs").select("col,id,model,data,updated_at").in("col", ["linkpages", "accounts", "linkhealth"]);
  if (error) throw error;
  const { data: st } = await sb.from("docs").select("data").eq("col", "settings").eq("id", "main").maybeSingle();
  const doms: Record<string, string> = (st?.data?.link_domains as any) || {};
  const accounts = new Map<string, any>(), health = new Map<string, any>();
  const pages: any[] = [];
  for (const d of docs || []) {
    if (d.col === "accounts") accounts.set(d.id, d.data || {});
    else if (d.col === "linkhealth") health.set(d.id, d);
    else if (d.data?.pub === "Published" && d.data?.account_id) pages.push({ id: d.id, model: d.model || d.data.model, ...d.data });
  }
  const { data: stats, error: e2 } = await sb.rpc("funnel_health_stats");
  if (e2) throw e2;
  const S = new Map<string, any>((stats || []).map((r: any) => [r.page, r]));

  // OnlyFans responde (una sola petición por pasada)
  const of = await get("https://onlyfans.com/", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", 8000);
  const ofDown = !(of.status >= 200 && of.status < 400);

  const destCount = new Map<string, string[]>();
  for (const p of pages) { const k = normUrl(p.dest); if (k) destCount.set(k, [...(destCount.get(k) || []), p.id]); }

  const out: any[] = [];
  const now = new Date().toISOString();
  let i = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (i < pages.length) {
      const p = pages[i++];
      const acc = accounts.get(p.account_id) || {};
      const host = normDom(p.domain) || normDom(doms[p.model]);
      const url = host ? "https://" + host + "/" + (p.slug || "") : null;
      const issues: Issue[] = [];
      let pr: any = null;
      if (!url) issues.push({ lvl: "down", code: "nodomain", msg: "La página no tiene dominio asignado." });
      else {
        pr = await probe(url);
        if (!pr.ok) {
          issues.push({ lvl: "down", code: "link", msg: pr.status === 0 ? "El link no abre: " + pr.err + "." : pr.status !== 200 ? "El link da error " + pr.status + (pr.status === 404 ? " (página no encontrada: revisa dominio y dirección)" : pr.status >= 500 ? " (fallo del servidor de links)" : "") + "." : "El link abre pero no aparece el botón de OnlyFans." });
        } else if (!pr.site) issues.push({ lvl: "warn", code: "turnstile", msg: "El link funciona, pero sin la verificación anti-bots (Cloudflare Turnstile sin configurar en este dominio)." });
      }
      // configuración del destino
      const dest = String(p.dest || "").trim();
      const m = /^https:\/\/(www\.)?onlyfans\.com\/([A-Za-z0-9._-]+)(\/c\d+)?\/?$/i.exec(dest);
      if (!dest) issues.push({ lvl: "down", code: "nodest", msg: "La página no tiene destino de OnlyFans." });
      else if (!m) issues.push({ lvl: "warn", code: "dest", msg: "El destino no es un link de OnlyFans con el formato esperado: " + dest });
      else if (!m[3]) issues.push({ lvl: "warn", code: "notrack", msg: "El destino va al perfil de OnlyFans sin código de tracking (/cNN): los subs de esta cuenta no se atribuyen." });
      const dup = (destCount.get(normUrl(dest)) || []).filter((x) => x !== p.id);
      if (dest && dup.length) issues.push({ lvl: "warn", code: "dup", msg: "Otra cuenta usa el mismo código de tracking de OnlyFans: los subs de las dos se mezclan." });
      if (dest && acc.of_link && normUrl(acc.of_link) !== normUrl(dest) && normUrl(p.dest_b) !== normUrl(acc.of_link)) issues.push({ lvl: "warn", code: "mismatch", msg: "El OF Tracking Link apuntado en la cuenta (" + String(acc.of_link).replace(/^https?:\/\//, "") + ") no es el que usa el link (" + dest.replace(/^https?:\/\//, "") + ")." });
      if (ofDown) issues.push({ lvl: "warn", code: "ofdown", msg: "OnlyFans no responde ahora mismo" + (of.status ? " (error " + of.status + ")" : "") + "." });
      // tráfico real
      const s = S.get(p.id) || {};
      const v3 = +s.v3 || 0, c3 = +s.c3 || 0, v24 = +s.v24 || 0, c24 = +s.c24 || 0, v7 = +s.v7 || 0, c7 = +s.c7 || 0;
      const r24 = pct(c24, v24), r7 = pct(c7, v7), avg = v7 / 7;
      if (pr?.ok !== false) {
        if ((v3 >= 25 && c3 === 0) || (v24 >= 40 && c24 === 0)) issues.push({ lvl: "down", code: "noclicks", msg: "Entra gente al link pero nadie llega a OnlyFans (" + (v3 >= 25 && c3 === 0 ? v3 + " visitas en 3 h" : v24 + " visitas en 24 h") + ", 0 pasan). Revisa la verificación y el botón." });
        else if (v24 >= 80 && v7 >= 200 && r24 < 0.5 * r7) issues.push({ lvl: "warn", code: "lowrate", msg: "Pasan a OnlyFans muchos menos de lo normal: " + r24 + "% en las últimas 24 h frente a " + r7 + "% habitual." });
        const live = /^Running/i.test(String(acc.status || ""));
        if (live && avg >= 60 && v24 < 0.2 * avg) issues.push({ lvl: "warn", code: "novisits", msg: "Casi no entran visitas: " + v24 + " en 24 h frente a ~" + Math.round(avg) + " al día. ¿Sigue el link en la bio? ¿Cuenta limitada o caída?" });
      }
      const state = issues.some((x) => x.lvl === "down") ? "down" : issues.length ? "warn" : "ok";
      const note = state === "ok" && v24 < 10 ? "Link comprobado. Aún con poco tráfico para validar con visitas reales." : null;
      const prev = health.get(p.id);
      const sig = JSON.stringify([state, issues.map((x) => x.code + x.msg), url, dest]);
      const data = { account_id: p.account_id, model: p.model || null, url, dest, state, issues, note, sig, v3, c3, v24, c24, r24, r7, avg7: Math.round(avg), http: pr?.status ?? null, ms: pr?.ms ?? null,
        since: prev?.data?.state === state && prev?.data?.since ? prev.data.since : now, checked_at: now };
      const stale = !prev || Date.now() - Date.parse(prev.updated_at) > 55 * 60000;
      if (!prev || prev.data?.sig !== sig || stale) {
        const { error: e3 } = await sb.from("docs").upsert({ col: "linkhealth", id: p.id, model: p.model || null, data, updated_at: now }, { onConflict: "col,id" });
        if (e3) console.error("linkhealth", p.id, e3.message);
      }
      out.push({ id: p.id, url, state, issues: issues.map((x) => x.msg), v24, c24, ms: pr?.ms ?? null });
    }
  }));
  // páginas que ya no están publicadas o sin cuenta: su fila sobra
  const keep = new Set(pages.map((p) => p.id));
  const gone = [...health.keys()].filter((k) => k !== "_run" && !keep.has(k));
  if (gone.length) await sb.from("docs").delete().eq("col", "linkhealth").in("id", gone);
  const sum = { at: now, pages: pages.length, down: out.filter((x) => x.state === "down").length, warn: out.filter((x) => x.state === "warn").length, of_ok: !ofDown, ms: Date.now() - t0 };
  await sb.from("docs").upsert({ col: "linkhealth", id: "_run", model: null, data: sum, updated_at: now }, { onConflict: "col,id" });
  return { ...sum, results: out };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Usa POST" }, 405);
  try {
    const hk = req.headers.get("x-zernio-key") || "";
    let ok = false;
    if (hk.length >= 32) {
      const { data: t } = await sb.from("_zernio_fnkey").select("*").eq("token", hk).maybeSingle();
      ok = !!t && t.scope === "funnel" && Date.parse(t.exp || "") > Date.now();
    }
    if (!ok) {
      const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(jwt);
      if (!u || !u.user) return json({ error: "No autorizado" }, 401);
      const { data: prof } = await sb.from("profiles").select("role").eq("user_id", u.user.id).maybeSingle();
      if (!prof || prof.role !== "admin") return json({ error: "Solo admins" }, 403);
    }
    return json(await run());
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
