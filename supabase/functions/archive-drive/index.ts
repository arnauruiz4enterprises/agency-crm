// Eleve Creators CRM · Archivo en Google Drive (Supabase Edge Function "archive-drive")
//
// Qué hace: cuando una tarea de contenido llega a Posted / Archived / Not Done, copia sus vídeos
// (Raw Files = bruto de la modelo, Edited Files = versión editada) a una Unidad compartida de
// Google Drive y guarda el link en la tarea (raw_drive / edited_drive). La limpieza que ya tiene
// el CRM (previewSweep) solo borra un archivo de Supabase cuando la tarea ya tiene ese link,
// así que NUNCA se borra nada que no esté antes copiado y comprobado en Drive.
//
// Carpetas:  <Unidad compartida>/<Modelo>/<AAAA-MM>/<Tarea>/Bruto  y  .../Editado
//
// ESTÁ APAGADA hasta que existan estos secretos (Supabase → Edge Functions → Secrets):
//   ARCHIVE_ENABLED = 1
//   GOOGLE_SA_JSON  = JSON completo de la clave de una cuenta de servicio de Google Cloud
//                     (con la API de Google Drive activada)
//   DRIVE_ROOT_ID   = ID de la Unidad compartida (o de una carpeta dentro de ella) donde la
//                     cuenta de servicio sea "Gestor de contenido"
//   ARCHIVE_KEY     = clave larga aleatoria para la llamada automática (cron)
//
// POST {action:'tick'}                → archiva lo pendiente hasta agotar el tiempo (se puede repetir)
// POST {action:'tick', dry_run:true}  → solo dice qué haría
// POST {action:'tick', ids:[...]}     → solo esas tareas
// Autorización: cabecera x-archive-key = ARCHIVE_KEY, o sesión de un admin del CRM.

import { createClient } from "npm:@supabase/supabase-js@2";

