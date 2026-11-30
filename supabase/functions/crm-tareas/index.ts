// Eleve Creators CRM · Conector de tareas (Supabase Edge Function "crm-tareas")
//
// Para que otro chat de Claude (p. ej. el de onboarding de modelos) pueda:
//   · ver las modelos y sus tareas (incluidas las instrucciones, para copiar el formato de otra modelo),
//   · crear tareas nuevas y retocar tareas existentes.
// No borra nada, no toca archivos ni cuentas, y solo trabaja con la colección "content" (tareas) + lectura de "models".
//
// Puesta en marcha (una vez):
//   1. Supabase → Edge Functions → Secrets: CRM_TASKS_KEY = una clave larga aleatoria (mínimo 32 caracteres).
//   2. Esta función se despliega con "Verify JWT" DESACTIVADO (la protege CRM_TASKS_KEY).
//   3. Claude → Ajustes → Conectores → Añadir conector personalizado, URL:
//        https://jlayspupohmyejbnldgk.supabase.co/functions/v1/crm-tareas/k/<CRM_TASKS_KEY>

import { createClient } from "npm:@supabase/supabase-js@2";

const SERVER = { name: "eleve-crm-tareas", version: "1.0.0" };
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

// Valores válidos (los mismos que el CRM)
const TYPES = ["Short Form", "Stories", "Chatting Sales Content", "OF Post", "OF Story", "OF Custom Content", "Youtube", "Youtube Long Form", "Tiktok", "Twitter", "Other Tasks", "IG Reels or Carrusell", "IG Stories"];
const STATUSES = ["To Do", "Instructions Added", "Recorded", "Edited", "Not Approved", "Approved", "Semi-Posted", "Posted", "Not Done", "Archived", "Template"];
const VERTICALS = ["POV", "Q&A", "FUNNY", "Podcast", "Fake Stream", "TALKING", "POSING", "DANCE", "Lip Sync", "TRENDS", "REACTIONS", "OMEGLE", "GRWM", "VLOG", "BEFORE & AFTER", "YOUTUBE REACTIONS", "Caption", "STORY TELLING", "GYM", "TRY ON HAUL", "CARRUSELL", "contenido crudo", "OF MMPPV", "OF CUSTOM", "OF BUNDLE", "OF MM", "OF SCRIPT", "Other"];
// Campos que este conector puede escribir en una tarea
const FIELDS: Record<string, string> = {
  type: "Tipo de contenido (ver crm_options.types)",
  vertical: "Vertical (ver crm_options.verticals). Bundles de OnlyFans = 'OF BUNDLE' con type 'Chatting Sales Content'",
  status: "Estado. 'To Do' = borrador del equipo (la modelo NO lo ve). 'Instructions Added' = la modelo lo ve en su app",
  instructions: "Instrucciones para la modelo. Texto con **negritas**, listas con '- ' y saltos de línea",
  concept: "Concepto / título corto",
  due_date: "Fecha límite AAAA-MM-DD",
  shots: "Número de tomas/archivos que tiene que subir la modelo (por defecto 1)",
  reps_dont_matter: "true si da igual cuántas repeticiones",
  raw_drive: "Link de la carpeta de Drive donde la modelo sube el contenido (tareas de OnlyFans)",
  reference_link: "Link de referencia (reel, vídeo…)",
  country: "País (ESP, ARG, MEX, COL, USA…)",
  content_plan: "Lista de fechas del plan de contenido, p. ej. ['December 3, 2026']",
  tags: "Lista de tags",
  model_tags: "Lista de tags de modelo",
  priority: "Prioridad",
  notes: "Notas internas del equipo (la modelo no las ve)",
  trial_reels: "true/false (solo Short Form de Instagram)",
};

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

class UserError extends Error {}
function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const isoDate = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));

