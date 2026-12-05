-- Eleve · varios widgets de Cloudflare Turnstile (plan gratis: 20 widgets × 10 dominios).
-- Cada dominio de modelo se asigna a un widget; el servidor usa la clave de ese widget.
-- Si un dominio no está en ningún widget, se usan TURNSTILE_SITE_KEY / TURNSTILE_SECRET de Vercel.
create table if not exists public.lb_turnstile (
  site_key text primary key check (site_key ~ '^[0-9A-Za-z_-]{10,80}$'),
  secret text not null check (char_length(secret) between 10 and 200),
  hosts text[] not null default '{}',
  label text,
  updated_at timestamptz not null default now()
);
alter table public.lb_turnstile enable row level security;
revoke all on public.lb_turnstile from public, anon, authenticated;

-- Servidor (con la clave de servidor): widget para un dominio
create or replace function public.lb_ts_for(p_key text, p_host text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.lb_key_ok(p_key) then (
    select jsonb_build_object('site', t.site_key, 'secret', t.secret) from public.lb_turnstile t
    where public.lb_norm_host(p_host) = any (t.hosts) order by t.updated_at desc limit 1) end;
$$;
revoke all on function public.lb_ts_for(text, text) from public, anon, authenticated;
grant execute on function public.lb_ts_for(text, text) to anon;

-- CRM (solo admin): listar, guardar y borrar. El secreto nunca se devuelve.
create or replace function public.lb_ts_list() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.is_admin() then coalesce((select jsonb_agg(jsonb_build_object(
    'site_key', site_key, 'label', label, 'hosts', to_jsonb(hosts), 'updated_at', updated_at) order by label nulls last, site_key)
    from public.lb_turnstile), '[]'::jsonb) end;
$$;
create or replace function public.lb_ts_save(p_site text, p_secret text, p_hosts text[], p_label text) returns void
language plpgsql security definer set search_path = '' as $$
declare h text[];
begin
  if not public.is_admin() then raise exception 'solo admin'; end if;
  select coalesce(array_agg(distinct public.lb_norm_host(x)) filter (where public.lb_norm_host(x) ~ '^[a-z0-9-]+([.][a-z0-9-]+)+$'), '{}')
    into h from unnest(coalesce(p_hosts, '{}')) x;
  if cardinality(h) > 10 then raise exception 'Cloudflare gratis admite 10 dominios por widget'; end if;
  if exists (select 1 from public.lb_turnstile t, unnest(t.hosts) th where t.site_key <> p_site and th = any (h)) then
    raise exception 'Ese dominio ya está en otro widget';
  end if;
  insert into public.lb_turnstile (site_key, secret, hosts, label, updated_at)
  values (p_site, coalesce(nullif(p_secret, ''), (select secret from public.lb_turnstile where site_key = p_site)), h, nullif(left(p_label, 60), ''), now())
  on conflict (site_key) do update set secret = coalesce(nullif(excluded.secret, ''), public.lb_turnstile.secret),
    hosts = excluded.hosts, label = excluded.label, updated_at = now();
end $$;
create or replace function public.lb_ts_delete(p_site text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'solo admin'; end if;
  delete from public.lb_turnstile where site_key = p_site;
end $$;
revoke all on function public.lb_ts_list(), public.lb_ts_save(text, text, text[], text), public.lb_ts_delete(text) from public, anon, authenticated;
grant execute on function public.lb_ts_list(), public.lb_ts_save(text, text, text[], text), public.lb_ts_delete(text) to authenticated;