const BUCKET = "proposals";
const ARCHIVE_ST = ["Posted", "Archived", "Not Done"]; // = PURGE_ST del CRM
const BUDGET_MS = 300_000; // la función tiene ~400 s; dejamos margen
const CHUNK = 32 * 1024 * 1024; // múltiplo de 256 KiB (requisito de Drive)
const KINDS = [
  { k: "raw_files", link: "raw_drive", folder: "Bruto", tag: "raw" },
  { k: "edited_files", link: "edited_drive", folder: "Editado", tag: "edited" },
] as const;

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
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-archive-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const hasLink = (u: unknown) => /^https?:\/\/\S+/.test(String(u || "").trim());
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- Google: token de la cuenta de servicio ---------- */
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uStr = (s: string) => b64u(new TextEncoder().encode(s));
let TOKEN: { t: string; exp: number } | null = null;
async function gToken(): Promise<string> {
  if (TOKEN && TOKEN.exp > Date.now() + 60_000) return TOKEN.t;
  const sa = JSON.parse(Deno.env.get("GOOGLE_SA_JSON") || "{}");
  if (!sa.client_email || !sa.private_key) throw new Error("GOOGLE_SA_JSON no es una clave de cuenta de servicio válida");
  const now = Math.floor(Date.now() / 1000);
  const head = b64uStr(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64uStr(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/drive", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const pem = String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head + "." + claim)));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: head + "." + claim + "." + b64u(sig) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error("Google no dio token: " + (j.error_description || j.error || r.status));
  TOKEN = { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return TOKEN.t;
}

async function drive(path: string, init: RequestInit = {}, base = "https://www.googleapis.com/drive/v3") {
  const sep = path.includes("?") ? "&" : "?";
  const r = await fetch(base + path + sep + "supportsAllDrives=true", { ...init, headers: { Authorization: "Bearer " + (await gToken()), ...(init.headers || {}) } });
  return r;
}
async function driveJson(path: string, init: RequestInit = {}) {
  const r = await drive(path, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Drive " + r.status + ": " + ((j.error && j.error.message) || "error"));
  return j;
}

/* ---------- carpetas ---------- */
const clean = (s: string) => String(s || "").replace(/[\/\\]/g, "-").replace(/\s+/g, " ").trim().slice(0, 120) || "Sin nombre";
const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
const folderCache = new Map<string, string>();
async function folder(name: string, parent: string): Promise<string> {
  const n = clean(name), ck = parent + "/" + n;
  if (folderCache.has(ck)) return folderCache.get(ck)!;
  const found = await driveJson("/files?includeItemsFromAllDrives=true&corpora=allDrives&fields=files(id)&q=" +
    encodeURIComponent(`name='${q(n)}' and '${parent}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`));
  let id = found.files && found.files[0] && found.files[0].id;
  if (!id) {
    const made = await driveJson("/files?fields=id", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: n, parents: [parent], mimeType: "application/vnd.google-apps.folder" }) });
    id = made.id;
  }
  folderCache.set(ck, id);
  return id;
}
const folderLink = (id: string) => "https://drive.google.com/drive/folders/" + id;
const fileLink = (id: string) => "https://drive.google.com/file/d/" + id + "/view";

/* ---------- subir un archivo de Storage a Drive (por trozos, sin cargarlo entero en memoria) ---------- */
async function existing(name: string, parent: string, size: number) {
  const j = await driveJson("/files?includeItemsFromAllDrives=true&corpora=allDrives&fields=files(id,size)&q=" +
    encodeURIComponent(`name='${q(name)}' and '${parent}' in parents and trashed=false`));
  return arr(j.files).find((f) => +f.size === size) || null;
}
async function upload(f: any, parent: string): Promise<{ id: string; size: number }> {
  const name = clean(f.name || String(f.path).split("/").pop() || "archivo");
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(f.path, 3600);
  if (error || !data) throw new Error("No se encuentra en Storage: " + f.path);
  const src = await fetch(data.signedUrl);
  if (!src.ok || !src.body) throw new Error("No se pudo leer de Storage: " + f.path);
  const total = +(src.headers.get("content-length") || f.size || 0);
  if (!total) throw new Error("Tamaño desconocido: " + f.path);
  const prev = await existing(name, parent, total); // reintento tras un corte: no duplicar
  if (prev) { await src.body.cancel(); return { id: prev.id, size: total }; }
  const type = f.type || src.headers.get("content-type") || "application/octet-stream";
  const init = await drive("/files?uploadType=resumable&fields=id,size", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type, "X-Upload-Content-Length": String(total) },
    body: JSON.stringify({ name, parents: [parent] }),
  }, "https://www.googleapis.com/upload/drive/v3");
  const session = init.headers.get("location");
  if (!init.ok || !session) throw new Error("Drive no abrió la subida (" + init.status + ")");
  const reader = src.body.getReader();
  let buf: Uint8Array[] = [], have = 0, sent = 0, done = false, result: any = null;
  while (!result) {
    while (have < CHUNK && !done) { const r = await reader.read(); if (r.done) done = true; else { buf.push(r.value); have += r.value.length; } }
    const take = done ? have : CHUNK;
    const part = new Uint8Array(take);
    let o = 0; const rest: Uint8Array[] = [];
    for (const b of buf) { if (o + b.length <= take) { part.set(b, o); o += b.length; } else if (o < take) { const n = take - o; part.set(b.subarray(0, n), o); o += n; rest.push(b.subarray(n)); } else rest.push(b); }
    buf = rest; have -= take;
    const last = done && have === 0;
    const r = await fetch(session, { method: "PUT", headers: { "Content-Length": String(take), "Content-Range": `bytes ${sent}-${sent + take - 1}/${total}` }, body: part });
    sent += take;
    if (r.status === 308) { if (last) throw new Error("Drive no cerró la subida"); await r.body?.cancel(); continue; }
    if (!r.ok) throw new Error("Drive cortó la subida (" + r.status + ")");
    result = await r.json();
  }
  if (+result.size !== total) throw new Error("Tamaño distinto en Drive (" + result.size + " ≠ " + total + "): " + f.path);
  return { id: result.id, size: total };
}

/* ---------- escribir en la tarea sin pisar lo demás ---------- */
async function patch(id: string, p: Record<string, unknown>) {
  const { error } = await sb.rpc("docs_merge", { p_col: "content", p_id: id, p_patch: p });
  if (error) throw new Error("No se pudo guardar en la tarea: " + error.message);
}
async function fresh(id: string) {
  const { data } = await sb.from("docs").select("data").eq("col", "content").eq("id", id).maybeSingle();
  return (data && data.data) || {};
}

const month = (d: any) => {
  for (const k of ["posted_date", "post_date", "due", "recorded_date"]) { const v = String(d[k] || ""); if (/^\d{4}-\d{2}/.test(v)) return v.slice(0, 7); }
  return today().slice(0, 7);
};
const pending = (d: any) => KINDS.filter((K) => arr(d[K.k]).some((a) => a && a.path) && !hasLink(d[K.link]));

