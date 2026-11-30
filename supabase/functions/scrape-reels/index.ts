// Eleve Creators CRM · Scraper de reels (Supabase Edge Function "scrape-reels")
//
// Lee las peticiones de "🔎 Scrape reels" (docs col='scrape_jobs'), lanza los scrapers de Apify
// (Instagram: apify/instagram-reel-scraper · TikTok: clockworks/tiktok-scraper) y guarda cada reel
// en "Scraped Reels" (docs col='inspo_reels'). Las miniaturas se copian al bucket público "inspo"
// porque las de Instagram caducan a los pocos días.
//
// Puesta en marcha (una vez):
//   1. apify.com → crea cuenta → Settings → API & Integrations → copia tu "Personal API token".
//   2. Supabase → Edge Functions → Secrets → añade APIFY_TOKEN = ese token.
//   3. Esta función se despliega con "Verify JWT" ACTIVADO: solo la llama el CRM con la sesión de un admin.
//
// POST {action:'tick'}  → arranca lo que está en cola, recoge lo que ya terminó. Se puede llamar las veces que haga falta.

import { createClient } from "npm:@supabase/supabase-js@2";

const IG_ACTOR = "apify~instagram-reel-scraper";
const TT_ACTOR = "clockworks~tiktok-scraper";
const BUCKET = "inspo";
const BUDGET_MS = 100_000; // dejamos margen antes del límite de la función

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

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const today = () => new Date().toISOString().slice(0, 10);

type Prof = { id: string; handle?: string; link?: string | null; n?: number };
type Run = { platform: "Instagram" | "TikTok"; n: number; users: string[]; runId?: string; datasetId?: string; status: string; count?: number; error?: string };

/* usuario y plataforma a partir del link del Inspo Vault */
function parseProfile(p: Prof): { platform: "Instagram" | "TikTok"; user: string } | null {
  const link = String(p.link || "").trim();
  try {
    if (link) {
      const u = new URL(link);
      const host = u.hostname.replace(/^www\.|^m\./, "");
      const seg = u.pathname.split("/").filter(Boolean);
      if (/(^|\.)tiktok\.com$/.test(host) && seg[0] && seg[0].startsWith("@")) return { platform: "TikTok", user: seg[0].slice(1) };
      if (/(^|\.)instagram\.com$/.test(host) && seg[0] && !["reel", "reels", "p", "tv", "stories", "explore"].includes(seg[0])) return { platform: "Instagram", user: seg[0] };
      return null;
    }
  } catch (_) { /* link raro */ }
  const h = String(p.handle || "").replace(/^@/, "").trim();
  return /^[A-Za-z0-9._]{2,30}$/.test(h) ? { platform: "Instagram", user: h } : null;
}

