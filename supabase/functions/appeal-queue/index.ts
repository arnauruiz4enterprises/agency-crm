// Eleve Creators CRM · Cola de apelaciones (Supabase Edge Function "appeal-queue")
// La usa la tarea programada de Claude que escribe las apelaciones de los vídeos retirados.
//   GET  ?limit=5            → normas + vídeos retirados sin apelación (contexto del vídeo y link temporal de descarga)
//   POST {id, verdict, analysis, reason, text}  → guarda la apelación en la variación (el CRM la enseña en «Apelaciones»)
//   POST {id, fail:'motivo'}                    → apunta un intento fallido (tras 3 deja de salir en la cola)
// Autorización: cabecera x-key = token de _zernio_fnkey con scope 'appeal'. Solo lee/escribe campos appeal_* de variaciones retiradas.
import { createClient } from "npm:@supabase/supabase-js@2";
function serviceKey(): string { const k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"); if (k) return k; const all = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); return String(all.default || Object.values(all)[0] || ""); }
const sb = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const VERDICTS = ["Apelable", "Dudoso", "No recomendable"];
// otras versiones de la misma toma (mismo contenido en otras cuentas o variaciones): sirven para saber si alguna ya volvió
async function versions(id: string, ref: string | null) {
  if (!ref) return [];
  const { data } = await sb.from("docs").select("id,data").eq("col", "variations").eq("data->>content_ref", ref).neq("id", id).limit(12);
  return (data || []).filter((x: any) => x.data.vstatus === "Posted").map((x: any) => ({ name: x.data.name, account: Array.isArray(x.data.accounts) ? x.data.accounts[0] : null, state: x.data.removed === "Removed by IG" ? "retirado" : x.data.restored_at ? "devuelto tras retirada el " + x.data.restored_at : x.data.removed === "Removed by us" ? "archivado por nosotros" : "publicado", appeal_status: x.data.appeal_status || null, post_link: x.data.ig_link || null }));
}
const cut = (v: unknown, n: number) => String(v == null ? "" : v).slice(0, n);
Deno.serve(async (req) => {
  try {
    const key = req.headers.get("x-key") || "";
    if (key.length < 32) return json({ error: "No autorizado" }, 401);
    const { data: t } = await sb.from("_zernio_fnkey").select("exp,scope").eq("token", key).maybeSingle();
    if (!t || !(Date.parse(t.exp || "") > Date.now())) return json({ error: "No autorizado" }, 401);
    // token temporal de administración: solo sirve para sustituir las normas
    if (t.scope === "appeal-admin") {
      if (req.method !== "POST" || new URL(req.url).searchParams.get("set") !== "rules") return json({ error: "No autorizado" }, 401);
      const v = (await req.text()).trim(); if (v.length < 200) return json({ error: "Normas demasiado cortas" }, 400);
      const { error } = await sb.from("_appeal_cfg").upsert({ k: "rules", v, updated_at: new Date().toISOString() }); return error ? json({ error: error.message }, 500) : json({ ok: true, chars: v.length });
    }
    if (t.scope !== "appeal") return json({ error: "No autorizado" }, 401);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
    if (req.method === "GET") {
      const limit = Math.max(1, Math.min(10, +(new URL(req.url).searchParams.get("limit") || 5)));
      const { data: rules } = await sb.from("_appeal_cfg").select("v").eq("k", "rules").maybeSingle();
      const { data: rows, error } = await sb.rpc("appeal_pending", { p_limit: limit });
      if (error) return json({ error: error.message }, 500);
      const items: any[] = [];
      for (const r of rows || []) {
        const v = r.data || {}, c = r.content || {}, a = r.account || {};
        const path = v.file_key || ((Array.isArray(c.edited_files) ? c.edited_files : []).find((f: any) => f && f.path) || {}).path || null;
        let video_url: string | null = null;
        if (path) { const { data: s } = await sb.storage.from("proposals").createSignedUrl(path, 7200); video_url = (s && s.signedUrl) || null; }
        items.push({ id: r.id, name: v.name, account: a.name || (Array.isArray(v.accounts) ? v.accounts[0] : null), account_bio: cut(a.bio, 300), vertical: v.vertical || c.vertical || null, trial_reel: !!v.trial_reels,
          posted: v.posted || null, removal_date: v.removal_date || null, views: v.views ?? null, post_link: v.ig_link || null,
          instructions: cut(v.instructions || c.instructions, 4000), concept: cut(c.concept, 500), tags: c.tags || v.tags || null, video_url, video_file: path ? String(path).split("/").pop() : null, other_versions: await versions(r.id, v.content_ref) });
      }
      return json({ ok: true, today, rules: (rules && rules.v) || "", items });
    }
    if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
    let b: any = {}; try { b = await req.json(); } catch (_) { /* */ }
    const id = String(b.id || "");
    const { data: row } = await sb.from("docs").select("id,data").eq("col", "variations").eq("id", id).maybeSingle();
    if (!row || row.data.removed !== "Removed by IG") return json({ error: "Esa variación no está retirada" }, 400);
    if (b.fail) {
      await sb.rpc("docs_merge_service", { p_col: "variations", p_id: id, p_patch: { appeal_try: (+row.data.appeal_try || 0) + 1, appeal_err: cut(b.fail, 300) } });
      return json({ ok: true, noted: true });
    }
    if (!VERDICTS.includes(b.verdict)) return json({ error: "verdict debe ser: " + VERDICTS.join(" | ") }, 400);
    const text = cut(b.text, 2500).trim(), analysis = cut(b.analysis, 2500).trim(), reason = cut(b.reason, 400).trim();
    if (analysis.length < 40 || (b.verdict !== "No recomendable" && (text.length < 40 || !reason))) return json({ error: "Faltan analysis, reason o text" }, 400);
    const st = row.data.appeal_status;
    const patch: any = { appeal_verdict: b.verdict, appeal_analysis: analysis, appeal_reason: reason || null, appeal_text: text || "—", appeal_ai_at: today, appeal_err: null };
    if (!st || st === "Lista" || st === "No recomendable") patch.appeal_status = b.verdict === "No recomendable" ? "No recomendable" : "Lista";
    const { error: e2 } = await sb.rpc("docs_merge_service", { p_col: "variations", p_id: id, p_patch: patch });
    if (e2) return json({ error: e2.message }, 500);
    return json({ ok: true, saved: id });
  } catch (e) { return json({ error: String((e as Error).message || e) }, 500); }
});