async function allModels() {
  const { data, error } = await sb.from("docs").select("id, data").eq("col", "models");
  if (error) throw error;
  return (data || []).map((r: any) => ({ id: r.id, ...(r.data || {}) }));
}
const norm = (s: unknown) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
async function findModel(m: unknown) {
  if (!m) throw new UserError("Falta la modelo (id o nombre).");
  const L = await allModels();
  const x = L.find((r: any) => r.id === m) || L.find((r: any) => norm(r.name) === norm(m)) || L.filter((r: any) => norm(r.name).startsWith(norm(m)));
  if (Array.isArray(x)) {
    if (x.length === 1) return x[0];
    throw new UserError(x.length ? `Hay varias modelos que encajan con «${m}»: ${x.map((r: any) => r.name).join(", ")}` : `No encuentro la modelo «${m}». Usa crm_models.`);
  }
  return x;
}

function cleanSet(set: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(set || {})) {
    if (!(k in FIELDS)) throw new UserError(`El campo «${k}» no se puede escribir desde aquí. Campos válidos: ${Object.keys(FIELDS).join(", ")}`);
    if (k === "type" && v != null && !TYPES.includes(String(v))) throw new UserError(`Tipo no válido: ${v}`);
    if (k === "status" && v != null && !STATUSES.includes(String(v))) throw new UserError(`Estado no válido: ${v}`);
    if (k === "vertical" && v != null && !VERTICALS.includes(String(v))) throw new UserError(`Vertical no válida: ${v}`);
    if (k === "due_date" && v != null && v !== "" && !isoDate(v)) throw new UserError("due_date tiene que ser AAAA-MM-DD");
    if (k === "shots" && v != null && !(Number(v) >= 1)) throw new UserError("shots tiene que ser un número ≥ 1");
    if (["content_plan", "tags", "model_tags"].includes(k) && v != null && !Array.isArray(v)) throw new UserError(`${k} tiene que ser una lista`);
    out[k] = k === "shots" && v != null ? Math.round(Number(v)) : v;
  }
  return out;
}
// requisitos de archivos igual que el CRM (sin cuentas asignadas: 1 repetición)
function withReq(d: any) {
  const per = Math.max(1, Math.round(+d.shots) || 1);
  const reps = 1;
  return { ...d, shots: per, reps_needed: reps, files_needed: reps * per };
}
const contentNum = (r: any) => { const m = String(r?.content_id || "").match(/-(\d+)\s*$/); return m ? +m[1] : (+r?.sid || 0); };

/* ---------------- herramientas ---------------- */