async function apify(path: string, init: RequestInit = {}) {
  const token = Deno.env.get("APIFY_TOKEN");
  if (!token) throw new Error("Falta APIFY_TOKEN en Supabase → Edge Functions → Secrets");
  const r = await fetch("https://api.apify.com/v2" + path, { ...init, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...(init.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error("Apify " + r.status + ": " + t.slice(0, 300));
  return t ? JSON.parse(t) : null;
}

async function startRun(run: Run) {
  const input = run.platform === "Instagram"
    ? { username: run.users, resultsLimit: run.n }
    : { profiles: run.users, resultsPerPage: run.n, profileScrapeSections: ["videos"], shouldDownloadVideos: false, shouldDownloadCovers: false, shouldDownloadSubtitles: false, shouldDownloadSlideshowImages: false };
  const res = await apify("/acts/" + (run.platform === "Instagram" ? IG_ACTOR : TT_ACTOR) + "/runs", { method: "POST", body: JSON.stringify(input) });
  run.runId = res.data.id;
  run.datasetId = res.data.defaultDatasetId;
  run.status = "Running";
}

const num = (...v: unknown[]) => { for (const x of v) { const n = Number(x); if (x != null && x !== "" && isFinite(n)) return n; } return null; };
const isoDay = (v: unknown) => {
  if (v == null || v === "") return null;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(String(v));
  return isNaN(+d) ? null : d.toISOString().slice(0, 10);
};

/* un resultado de Apify → campos de "Scraped Reels" */
function mapItem(platform: string, it: Record<string, any>) {
  if (platform === "Instagram") {
    const code = it.shortCode || it.shortcode || it.code;
    if (!code) return null;
    if (it.type && !/video|reel|clip/i.test(String(it.type)) && !it.videoUrl && it.productType !== "clips") return null;
    return {
      key: "ig-" + code,
      user: String(it.ownerUsername || "").toLowerCase(),
      data: {
        reel: "@" + (it.ownerUsername || "") + " · " + code,
        reel_url: it.url || "https://www.instagram.com/reel/" + code + "/",
        platform: "Instagram",
        views: num(it.videoPlayCount, it.playCount, it.videoViewCount, it.viewCount),
        likes: num(it.likesCount, it.likeCount),
        comments: num(it.commentsCount, it.commentCount),
        caption: it.caption ? String(it.caption).slice(0, 2000) : null,
        posted: isoDay(it.timestamp || it.takenAt),
        duration: num(it.videoDuration),
      },
      thumb: it.displayUrl || it.thumbnailUrl || null,
    };
  }
  const id = it.id;
  if (!id) return null;
  const user = (it.authorMeta && (it.authorMeta.name || it.authorMeta.uniqueId)) || it["authorMeta.name"] || "";
  return {
    key: "tt-" + id,
    user: String(user).toLowerCase(),
    data: {
      reel: "@" + user + " · " + id,
      reel_url: it.webVideoUrl || ("https://www.tiktok.com/@" + user + "/video/" + id),
      platform: "TikTok",
      views: num(it.playCount),
      likes: num(it.diggCount),
      comments: num(it.commentCount),
      shares: num(it.shareCount),
      caption: it.text ? String(it.text).slice(0, 2000) : null,
      posted: isoDay(it.createTimeISO || it.createTime),
      duration: num(it.videoMeta && it.videoMeta.duration),
    },
    thumb: (it.videoMeta && (it.videoMeta.coverUrl || it.videoMeta.originalCoverUrl)) || it.covers?.default || null,
  };
}

async function saveThumb(key: string, src: string): Promise<string | null> {
  try {
    const r = await fetch(src);
    if (!r.ok) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.length < 500 || b.length > 3_000_000) return null;
    const path = key + ".jpg";
    const { error } = await sb.storage.from(BUCKET).upload(path, b, { contentType: r.headers.get("content-type") || "image/jpeg", upsert: true, cacheControl: "31536000" });
    if (error) return null;
    return URL_ + "/storage/v1/object/public/" + BUCKET + "/" + path;
  } catch (_) { return null; }
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>, deadline: number) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length && Date.now() < deadline) { const x = items[i++]; await fn(x); }
  }));
}

/* guarda los reels de una ejecución terminada (respeta lo que se haya editado a mano: tags, branding…) */
async function ingest(run: Run, profByUser: Map<string, any>, deadline: number) {
  const items: any[] = [];
  for (let off = 0; ; off += 1000) {
    const page = await apify("/datasets/" + run.datasetId + "/items?clean=true&offset=" + off + "&limit=1000");
    items.push(...page);
    if (page.length < 1000) break;
  }
  const mapped = items.map((it) => mapItem(run.platform, it)).filter(Boolean) as any[];
  const uniq = new Map(mapped.map((m) => [m.key, m]));
  const ids = [...uniq.keys()].map((k) => "ir-" + k);
  const old = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await sb.from("docs").select("id,data").eq("col", "inspo_reels").in("id", ids.slice(i, i + 200));
    if (error) throw error;
    (data || []).forEach((r: any) => old.set(r.id, r.data || {}));
  }
  const day = today();
  const rows: any[] = [];
  const thumbs: [string, string, any][] = [];
  for (const m of uniq.values()) {
    const id = "ir-" + m.key;
    const prev = old.get(id);
    const p = profByUser.get(m.user) || {};
    const d: any = {
      ...(prev || { account_type: p.account_type || null, tags: p.tags || [], branding: [] }),
      ...Object.fromEntries(Object.entries(m.data).filter(([, v]) => v != null)),
      account: p.handle || ("@" + m.user),
      ig_profile: p.link || (m.data.platform === "TikTok" ? "https://www.tiktok.com/@" + m.user : "https://www.instagram.com/" + m.user + "/"),
      inspo_id: p.id || null,
      scraped_at: day,
    };
    if (!prev || !prev.thumbnail || prev.thumb_tmp) { if (m.thumb) { d.thumbnail = m.thumb; d.thumb_tmp = true; thumbs.push([m.key, m.thumb, d]); } }
    rows.push({ col: "inspo_reels", id, model: null, data: d, updated_at: new Date().toISOString() });
  }
  await pool(thumbs, 8, async ([key, src, d]) => { const u = await saveThumb(key, src); if (u) { d.thumbnail = u; delete d.thumb_tmp; } }, deadline);
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await sb.from("docs").upsert(rows.slice(i, i + 200), { onConflict: "col,id" });
    if (error) throw error;
  }
  return rows.length;
}

