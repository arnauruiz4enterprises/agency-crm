// Eleve Creators CRM · Publicar con Zernio (Supabase Edge Function "zernio")
//
// Acciones (POST JSON):
//   {action:'accounts'}                                  → cuentas conectadas en Zernio (para vincularlas)
//   {action:'link', account_id, zernio_account_id, zernio_platform?, zernio_username?}
//                                                        → guarda el ID de Zernio en la ficha de la cuenta del CRM
//   {action:'post', action_id, dry_run?, scheduled_for?, timezone?}
//                                                        → publica la tarea de posting con el vídeo de su variación
//                                                          (con scheduled_for 'AAAA-MM-DDTHH:mm' + timezone IANA: la programa)
//   {action:'check', action_id}                          → estado del post enviado (link cuando ya está publicado)
//
// Secretos: ZERNIO_API_KEY (obligatorio). Autorización: sesión de un admin del CRM (o de un account manager, solo post/check),
// o cabecera x-zernio-key = token temporal de la tabla _zernio_fnkey (pruebas internas, caduca).
// La función NO marca la tarea como hecha: devuelve el link y el CRM guarda Done + Post Link
// con su lógica normal (variación → Posted, estado de la pieza, etc.).
// Desplegada con verify_jwt=false (la función comprueba ella misma la sesión de admin).

import { createClient } from "npm:@supabase/supabase-js@2";

const API = "https://zernio.com/api/v1";
const BUCKET = "proposals";
const PLAT: Record<string, string> = { Instagram: "instagram", YouTube: "youtube", TikTok: "tiktok", Twitter: "twitter", "Facebook Page": "facebook", Threads: "threads" };
const POST_TYPES = ["Post Reel", "Post", "Post Story"];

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
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-zernio-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

