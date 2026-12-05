-- Eleve · Link engine v2 (STAGING: eleve-creators-testing).
-- Ejecutar después de schema.sql y links.sql. No ejecutar en producción sin revisar.
--
-- Idea: la página pública y la redirección las sirve una función de Vercel (api/).
-- Solo esa función puede llamar a estas RPC: todas exigen p_key, una clave de servidor
-- cuyo hash se guarda en lb_server_keys. Los destinos (OnlyFans, etc.) nunca se envían
-- al navegador; solo salen como redirección 302 después de la verificación.
begin;

create extension if not exists pgcrypto with schema extensions;

-- 1. Clave de servidor (solo el hash; nadie puede leer la tabla desde fuera)
create table if not exists public.lb_server_keys (
  key_hash text primary key,
  created_at timestamptz not null default now()
);
alter table public.lb_server_keys enable row level security;
revoke all on public.lb_server_keys from public, anon, authenticated;

create or replace function public.lb_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(char_length(p_key) between 32 and 200, false) and exists (
    select 1 from public.lb_server_keys k
    where k.key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex'));
$$;
revoke all on function public.lb_key_ok(text) from public, anon, authenticated;

-- 2. Tracking (en staging ya existían del prototipo; en producción se crean aquí)
create table if not exists public.funnel_visits (
  id uuid primary key,
  page text not null,
  account text,
  created_at timestamptz not null default now()
);
create index if not exists funnel_visits_page_time on public.funnel_visits(page, created_at);
create table if not exists public.funnel_clicks (
  visit uuid references public.funnel_visits(id) on delete cascade,
  button text,
  label text not null,
  primary key (visit, button)
);
alter table public.funnel_visits enable row level security;
alter table public.funnel_clicks enable row level security;
revoke all on public.funnel_visits, public.funnel_clicks from public, anon, authenticated;

alter table public.funnel_visits
  add column if not exists host text,
  add column if not exists slug text,
  add column if not exists visitor text,            -- hash diario anónimo (IP+navegador), no reversible
  add column if not exists app text,                -- instagram, tiktok, threads, x, facebook, snapchat o null
  add column if not exists device text,             -- mobile, tablet, desktop
  add column if not exists country text,
  add column if not exists is_bot boolean not null default false,
  add column if not exists entry text not null default 'direct'; -- direct | escape (reapertura fuera de la app)

alter table public.funnel_clicks
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists last_at timestamptz not null default now(),
  add column if not exists attempts integer not null default 1,
  add column if not exists verified boolean not null default false,
  add column if not exists variant text;

create index if not exists funnel_visits_visitor on public.funnel_visits(page, visitor);

-- Intentos bloqueados por la verificación humana (por página y día)
create table if not exists public.funnel_blocks (
  page text not null,
  day date not null,
  n integer not null default 0,
  primary key (page, day)
);
alter table public.funnel_blocks enable row level security;
revoke all on public.funnel_blocks from public, anon, authenticated;

-- 3. Resolver la página por dominio + ruta
create or replace function public.lb_norm_host(p text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(lower(coalesce(p, '')), '^www[.]', '');
$$;

create or replace function public.lb_find(p_host text, p_slug text, p_any_host boolean) returns public.docs
language sql stable security definer set search_path = '' as $$
  with s as (
    select coalesce((select d.data->'link_domains' from public.docs d where d.col = 'settings' and d.id = 'main'), '{}'::jsonb) as doms
  )
  select d.* from public.docs d, s
  where d.col = 'linkpages' and d.data->>'pub' = 'Published'
    and (
      (p_any_host and coalesce(p_slug, '') <> '' and lower(d.data->>'slug') = lower(p_slug))
      or (not p_any_host and public.lb_norm_host(p_host) <> '' and (
            public.lb_norm_host(d.data->>'domain') = public.lb_norm_host(p_host)
            or public.lb_norm_host(s.doms->>coalesce(d.model, d.data->>'model')) = public.lb_norm_host(p_host))
          and ((coalesce(p_slug, '') <> '' and lower(d.data->>'slug') = lower(p_slug))
            or (coalesce(p_slug, '') = '' and coalesce((d.data->>'main_page')::boolean, false))))
    )
  order by (d.data->>'domain' is not null and d.data->>'domain' <> '') desc, d.updated_at desc nulls last
  limit 1;
$$;
revoke all on function public.lb_find(text, text, boolean) from public, anon, authenticated;

create or replace function public.lb_https(p text) returns text
language sql immutable set search_path = '' as $$
  select case when p ~ '^https://[^\s/@:]+(:[0-9]+)?(/[^\s]*)?$' and char_length(p) <= 1000 then p end;
$$;

-- Botones con identificador estable. 'main' es el destino principal (OnlyFans);
-- 'buttons' son los botones grandes y 'socials' los iconos redondos de redes.
create or replace function public.lb_buttons(d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(b order by b->>'_o'), '[]'::jsonb) from (
    select jsonb_build_object('_o', '0000', 'id', 'main',
      'label', left(coalesce(nullif(d->>'btn_text', ''), 'OnlyFans'), 60),
      'img', public.lb_https(d->>'btn_img'), 'adult', true, 'main', true, 'social', false,
      'url', public.lb_https(d->>'dest'), 'url_b', public.lb_https(d->>'dest_b'),
      'split', coalesce((d->>'split')::numeric, 50)) as b
    where public.lb_https(d->>'dest') is not null
    union all
    select jsonb_build_object('_o', lpad(x.ordinality::text, 4, '0'), 'id', x.value->>'id',
      'label', left(x.value->>'label', 60), 'img', public.lb_https(x.value->>'img'),
      'adult', coalesce((x.value->>'adult')::boolean, false), 'main', false, 'social', false,
      'url', public.lb_https(x.value->>'url'))
    from jsonb_array_elements(case when jsonb_typeof(d->'buttons') = 'array' then d->'buttons' else '[]'::jsonb end)
      with ordinality x
    where d->>'format' is distinct from 'Direct (18+)'
      and x.ordinality <= 19
      and coalesce((x.value->>'off')::boolean, false) = false
      and x.value->>'id' ~ '^[a-zA-Z0-9_-]{1,80}$' and x.value->>'id' <> 'main'
      and nullif(x.value->>'label', '') is not null
      and public.lb_https(x.value->>'url') is not null
    union all
    select jsonb_build_object('_o', '1' || lpad(x.ordinality::text, 3, '0'), 'id', x.value->>'id',
      'label', left(coalesce(nullif(x.value->>'label', ''), x.value->>'platform', 'Link'), 40),
      'platform', left(coalesce(x.value->>'platform', ''), 30), 'img', null,
      'adult', coalesce((x.value->>'adult')::boolean, false), 'main', false, 'social', true,
      'url', public.lb_https(x.value->>'url'))
    from jsonb_array_elements(case when jsonb_typeof(d->'socials') = 'array' then d->'socials' else '[]'::jsonb end)
      with ordinality x
    where d->>'format' is distinct from 'Direct (18+)'
      and x.ordinality <= 20
      and coalesce((x.value->>'off')::boolean, false) = false
      and x.value->>'id' ~ '^[a-zA-Z0-9_-]{1,80}$' and x.value->>'id' <> 'main'
      and public.lb_https(x.value->>'url') is not null
  ) t(b);
$$;

-- Lo que puede ver el navegador: sin URLs de destino.
create or replace function public.lb_page(p_key text, p_host text, p_slug text, p_any_host boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r public.docs; d jsonb;
begin
  if not public.lb_key_ok(p_key) then return null; end if;
  if coalesce(p_slug, '') <> '' and p_slug !~ '^[a-z0-9_-]{1,80}$' then return null; end if;
  r := public.lb_find(p_host, p_slug, p_any_host);
  if r.id is null then return null; end if;
  d := r.data;
  return jsonb_build_object(
    'id', r.id, 'model', coalesce(r.model, d->>'model'), 'account', d->>'account_id', 'platform', d->>'platform',
    'slug', d->>'slug', 'format', coalesce(d->>'format', 'Page'),
    'name', left(coalesce(d->>'page_name', ''), 60), 'bio', left(coalesce(d->>'bio', ''), 160),
    'username', left(regexp_replace(coalesce(d->>'username', ''), '^@+', ''), 40),
    'verified', coalesce((d->>'verified')::boolean, false),
    'theme', d->>'theme', 'online', coalesce((d->>'online')::boolean, false),
    'photo', public.lb_https(d->>'photo'), 'og_image', public.lb_https(d->>'og_image'),
    'escape', coalesce((d->>'escape')::boolean, true),
    'lang', case when d->>'lang' in ('es', 'en') then d->>'lang' else 'en' end,
    'buttons', (select coalesce(jsonb_agg(b - 'url' - 'url_b' - 'split' - '_o'), '[]'::jsonb)
                from jsonb_array_elements(public.lb_buttons(d)) b));
end $$;

-- Registrar la visita (lo llama el servidor al servir la página)
create or replace function public.lb_visit(p_key text, p_page text, p_visit uuid, p_meta jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare acc text;
begin
  if not public.lb_key_ok(p_key) or p_visit is null then return false; end if;
  select d.data->>'account_id' into acc from public.docs d
    where d.col = 'linkpages' and d.id = p_page and d.data->>'pub' = 'Published';
  if not found then return false; end if;
  -- Tope de seguridad por página (protege la base de datos ante una avalancha de peticiones)
  if (select count(*) from public.funnel_visits v
      where v.page = p_page and v.created_at >= now() - interval '1 minute') >= 3000 then return false; end if;
  insert into public.funnel_visits (id, page, account, host, slug, visitor, app, device, country, is_bot, entry)
  values (p_visit, p_page, acc, left(p_meta->>'host', 120), left(p_meta->>'slug', 80), left(p_meta->>'visitor', 64),
    left(p_meta->>'app', 20), left(p_meta->>'device', 10), left(p_meta->>'country', 2),
    coalesce((p_meta->>'bot')::boolean, false),
    case when p_meta->>'entry' in ('escape', 'root') then p_meta->>'entry' else 'direct' end)
  on conflict (id) do nothing;
  return true;
end $$;

-- Clic verificado: devuelve el destino y lo registra (sin duplicar reintentos técnicos)
create or replace function public.lb_go(p_key text, p_visit uuid, p_page text, p_button text, p_verified boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.docs; b jsonb; dest text; var text := null;
begin
  if not public.lb_key_ok(p_key) or p_visit is null or p_button !~ '^[a-zA-Z0-9_-]{1,80}$' then return null; end if;
  if not exists (select 1 from public.funnel_visits v where v.id = p_visit and v.page = p_page
      and v.created_at >= now() - interval '6 hours') then return null; end if;
  select * into r from public.docs d where d.col = 'linkpages' and d.id = p_page and d.data->>'pub' = 'Published';
  if r.id is null then return null; end if;
  select x into b from jsonb_array_elements(public.lb_buttons(r.data)) x where x->>'id' = p_button limit 1;
  if b is null then return null; end if;
  dest := b->>'url';
  if p_button = 'main' and b->>'url_b' is not null then
    -- A/B estable por visita
    if (('x' || substr(md5(p_visit::text), 1, 8))::bit(32)::bigint % 100) < coalesce((b->>'split')::numeric, 50) then
      dest := b->>'url_b'; var := 'b'; else var := 'a'; end if;
  end if;
  if dest is null then return null; end if;
  if (select count(*) from public.funnel_clicks c where c.visit = p_visit) >= 40 then return dest; end if;
  insert into public.funnel_clicks (visit, button, label, verified, variant)
  values (p_visit, p_button, coalesce(b->>'label', p_button), coalesce(p_verified, false), var)
  on conflict (visit, button) do update set
    attempts = public.funnel_clicks.attempts
      + case when public.funnel_clicks.last_at < now() - interval '5 seconds' then 1 else 0 end,
    last_at = now(),
    verified = public.funnel_clicks.verified or excluded.verified;
  return dest;
end $$;

create or replace function public.lb_block(p_key text, p_page text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.lb_key_ok(p_key) then return; end if;
  if not exists (select 1 from public.docs d where d.col = 'linkpages' and d.id = p_page) then return; end if;
  insert into public.funnel_blocks (page, day, n) values (p_page, current_date, 1)
  on conflict (page, day) do update set n = public.funnel_blocks.n + 1;
end $$;

revoke all on function public.lb_norm_host(text), public.lb_https(text), public.lb_buttons(jsonb)
  from public, anon, authenticated;
revoke all on function public.lb_page(text, text, text, boolean), public.lb_visit(text, text, uuid, jsonb),
  public.lb_go(text, uuid, text, text, boolean), public.lb_block(text, text) from public, anon, authenticated;
-- El servidor usa la clave pública (anon); sin p_key válida estas funciones no devuelven nada.
grant execute on function public.lb_page(text, text, text, boolean), public.lb_visit(text, text, uuid, jsonb),
  public.lb_go(text, uuid, text, text, boolean), public.lb_block(text, text) to anon;

-- 4. Estadísticas para el CRM (solo admin)
create or replace function public.link_stats_v2(p_from date) returns jsonb
language sql stable security definer set search_path = '' as $$
  with v as (
    select v.id, v.page, v.account, v.visitor, v.app, v.is_bot, v.entry,
      (v.created_at at time zone 'UTC')::date as day
    from public.funnel_visits v
    where public.is_admin() and v.created_at >= greatest(p_from, current_date - 400)
  ), vt as (
    select page, account, day,
      count(*) filter (where not is_bot and entry = 'direct') as visits,
      count(distinct visitor) filter (where not is_bot and entry = 'direct') as uniques,
      count(*) filter (where not is_bot and entry = 'direct' and app is not null) as in_app_visits,
      count(*) filter (where entry = 'escape') as escapes,
      count(*) filter (where is_bot and entry <> 'root') as bot_visits
    from v group by 1, 2, 3
  ), c as (
    select c.button, c.label, c.attempts, c.variant, c.visit, v.page, v.account, v.day
    from public.funnel_clicks c join v on v.id = c.visit where not v.is_bot and v.entry <> 'root'
  ), ct as (
    select page, account, day, count(distinct visit) as clicked_visits, count(*) as clicks,
      coalesce(sum(attempts), 0) as clicks_total,
      count(*) filter (where button = 'main') as main_clicks,
      count(*) filter (where button = 'main' and variant = 'b') as clicks_b
    from c group by 1, 2, 3
  ), bc as (
    select page, account, day, jsonb_object_agg(button, jsonb_build_object('label', label, 'count', n, 'total', tot)) as button_clicks
    from (select page, account, day, button, max(label) as label, count(*) as n, sum(attempts) as tot
          from c group by 1, 2, 3, 4) x group by 1, 2, 3
  ), bl as (
    select b.page, b.day, b.n from public.funnel_blocks b where public.is_admin() and b.day >= greatest(p_from, current_date - 400)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'page', vt.page, 'account', vt.account, 'day', vt.day,
    'visits', vt.visits, 'uniques', vt.uniques, 'in_app_visits', vt.in_app_visits, 'escapes', vt.escapes,
    'clicked_visits', coalesce(ct.clicked_visits, 0), 'clicks', coalesce(ct.clicks, 0),
    'clicks_total', coalesce(ct.clicks_total, 0), 'main_clicks', coalesce(ct.main_clicks, 0),
    'clicks_b', coalesce(ct.clicks_b, 0),
    'bots', vt.bot_visits + coalesce((select bl.n from bl where bl.page = vt.page and bl.day = vt.day
      and vt.account is not distinct from (select d.data->>'account_id' from public.docs d
        where d.col = 'linkpages' and d.id = vt.page)), 0),
    'button_clicks', coalesce(bc.button_clicks, '{}'::jsonb))), '[]'::jsonb)
  from vt
  left join ct on ct.page = vt.page and ct.account is not distinct from vt.account and ct.day = vt.day
  left join bc on bc.page = vt.page and bc.account is not distinct from vt.account and bc.day = vt.day;
$$;
revoke all on function public.link_stats_v2(date) from public, anon, authenticated;
grant execute on function public.link_stats_v2(date) to authenticated;

-- 5. Retirar el acceso público a los sistemas anteriores, si existen en esta base de datos
do $$ begin
  if to_regprocedure('public.staging_link_page(text)') is not null then
    revoke execute on function public.staging_link_page(text), public.staging_link_hit(text, uuid, text) from public, anon, authenticated;
  end if;
end $$;
-- El motor antiguo de main (link_page / link_open / link_hit) entrega destinos sin verificación.
-- Revocarlo SOLO cuando el motor nuevo esté desplegado en producción:
--   revoke execute on function public.link_page(text, text), public.link_open(text, text, text), public.link_hit(text, text, text) from public, anon, authenticated;

commit;
