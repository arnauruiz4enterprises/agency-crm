// Eleve Creators CRM · Buscar vídeos retirados ahora (Supabase Edge Function "takedown-check")
// La llama el botón «Buscar retirados ahora» de Variations → Videos Taken Down.
// POST {account_id, from:'AAAA-MM-DD', to:'AAAA-MM-DD', dry_run?}  → comprueba en Instagram (HikerAPI) los vídeos de ESA cuenta
// publicados entre esas fechas (máx. 120) y marca como «Removed by IG» los que ya no existen.
// Un vídeo solo se da por retirado si no aparece en 3 intentos seguidos (un «no encontrado» suelto a veces es un fallo pasajero);
// además la revisión diaria lo vuelve a mirar 3 días y lo desmarca sola si reaparece.
// Autorización: sesión de un admin o de un account manager del CRM. Secreto: HIKERAPI_KEY. verify_jwt=false (la sesión se comprueba aquí).
import { createClient } from "npm:@supabase/supabase-js@2";
function serviceKey(): string { const k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"); if (k) return k; const all = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); return String(all.default || Object.values(all)[0] || ""); }
const sb = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const KEY = Deno.env.get("HIKERAPI_KEY") || "";
const DAY = /^\d{4}-\d\d-\d\d$/;
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  try {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u || !u.user) return json({ error: "Sesión no válida" }, 401);
    const { data: prof } = await sb.from("profiles").select("role,display_name").eq("user_id", u.user.id).maybeSingle();
    if (!prof || (prof.role !== "admin" && prof.role !== "manager")) return json({ error: "Sin permiso" }, 403);
    if (!KEY) return json({ error: "Falta el secreto HIKERAPI_KEY" }, 500);
    let b: any = {}; try { b = await req.json(); } catch (_) { /* */ }
    const acc = String(b.account_id || ""), from = String(b.from || ""), to = String(b.to || "");
    if (!acc || !DAY.test(from) || !DAY.test(to) || from > to) return json({ error: "Faltan la cuenta o las fechas" }, 400);
    if ((Date.parse(to) - Date.parse(from)) / 864e5 > 31) return json({ error: "Como mucho 31 días por búsqueda" }, 400);
    const { data: list, error } = await sb.rpc("takedown_list", { p_account: acc, p_from: from, p_to: to });
    if (error) return json({ error: error.message }, 500);
    const L = list || [];
    if (b.dry_run) return json({ ok: true, count: L.length });
    let calls = 0, broke = "";
    const hk = async (code: string) => {
      calls++;
      try {
        const r = await fetch("https://api.hikerapi.com/v2/media/info/by/code?code=" + encodeURIComponent(code), { headers: { "x-access-key": KEY, accept: "application/json" }, signal: AbortSignal.timeout(25000) });
        let data: any = null; try { data = await r.json(); } catch (_) { /* */ }
        if (data && data.exc_type === "InsufficientFunds") broke = "Sin saldo en HikerAPI";
        return { status: r.status, data };
      } catch (e) { return { status: 0, data: { error: String(e) } }; }
    };
    const gone = (x: any) => x.status === 404 && x.data && x.data.exc_type === "MediaNotFound";
    const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : null);
    const until = Date.now() + 120000;
    const found: any[] = [], removed: any[] = []; let errors = 0, skipped = 0;
    let i = 0;
    const run = async () => {
      while (i < L.length) {
        const d = L[i++];
        if (Date.now() > until || broke) { skipped++; continue; }
        let r = await hk(d.code);
        // «no encontrado»: dos comprobaciones más, separadas, antes de darlo por retirado
        for (let k = 0; k < 2 && gone(r); k++) { await new Promise((ok) => setTimeout(ok, 2500)); const r2 = await hk(d.code); if (!gone(r2)) r = r2; }
        const m = r.data && r.data.media_or_ad;
        if (r.status === 200 && m && m.code) found.push({ code: d.code, views: num(m.play_count) ?? num(m.ig_play_count) ?? num(m.view_count), likes: num(m.like_count), comments: num(m.comment_count), shares: num(m.reshare_count), saves: num(m.save_count) });
        else if (gone(r)) removed.push({ id: d.id, name: d.name, posted: d.posted });
        else errors++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, L.length) }, run));
    let marked = 0;
    if (removed.length) { const { data: n, error: e2 } = await sb.rpc("takedown_mark", { p_ids: removed.map((x) => x.id) }); if (e2) return json({ error: e2.message }, 500); marked = +n || 0; }
    for (let k = 0; k < found.length; k += 50) await sb.rpc("views_apply", { p: found.slice(k, k + 50) });
    const out = { ok: true, checked: L.length - skipped, still_up: found.length, removed, marked, errors, skipped, calls, ...(broke ? { stopped: broke } : {}) };
    await sb.from("views_log").insert({ info: { manual: true, by: prof.display_name || u.user.email, account: acc, from, to, ...out, removed: removed.length } });
    return json(out);
  } catch (e) { return json({ error: String((e as Error).message || e) }, 500); }
});