async function zf(path: string, init: RequestInit = {}) {
  const key = Deno.env.get("ZERNIO_API_KEY");
  if (!key) throw new Error("Falta el secreto ZERNIO_API_KEY");
  const r = await fetch(API + path, { ...init, headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", ...(init.headers || {}) } });
  const t = await r.text();
  let j: any = null;
  try { j = JSON.parse(t); } catch (_) { j = { raw: t.slice(0, 500) }; }
  return { ok: r.ok, status: r.status, body: j };
}

async function getDoc(col: string, id: string) {
  const { data, error } = await sb.from("docs").select("id,model,data").eq("col", col).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/* Texto de "POST DESCRIPTION" de las instrucciones: el primer bloque que no esté vacío.
   El bloque termina en la siguiente línea de título (empieza por ** o es una línea en MAYÚSCULAS). */
function postDescription(ins: string): string {
  const L = String(ins || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(div|p)>/gi, "\n").replace(/<[^>]+>/g, "").split("\n");
  const isHead = (l: string) => /^\s*\*\*/.test(l) || /^\s*[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ ·:|-]{3,}$/.test(l.trim());
  for (let i = 0; i < L.length; i++) {
    if (!/POST[\s*]*DESCRIPTION/i.test(L[i])) continue;
    const out: string[] = [];
    const rest = L[i].replace(/^.*?POST[\s*]*DESCRIPTION[\s*|:]*/i, "").trim();
    if (rest) out.push(rest);
    for (let j = i + 1; j < L.length && !isHead(L[j]); j++) out.push(L[j]);
    const t = out.join("\n").replace(/\*\*/g, "").trim();
    if (t) return t.slice(0, 2000);
  }
  return "";
}

async function doPost(actionId: string, dry: boolean, sched?: { at: string; tz: string } | null) {
  const act = await getDoc("actions", actionId);
  if (!act) return { error: "No existe la tarea " + actionId };
  const a = act.data || {};
  if (!POST_TYPES.includes(a.action_type)) return { error: "No es una tarea de posting" };
  if (["Done", "Posted"].includes(a.status)) return { error: "Esta tarea ya está publicada", post_link: a.post_link || null };
  const acc = a.account_id ? await getDoc("accounts", a.account_id) : null;
  if (!acc) return { error: "La tarea no tiene cuenta vinculada" };
  const ad = acc.data || {};
  const zid = ad.zernio_account_id;
  if (!zid) return { error: "La cuenta " + (ad.name || acc.id) + " no está conectada a Zernio" };
  const platform = ad.zernio_platform || PLAT[ad.platform] || PLAT[a.platform];
  if (!platform) return { error: "Plataforma no soportada: " + (ad.platform || a.platform) };
  if (!a.variation_ref) return { error: "La tarea no tiene variación asignada" };
  const v = await getDoc("variations", a.variation_ref);
  if (!v) return { error: "No existe la variación " + a.variation_ref };
  const vd = v.data || {};
  const cdoc = vd.content_ref ? await getDoc("content", String(vd.content_ref)) : null;
  const cd = cdoc?.data || {};
  // vídeo: el de la variación; si no tiene (variaciones antiguas), el editado de su tarea de contenido:
  // el que se llama -v<N> (N = número de la variación) o, si solo hay uno, ese
  let fileKey: string = vd.file_key || "";
  if (!fileKey) {
    const ef: any[] = Array.isArray(cd.edited_files) ? cd.edited_files : [];
    const n = +(vd.vnum || (/^Variation-(\d+)-/i.exec(String(vd.name || "")) || [])[1] || 0);
    const pick = ef.find((f) => n && new RegExp("-v" + n + "\\.", "i").test(String(f?.name || ""))) || (ef.length === 1 ? ef[0] : (n && ef[n - 1]) || null);
    fileKey = pick ? String(pick.path || pick.url || "") : "";
  }
  if (!fileKey) return { error: "No hay vídeo editado: ni la variación ni su tarea de contenido tienen el archivo editado subido" };
  // vídeo con link (variaciones antiguas: Dropbox, Drive): la primera vez se COPIA al almacenamiento del CRM y la
  // variación pasa a usar esa copia. Así Zernio descarga siempre del CRM y no gastamos descargas del link
  // (Dropbox bloquea 24 h los links que se descargan demasiado: error 429).
  if (/^https?:\/\//i.test(fileKey)) {
    let direct = "";
    try {
      const u = new URL(fileKey);
      if (/(^|\.)dropbox\.com$/i.test(u.hostname)) { u.searchParams.delete("dl"); u.searchParams.set("raw", "1"); direct = u.toString(); }
      else if (/(^|\.)drive\.google\.com$/i.test(u.hostname)) {
        // Google Drive: solo sirve un enlace a un archivo (no a una carpeta), compartido con "cualquiera con el enlace"
        const id = (/\/file\/d\/([^/]+)/.exec(u.pathname) || [])[1] || u.searchParams.get("id");
        if (!id) return { error: "El vídeo es un link a una carpeta de Drive, no a un archivo: sube el editado al CRM o pon el link del archivo" };
        direct = "https://drive.google.com/uc?export=download&id=" + encodeURIComponent(id);
      } else direct = u.toString();
    } catch (_) { return { error: "El link del vídeo de la variación no es válido" }; }
    if (!dry) {
      const r = await fetch(direct, { redirect: "follow" });
      if (r.status === 429) return { error: "Dropbox ha bloqueado temporalmente el link de este vídeo por demasiadas descargas (error 429). Se desbloquea solo en unas 24 h; si corre prisa, sube el editado al CRM." };
      const ct = r.headers.get("content-type") || "";
      if (!r.ok) return { error: "No se pudo descargar el vídeo del link (error " + r.status + ")" };
      if (/text\/html/i.test(ct)) return { error: "El link no es una descarga directa del vídeo (devuelve una página web): comprueba que es público o sube el editado al CRM" };
      const buf = new Uint8Array(await r.arrayBuffer());
      const path = (act.model || vd.model || "zernio") + "/" + (vd.content_ref || "sin-tarea") + "/zc-" + String(a.variation_ref).replace(/[^A-Za-z0-9._-]+/g, "_").slice(-60) + ".mp4";
      const { error: upErr } = await sb.storage.from(BUCKET).upload(path, buf, { contentType: ct.startsWith("video/") ? ct : "video/mp4", upsert: true });
      if (upErr) return { error: "No se pudo guardar el vídeo en el CRM: " + upErr.message };
      await sb.from("docs").update({ data: { ...vd, file_key: path, file_key_src: fileKey }, updated_at: new Date().toISOString() }).eq("col", "variations").eq("id", a.variation_ref);
      fileKey = path;
    }
  }
  let mediaUrl = "";
  if (!/^https?:\/\//i.test(fileKey)) {
    // en el CRM: enlace firmado (programado: que siga vivo cuando Zernio lo publique, hasta 14 días)
    const { data: sig, error: sErr } = await sb.storage.from(BUCKET).createSignedUrl(fileKey, sched ? 14 * 86400 : 6 * 3600);
    if (sErr || !sig?.signedUrl) return { error: "No se pudo generar el enlace del vídeo: " + (sErr?.message || "") };
    mediaUrl = sig.signedUrl;
  } else mediaUrl = fileKey; // solo en dry_run

  // POST DESCRIPTION: de la tarea de contenido (la buena); si no tiene, de las copias de la tarea de posting y de la variación (pueden estar desfasadas)
  let content = postDescription(cd.instructions || "");
  if (!content) content = postDescription(a.instructions || "") || postDescription(vd.instructions || "");
  const psd: Record<string, unknown> = {};
  if (platform === "instagram" && a.trial_reels) psd.trialParams = { graduationStrategy: "MANUAL" };
  if (platform === "youtube") psd.title = (content.split("\n")[0] || "#shorts").slice(0, 100);
  if (platform === "tiktok") psd.privacyLevel = "PUBLIC_TO_EVERYONE";
  const body = {
    content: content || undefined,
    mediaItems: [{ type: "video", url: mediaUrl }],
    platforms: [{ platform, accountId: zid, ...(Object.keys(psd).length ? { platformSpecificData: psd } : {}) }],
    ...(sched ? { scheduledFor: sched.at, timezone: sched.tz } : { publishNow: true }),
  };
  const summary = { cuenta: ad.name, plataforma: platform, trial: !!a.trial_reels, variacion: vd.name, texto: content, archivo: fileKey, programado: sched ? sched.at + " " + sched.tz : null };
  if (dry) return { dry_run: true, ...summary };

  const r = await zf("/posts", { method: "POST", body: JSON.stringify(body), headers: { "Idempotency-Key": "eleve-" + actionId + "-" + (+a.zernio_try || 0) } });
  const post = r.body?.post || r.body || {};
  const pl = Array.isArray(post.platforms) ? post.platforms[0] || {} : {};
  const url = pl.platformPostUrl || post.platformPostUrl || r.body?.platformPostUrl || null;
  const st = pl.status || post.status || null;
  const note = r.ok ? (url ? "Publicado con Zernio" : sched ? "Programado con Zernio para " + sched.at.replace("T", " ").slice(0, 16) + " (" + sched.tz + ")" : "Enviado a Zernio (" + (st || "procesando") + ")") : "Error Zernio " + r.status + ": " + (r.body?.error || r.body?.message || JSON.stringify(r.body).slice(0, 300));
  await sb.from("docs").update({ data: { ...a, zernio_post_id: post._id || post.id || null, zernio_note: note, zernio_try: (+a.zernio_try || 0) + (r.ok ? 0 : 1) }, updated_at: new Date().toISOString() }).eq("col", "actions").eq("id", actionId);
  return { ok: r.ok, status: r.status, url, platform_status: st, post_id: post._id || post.id || null, note, ...summary };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Usa POST" }, 405);
  try {
    const hk = req.headers.get("x-zernio-key") || "";
    let viaKey = false;
    let role = "admin";
    if (hk.length >= 32) {
      // clave temporal para pruebas internas: tabla _zernio_fnkey (RLS sin políticas: solo service role)
      const { data: t } = await sb.from("_zernio_fnkey").select("token,exp").eq("token", hk).maybeSingle();
      viaKey = !!t && Date.parse(t.exp || "") > Date.now();
    }
    if (!viaKey) {
      const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(jwt);
      if (!u || !u.user) return json({ error: "No autorizado" }, 401);
      const { data: prof } = await sb.from("profiles").select("role").eq("user_id", u.user.id).maybeSingle();
      if (!prof || (prof.role !== "admin" && prof.role !== "manager")) return json({ error: "Solo admins" }, 403);
      role = prof.role;
    }
    const b = await req.json().catch(() => ({}));
    // el account manager solo puede publicar y comprobar un post; conectar o listar cuentas es cosa del admin
    if (role !== "admin" && b.action !== "post" && b.action !== "check") return json({ error: "Solo admins" }, 403);
    if (b.action === "accounts") {
      const r = await zf("/accounts");
      return json({ ok: r.ok, status: r.status, accounts: r.body?.accounts || r.body });
    }
    if (b.action === "link") {
      const acc = await getDoc("accounts", String(b.account_id || ""));
      if (!acc) return json({ error: "No existe la cuenta" }, 404);
      const d = { ...(acc.data || {}), zernio_account_id: b.zernio_account_id || null, zernio_platform: b.zernio_platform || null, zernio_username: b.zernio_username || null, zernio: b.zernio_account_id ? "Connected" : (acc.data || {}).zernio || null };
      await sb.from("docs").update({ data: d, updated_at: new Date().toISOString() }).eq("col", "accounts").eq("id", acc.id);
      return json({ ok: true, account: acc.id, zernio_account_id: d.zernio_account_id });
    }
    if (b.action === "post") {
      let sched: { at: string; tz: string } | null = null;
      if (b.scheduled_for) {
        const at = String(b.scheduled_for);
        const tz = String(b.timezone || "Europe/Madrid");
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(at)) return json({ error: "Hora de programación no válida (AAAA-MM-DDTHH:mm)" }, 400);
        if (!/^[A-Za-z_]+\/[A-Za-z_\/]+$/.test(tz)) return json({ error: "Zona horaria no válida" }, 400);
        sched = { at: at.length === 16 ? at + ":00" : at, tz };
      }
      return json(await doPost(String(b.action_id || ""), !!b.dry_run, sched));
    }
    if (b.action === "check") {
      // estado de un post ya enviado (cuando Instagram aún lo estaba procesando)
      const act = await getDoc("actions", String(b.action_id || ""));
      const pid = act?.data?.zernio_post_id;
      if (!pid) return json({ error: "La tarea no tiene post de Zernio" }, 404);
      const r = await zf("/posts/" + encodeURIComponent(pid));
      const post = r.body?.post || r.body || {};
      const pl = Array.isArray(post.platforms) ? post.platforms[0] || {} : {};
      const url = pl.platformPostUrl || post.platformPostUrl || null;
      const st = pl.status || post.status || null;
      const err = pl.errorMessage || pl.error || post.error || null;
      return json({ ok: r.ok, status: r.status, url, platform_status: st, error: err ? String(err).slice(0, 300) : null });
    }
    return json({ error: "Acción desconocida" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
