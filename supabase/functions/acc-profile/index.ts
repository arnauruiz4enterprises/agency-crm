// Eleve Creators CRM · Foto de perfil y bio de las cuentas (Supabase Edge Function "acc-profile")
//
// Sin Apify: los datos se leen de la página pública del perfil (navegador) y se dejan en la tabla
// _acc_profile_queue (id de la cuenta, bio, URL de la foto, seguidores). Esta función descarga cada foto,
// la guarda en el bucket público "inspo" (pfp/…; las URLs de Instagram/TikTok caducan) y actualiza la cuenta:
// pfp, bio, followers, profile_checked. Solo cambia esos campos (fusión con lo que ya tenga la cuenta).
//
// POST {action:'apply'} con cabecera x-zernio-key = token de _zernio_fnkey con scope 'profile' (o sesión de admin).
// Desplegada con verify_jwt=false (comprueba ella misma la clave o la sesión).

import { createClient } from "npm:@supabase/supabase-js@2";

const BUCKET = "inspo";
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
const URL_ = Deno.env.get("SUPABASE_URL")!;
const sb = createClient(URL_, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-zernio-key", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

async function savePic(id: string, src: string): Promise<string | null> {
  try {
    const r = await fetch(src, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!r.ok) return null;
    const ct = r.headers.get("content-type") || "image/jpeg";
    if (!ct.startsWith("image/")) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.length < 500 || b.length > 5_000_000) return null;
    const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : "jpg";
    const path = "pfp/" + id.replace(/[^A-Za-z0-9_-]+/g, "_") + "-" + Date.now().toString(36) + "." + ext;
    const { error } = await sb.storage.from(BUCKET).upload(path, b, { contentType: ct, upsert: true, cacheControl: "31536000" });
    if (error) return null;
    return URL_ + "/storage/v1/object/public/" + BUCKET + "/" + path;
  } catch (_) { return null; }
}

async function apply() {
  const { data: q, error } = await sb.from("_acc_profile_queue").select("*").is("result", null).limit(40);
  if (error) throw error;
  const out: any[] = [];
  for (const x of q || []) {
    const set: Record<string, unknown> = { profile_checked: new Date().toISOString().slice(0, 10) };
    if (x.bio != null && String(x.bio).trim()) set.bio = String(x.bio).trim().slice(0, 500);
    if (x.followers != null) set.followers = Number(x.followers);
    let pic = "sin foto";
    if (x.pic) { const u = await savePic(x.id, x.pic); if (u) { set.pfp = u; pic = "ok"; } else pic = "no se pudo descargar"; }
    const { data: upd, error: e2 } = await sb.rpc("docs_patch", { p_col: "accounts", p_id: x.id, p_set: set, p_unset: [] });
    const res = e2 ? "error: " + e2.message : !upd || !upd.length ? "no existe la cuenta" : "ok · foto " + pic + (set.bio ? " · bio" : "");
    await sb.from("_acc_profile_queue").update({ result: res }).eq("id", x.id);
    out.push({ id: x.id, result: res });
  }
  return { done: out.length, results: out };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Usa POST" }, 405);
  try {
    const hk = req.headers.get("x-zernio-key") || "";
    let ok = false;
    if (hk.length >= 32) {
      const { data: t } = await sb.from("_zernio_fnkey").select("*").eq("token", hk).maybeSingle();
      ok = !!t && t.scope === "profile" && Date.parse(t.exp || "") > Date.now();
    }
    if (!ok) {
      const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(jwt);
      if (!u || !u.user) return json({ error: "No autorizado" }, 401);
      const { data: prof } = await sb.from("profiles").select("role").eq("user_id", u.user.id).maybeSingle();
      if (!prof || prof.role !== "admin") return json({ error: "Solo admins" }, 403);
    }
    const b = await req.json().catch(() => ({}));
    if (b.action !== "apply") return json({ error: "Acción desconocida" }, 400);
    return json(await apply());
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