async function crmModels() {
  const L = await allModels();
  return {
    models: L.map((m: any) => ({ id: m.id, name: m.name, status: m.mstatus || null, chatting: m.chatting || null, country: m.country || null, app: "https://agency-crm-omega-woad.vercel.app/app/" + norm(m.name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") })),
  };
}

async function crmOptions() {
  return { types: TYPES, statuses: STATUSES, verticals: VERTICALS, writable_fields: FIELDS };
}

async function crmTasks(a: any) {
  const limit = Math.min(Math.max(1, Number(a.limit) || 50), 500);
  let q = sb.from("docs").select("id, model, data, updated_at").eq("col", "content");
  if (a.model) q = q.eq("model", (await findModel(a.model)).id);
  if (a.type) q = q.eq("data->>type", String(a.type));
  if (a.vertical) q = q.eq("data->>vertical", String(a.vertical));
  if (a.status) q = q.eq("data->>status", String(a.status));
  if (a.contains) q = q.ilike("data->>instructions", `%${a.contains}%`);
  const { data, error } = await q.order("updated_at", { ascending: false }).limit(limit);
  if (error) throw error;
  const full = !!a.with_instructions;
  return {
    count: (data || []).length,
    tasks: (data || []).map((r: any) => {
      const d = r.data || {};
      return {
        id: r.id, model: r.model, content_id: d.content_id, type: d.type, vertical: d.vertical || null, status: d.status, concept: d.concept || null,
        due_date: d.due_date || null, shots: d.shots || null, raw_drive: d.raw_drive || null, updated_at: r.updated_at,
        ...(full ? { instructions: d.instructions || null } : { instructions_preview: String(d.instructions || "").slice(0, 160) }),
      };
    }),
  };
}

async function crmTask(a: any) {
  if (!a.id) throw new UserError("Falta id.");
  const { data, error } = await sb.from("docs").select("id, model, data, updated_at").eq("col", "content").eq("id", String(a.id)).maybeSingle();
  if (error) throw error;
  if (!data) throw new UserError(`No existe la tarea ${a.id}.`);
  const d = { ...(data.data || {}) };
  for (const k of ["raw_files", "edited_files", "raw_gone", "edited_gone", "kalista_id", "k_src"]) delete d[k];
  return { id: data.id, model: data.model, updated_at: data.updated_at, ...d };
}

async function crmCreateTask(a: any) {
  const m = await findModel(a.model);
  const set = cleanSet(a.fields || {});
  if (!set.type) throw new UserError("Falta fields.type.");
  if (!set.instructions) throw new UserError("Faltan fields.instructions.");
  if (!set.due_date) throw new UserError("Falta fields.due_date (AAAA-MM-DD).");
  const type = String(set.type);
  const { data: same, error: e1 } = await sb.from("docs").select("data").eq("col", "content").eq("model", m.id).eq("data->>type", type);
  if (e1) throw e1;
  const sid = (same || []).reduce((mx: number, r: any) => Math.max(mx, contentNum(r.data)), 0) + 1;
  const id = uid();
  const d = withReq({
    status: "To Do", shots: 1, accounts: [], content_plan: [], tags: [], model_tags: [], trial_reels: false, reps_dont_matter: false,
    country: m.country || null,
    ...set,
    model: m.id, sid, content_id: `${m.name}-${type}-${sid}`, created_by: "crm-tareas",
  });
  if (a.dry_run) return { dry_run: true, would_create: { id, ...d } };
  const { error } = await sb.from("docs").insert({ col: "content", id, model: m.id, data: d, updated_at: new Date().toISOString(), updated_by: null });
  if (error) throw error;
  return { ok: true, id, content_id: d.content_id, status: d.status, model: m.name, visible_for_model: d.status === "Instructions Added" };
}

async function crmUpdateTask(a: any) {
  if (!a.id || !a.set) throw new UserError("Faltan id o set.");
  const set = cleanSet(a.set);
  const { data: row, error: e1 } = await sb.from("docs").select("id, data, updated_at").eq("col", "content").eq("id", String(a.id)).maybeSingle();
  if (e1) throw e1;
  if (!row) throw new UserError(`No existe la tarea ${a.id}.`);
  const cur = row.data || {};
  if (!["To Do", "Instructions Added", "Template"].includes(cur.status) && !a.force) throw new UserError(`La tarea está en «${cur.status}»: ya está grabada o en edición. Solo se cambian tareas en To Do / Instructions Added (force=true si el usuario lo pide expresamente).`);
  const before: Record<string, unknown> = {};
  for (const k of Object.keys(set)) before[k] = cur[k] ?? null;
  const next = "shots" in set ? withReq({ ...cur, ...set }) : { ...cur, ...set };
  const { data: upd, error } = await sb.from("docs").update({ data: next, updated_at: new Date().toISOString(), updated_by: null })
    .eq("col", "content").eq("id", row.id).eq("updated_at", row.updated_at).select("id, updated_at");
  if (error) throw error;
  if (!upd?.length) throw new UserError("La tarea cambió mientras tanto. Vuelve a leerla.");
  return { ok: true, id: row.id, content_id: cur.content_id, before, after: set };
}

const TOOLS = [
  { name: "crm_models", description: "Lista las modelos (creadoras) del CRM: id, nombre, estado, chatting, país y link de su Model App.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "crm_options", description: "Valores válidos de tipo, estado y vertical, y los campos que se pueden escribir en una tarea (con su explicación).", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  {
    name: "crm_tasks",
    description: "Busca tareas (contenido) de una modelo. Filtros: model (id o nombre), type, vertical, status, contains (texto dentro de las instrucciones). with_instructions=true devuelve las instrucciones completas (útil para copiar el formato de otra modelo). Ordenadas de más reciente a más antigua.",
    inputSchema: { type: "object", properties: { model: { type: "string" }, type: { type: "string" }, vertical: { type: "string" }, status: { type: "string" }, contains: { type: "string" }, with_instructions: { type: "boolean" }, limit: { type: "integer" } } },
    annotations: { readOnlyHint: true },
  },
  { name: "crm_task", description: "Lee una tarea completa por id.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] }, annotations: { readOnlyHint: true } },
  {
    name: "crm_create_task",
    description: "Crea una tarea nueva para una modelo. fields necesita al menos type, instructions y due_date. Por defecto se crea en 'To Do' (borrador: la modelo no la ve). Con status 'Instructions Added' aparece en la app de la modelo. El número (content_id) se pone solo. dry_run=true para ver cómo quedaría sin crearla.",
    inputSchema: { type: "object", properties: { model: { type: "string", description: "id o nombre de la modelo" }, fields: { type: "object" }, dry_run: { type: "boolean" } }, required: ["model", "fields"] },
  },
  {
    name: "crm_update_task",
    description: "Cambia campos de una tarea existente (mismos campos que crm_create_task). Solo tareas en To Do / Instructions Added / Template. Para publicarla a la modelo: set {status:'Instructions Added'}. Devuelve el valor anterior.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, set: { type: "object" }, force: { type: "boolean" } }, required: ["id", "set"] },
  },
];
const HANDLERS: Record<string, (a: any) => Promise<unknown>> = {
  crm_models: crmModels, crm_options: crmOptions, crm_tasks: crmTasks, crm_task: crmTask, crm_create_task: crmCreateTask, crm_update_task: crmUpdateTask,
};

/* ---------------- protocolo MCP (HTTP, JSON-RPC) ---------------- */

async function handleRpc(msg: any) {
  const { id, method, params } = msg || {};
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize": {
      const v = params?.protocolVersion;
      return ok({
        protocolVersion: PROTOCOLS.includes(v) ? v : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions:
          "Conector de tareas del CRM de Eleve Creators. Para crear tareas de una modelo nueva copiando el formato de otra: " +
          "crm_models → crm_tasks(model:'Miranda', vertical/type, with_instructions:true) para ver ejemplos → crm_create_task (status 'To Do' por defecto). " +
          "Pasa a 'Instructions Added' solo cuando el usuario confirme: en ese momento la modelo la ve en su app. No borra nada.",
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      const fn = HANDLERS[params?.name];
      if (!fn) return fail(-32602, `Herramienta desconocida: ${params?.name}`);
      try {
        const out = await fn(params?.arguments || {});
        return ok({ content: [{ type: "text", text: JSON.stringify(out, null, 1) }], structuredContent: out });
      } catch (e) {
        const text = e instanceof UserError ? e.message : `Error interno: ${(e as Error)?.message || e}`;
        if (!(e instanceof UserError)) console.error(e);
        return ok({ content: [{ type: "text", text }], isError: true });
      }
    }
    default:
      if (id === undefined) return null;
      return fail(-32601, `Método no soportado: ${method}`);
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const expected = Deno.env.get("CRM_TASKS_KEY") || "";
  if (expected.length < 32) return json({ error: "CRM_TASKS_KEY no configurada (mínimo 32 caracteres)" }, 500);
  const url = new URL(req.url);
  const m = /\/k\/([^/]+)\/?$/.exec(url.pathname);
  const given = m ? decodeURIComponent(m[1]) : (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!timingSafeEqual(given, expected)) return json({ error: "No autorizado" }, 401);
  if (req.method === "GET") return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  if (req.method === "DELETE") return new Response(null, { status: 204 });
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
  let body: any;
  try {
    body = await req.json();
  } catch (_) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON no válido" } }, 400);
  }
  if (Array.isArray(body)) {
    const res = (await Promise.all(body.map(handleRpc))).filter(Boolean);
    return res.length ? json(res) : new Response(null, { status: 202 });
  }
  const res = await handleRpc(body);
  return res ? json(res) : new Response(null, { status: 202 });
});