async function tick(opts: { dry?: boolean; ids?: string[] }) {
  const t0 = Date.now();
  const root = Deno.env.get("DRIVE_ROOT_ID") || "";
  if (!root) throw new Error("Falta DRIVE_ROOT_ID");
  let qy = sb.from("docs").select("id,model,data").eq("col", "content").in("data->>status", ARCHIVE_ST);
  if (opts.ids && opts.ids.length) qy = qy.in("id", opts.ids);
  const { data: rows, error } = await qy;
  if (error) throw new Error(error.message);
  const todo = (rows || []).filter((r: any) => pending(r.data).length);
  const { data: ms } = await sb.from("docs").select("id,data").eq("col", "models");
  const mName = new Map((ms || []).map((m: any) => [m.id, (m.data && (m.data.name || m.data.title)) || m.id]));
  const out = { enabled: true, pending: todo.length, tasks_done: 0, files: 0, bytes: 0, errors: [] as string[], plan: [] as any[], more: false };
  if (opts.dry) {
    out.plan = todo.map((r: any) => ({ id: r.id, model: mName.get(r.model) || r.model, name: r.data.name, kinds: pending(r.data).map((K) => K.folder),
      files: pending(r.data).reduce((n, K) => n + arr(r.data[K.k]).filter((a) => a && a.path).length, 0) }));
    return out;
  }
  for (const r of todo) {
    if (Date.now() - t0 > BUDGET_MS) { out.more = true; break; }
    try {
      const d0 = r.data;
      const base = await folder(month(d0), await folder(String(mName.get(r.model) || "Sin modelo"), root));
      const taskF = await folder(`${d0.name || "Tarea"} [${r.id}]`, base);
      for (const K of pending(d0)) {
        if (Date.now() - t0 > BUDGET_MS) { out.more = true; break; }
        const files = arr(d0[K.k]).filter((a) => a && a.path);
        const sub = await folder(K.folder, taskF);
        for (const f of files) {
          if (Date.now() - t0 > BUDGET_MS) { out.more = true; break; }
          const d = await fresh(r.id);
          const prog = (d.drive_archive && d.drive_archive[K.tag]) || {};
          if (prog[f.path]) continue;
          const up = await upload(f, sub);
          prog[f.path] = { id: up.id, name: f.name || null, size: up.size, date: today() };
          await patch(r.id, { drive_archive: { ...(d.drive_archive || {}), [K.tag]: prog, [K.tag + "_folder"]: sub } });
          out.files++; out.bytes += up.size;
        }
        const d = await fresh(r.id);
        const prog = (d.drive_archive && d.drive_archive[K.tag]) || {};
        const all = arr(d[K.k]).filter((a) => a && a.path);
        if (all.length && all.every((a) => prog[a.path]) && !hasLink(d[K.link])) {
          const ids = all.map((a) => prog[a.path].id);
          await patch(r.id, { [K.link]: ids.length === 1 ? fileLink(ids[0]) : folderLink(sub), [K.tag + "_archived"]: today() });
        }
      }
      if (!pending(await fresh(r.id)).length) out.tasks_done++;
    } catch (e) {
      out.errors.push(r.id + ": " + String((e as Error).message || e));
    }
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Usa POST" }, 405);
  try {
    const key = Deno.env.get("ARCHIVE_KEY") || "";
    const viaKey = !!key && req.headers.get("x-archive-key") === key;
    if (!viaKey) {
      const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(jwt);
      if (!u || !u.user) return json({ error: "No autorizado" }, 401);
      const { data: prof } = await sb.from("profiles").select("role").eq("user_id", u.user.id).maybeSingle();
      if (!prof || prof.role !== "admin") return json({ error: "Solo admins" }, 403);
    }
    if (Deno.env.get("ARCHIVE_ENABLED") !== "1") return json({ enabled: false, msg: "Archivo en Drive apagado (falta ARCHIVE_ENABLED=1)" });
    const body = await req.json().catch(() => ({}));
    if (body.action !== "tick") return json({ error: "Acción desconocida" }, 400);
    return json(await tick({ dry: !!body.dry_run, ids: Array.isArray(body.ids) ? body.ids.map(String) : [] }));
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