/* miniaturas que se quedaron pendientes en otra pasada */
async function fixThumbs(deadline: number) {
  const { data } = await sb.from("docs").select("id,data").eq("col", "inspo_reels").eq("data->>thumb_tmp", "true").limit(150);
  const L = data || [];
  let n = 0;
  await pool(L, 8, async (r: any) => {
    const u = await saveThumb(String(r.id).replace(/^ir-/, ""), r.data.thumbnail);
    const d = { ...r.data };
    if (u) { d.thumbnail = u; }
    delete d.thumb_tmp;
    await sb.from("docs").update({ data: d, updated_at: new Date().toISOString() }).eq("col", "inspo_reels").eq("id", r.id);
    n++;
  }, deadline);
  return n;
}

async function saveJob(id: string, data: any) {
  const { error } = await sb.from("docs").update({ data, updated_at: new Date().toISOString() }).eq("col", "scrape_jobs").eq("id", id);
  if (error) throw error;
}

async function tick() {
  const deadline = Date.now() + BUDGET_MS;
  if (!Deno.env.get("APIFY_TOKEN")) throw new Error("Falta APIFY_TOKEN en Supabase → Edge Functions → Secrets");
  const { data: jobs, error } = await sb.from("docs").select("id,data").eq("col", "scrape_jobs").in("data->>status", ["Queued", "Running"]);
  if (error) throw error;
  const { data: insp } = await sb.from("docs").select("id,data").eq("col", "inspo");
  const profByUser = new Map<string, any>();
  (insp || []).forEach((r: any) => { const x = parseProfile({ id: r.id, ...r.data }); if (x) profByUser.set(x.user.toLowerCase(), { id: r.id, ...r.data }); });
  const out: any[] = [];
  for (const j of jobs || []) {
    const d = { ...j.data };
    try {
      if (d.status === "Queued") {
        const groups = new Map<string, Run>();
        const skipped: string[] = [];
        for (const p of (d.profiles || []) as Prof[]) {
          const x = parseProfile(p);
          if (!x) { skipped.push(p.handle || p.link || "?"); continue; }
          const n = Math.max(1, Math.min(100, Number(p.n) || 12));
          const k = x.platform + ":" + n;
          if (!groups.has(k)) groups.set(k, { platform: x.platform, n, users: [], status: "Queued" });
          const g = groups.get(k)!;
          if (!g.users.includes(x.user)) g.users.push(x.user);
        }
        d.runs = [...groups.values()];
        d.skipped = skipped;
        for (const r of d.runs) await startRun(r);
        d.status = d.runs.length ? "Running" : "Error";
        if (!d.runs.length) d.error = "Ningún perfil válido (" + skipped.join(", ") + ")";
        d.started = new Date().toISOString();
        await saveJob(j.id, d);
      } else {
        for (const r of (d.runs || []) as Run[]) {
          if (r.status !== "Running" || Date.now() > deadline) continue;
          const st = await apify("/actor-runs/" + r.runId);
          const s = st.data.status;
          if (s === "SUCCEEDED") { r.count = await ingest(r, profByUser, deadline); r.status = "Done"; }
          else if (["FAILED", "ABORTED", "TIMED-OUT"].includes(s)) { r.status = "Error"; r.error = "Apify: " + s; }
        }
        const runs = (d.runs || []) as Run[];
        if (runs.every((r) => r.status !== "Running")) {
          d.reels = runs.reduce((a, r) => a + (r.count || 0), 0);
          d.status = runs.some((r) => r.status === "Done") ? "Done" : "Error";
          if (d.status === "Error") d.error = runs.map((r) => r.error).filter(Boolean).join(" · ");
          d.finished = new Date().toISOString();
        }
        await saveJob(j.id, d);
      }
    } catch (e) {
      d.status = "Error";
      d.error = String((e as Error).message || e).slice(0, 500);
      await saveJob(j.id, d);
    }
    out.push({ id: j.id, status: d.status, reels: d.reels || 0, error: d.error || null });
  }
  const fixed = Date.now() < deadline ? await fixThumbs(deadline) : 0;
  return { jobs: out, thumbs: fixed };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Usa POST" }, 405);
  try {
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u || !u.user) return json({ error: "Inicia sesión" }, 401);
    const { data: prof } = await sb.from("profiles").select("role").eq("user_id", u.user.id).maybeSingle();
    if (!prof || prof.role !== "admin") return json({ error: "Solo admins" }, 403);
    const body = await req.json().catch(() => ({}));
    if (body.action !== "tick") return json({ error: "Acción desconocida" }, 400);
    return json(await tick());
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
