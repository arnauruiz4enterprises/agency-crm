-- Link pages v2 · las visitas a la raíz del dominio (escáneres de dominios nuevos) no cuentan en las estadísticas
-- de la página: se guardan con entry = 'root'. Las bios usan siempre /<slug>. Idempotente, no toca datos.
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
