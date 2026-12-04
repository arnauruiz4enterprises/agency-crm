-- Ejecutar solo en eleve-creators-testing después de schema.sql.
begin;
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

-- Solo se proyectan los campos públicos y los destinos ficticios permitidos.
create or replace function public.staging_link_page(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', d.id, 'account', d.data->>'account_id',
    'name', left(d.data->>'page_name', 60), 'bio', left(d.data->>'bio', 160),
    'format', d.data->>'format', 'theme', d.data->>'theme',
    'buttons', coalesce((select jsonb_agg(jsonb_build_object(
      'id', b.id, 'label', left(b.label, 60), 'url', b.url) order by b.position)
      from (
        select 'main' as id, coalesce(nullif(d.data->>'btn_text',''), 'Destino principal') as label,
          d.data->>'dest' as url, 0::bigint as position
        union all
        select x.value->>'id', x.value->>'label', x.value->>'url', x.ordinality
        from jsonb_array_elements(case when jsonb_typeof(d.data->'buttons') = 'array'
          then d.data->'buttons' else '[]'::jsonb end) with ordinality x
        where x.ordinality <= 19 and d.data->>'format' is distinct from 'Direct (18+)'
          and x.value->>'id' <> 'main'
      ) b where b.id ~ '^[a-zA-Z0-9_-]{1,80}$' and nullif(b.label, '') is not null
        and char_length(b.url) <= 500 and b.url ~ '^https://example[.]com(/[^[:space:]]*)?$'), '[]'::jsonb)
  )
  from public.docs d
  where p_slug ~ '^[a-z0-9_-]{1,80}$' and d.col = 'linkpages'
    and d.data->>'pub' = 'Published' and d.data->>'slug' = p_slug
  order by d.id limit 1;
$$;

create or replace function public.staging_link_hit(p_slug text, p_visit uuid, p_button text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  page_data jsonb;
  page_id text;
  button_label text;
begin
  if p_visit is null or (p_button is not null and p_button !~ '^[a-zA-Z0-9_-]{1,80}$') then
    return false;
  end if;
  page_data := public.staging_link_page(p_slug);
  page_id := page_data->>'id';
  if page_id is null then return false; end if;
  if p_button is not null then
    select b->>'label' into button_label from jsonb_array_elements(page_data->'buttons') b
      where b->>'id' = p_button limit 1;
    if button_label is null then return false; end if;
  end if;
  -- Serializar el cupo por página para que las solicitudes simultáneas respeten el límite.
  perform pg_advisory_xact_lock(hashtextextended(page_id, 0));
  if not exists (select 1 from public.funnel_visits where id = p_visit) then
    if (select count(*) from public.funnel_visits
      where page = page_id and created_at >= now() - interval '1 minute') >= 120 then return false; end if;
    insert into public.funnel_visits(id, page, account)
      values (p_visit, page_id, page_data->>'account') on conflict do nothing;
  end if;
  if not exists (select 1 from public.funnel_visits
    where id = p_visit and page = page_id and created_at >= now() - interval '30 minutes') then return false; end if;
  if p_button is not null then
    if (select count(*) from public.funnel_clicks where visit = p_visit) >= 20 then return false; end if;
    insert into public.funnel_clicks(visit, button, label)
      values (p_visit, p_button, button_label) on conflict do nothing;
  end if;
  return true;
end $$;

create or replace function public.staging_link_stats(p_from date) returns jsonb
language sql stable security definer set search_path = '' as $$
  with visits as (
    select id, page, account, (created_at at time zone 'UTC')::date as day
    from public.funnel_visits
    where public.is_admin() and created_at >= greatest(p_from, current_date - 90)
  ), totals as (
    select v.page, v.account, v.day, count(distinct v.id) as visits,
      count(c.visit) as clicks, count(distinct c.visit) as clicked_visits
    from visits v left join public.funnel_clicks c on c.visit = v.id group by 1,2,3
  ), button_counts as (
    select v.page,v.account,v.day,c.button,max(c.label) as label,count(*) as count
    from visits v join public.funnel_clicks c on c.visit = v.id group by 1,2,3,4
  )
  select coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object(
    'clicks_b', 0, 'bots', 0, 'button_clicks', coalesce((
      select jsonb_object_agg(b.button, jsonb_build_object('label',b.label,'count',b.count))
      from button_counts b where b.page=t.page and b.day=t.day and b.account is not distinct from t.account
    ), '{}'::jsonb))), '[]'::jsonb) from totals t;
$$;
revoke all on function public.staging_link_page(text), public.staging_link_hit(text,uuid,text),
  public.staging_link_stats(date) from public, anon, authenticated;
grant execute on function public.staging_link_page(text), public.staging_link_hit(text,uuid,text) to anon, authenticated;
grant execute on function public.staging_link_stats(date) to authenticated;

insert into public.docs (col,id,data) values
 ('accounts','demo-account','{"name":"Cuenta ficticia","platform":"Instagram"}'),
 ('linkpages','demo-page','{"account_id":"demo-account","pub":"Published","slug":"demo-lb","page_name":"Creadora ficticia","bio":"Página de pruebas de Eleve","format":"Page","dest":"https://example.com/","btn_text":"Destino principal","buttons":[{"id":"details","label":"Más información","url":"https://example.com/info"}]}')
on conflict (col,id) do nothing;
insert into public.docs(col,id,data) values ('models','demo-creator','{"name":"Creadora ficticia"}') on conflict do nothing;
update public.docs set model='demo-creator',data=data || '{"model":"demo-creator"}'::jsonb
where (col,id) in (('linkpages','demo-page'),('accounts','demo-account'))
  and model is null and data->>'model' is null;
commit;
