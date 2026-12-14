// Eleve Creators CRM · «Ver como» (Supabase Edge Function "view-as")
//
// Un ADMIN pide abrir la vista de otra persona (modelo o equipo) para comprobar qué ve.
// Devuelve un token de un solo uso con el que el CRM abre, en otra pestaña y solo en memoria,
// una sesión de esa persona. El CRM la trata como vista previa: no guarda nada.
// Nunca se puede abrir la vista de otro admin. No envía ningún email.
// Desplegada con verify_jwt=false: la función comprueba ella misma que quien llama es admin.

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

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Usa POST" }, 405);
  try {
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u || !u.user) return json({ error: "No autorizado" }, 401);
    const { data: me } = await sb.from("profiles").select("role").eq("user_id", u.user.id).maybeSingle();
    if (!me || me.role !== "admin") return json({ error: "Solo admins" }, 403);

    const b = await req.json().catch(() => ({}));
    const target = String(b.user_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(target)) return json({ error: "Falta la persona" }, 400);
    if (target === u.user.id) return json({ error: "Esa es tu propia vista" }, 400);
    const { data: prof } = await sb.from("profiles").select("user_id,email,display_name,role,model_id").eq("user_id", target).maybeSingle();
    if (!prof) return json({ error: "No existe ese acceso" }, 404);
    if (prof.role === "admin") return json({ error: "No se puede abrir la vista de otro admin" }, 403);

    const { data: au, error: e1 } = await sb.auth.admin.getUserById(target);
    const email = au?.user?.email || prof.email;
    if (e1 || !email) return json({ error: "No se encontró el email de esa persona" }, 404);
    const { data: link, error: e2 } = await sb.auth.admin.generateLink({ type: "magiclink", email });
    const th = link?.properties?.hashed_token;
    if (e2 || !th) return json({ error: "No se pudo preparar la vista: " + (e2?.message || "sin token") }, 500);
    return json({ ok: true, token_hash: th, role: prof.role, name: prof.display_name || email });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
