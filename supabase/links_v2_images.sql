-- Eleve · fotos subidas desde el CRM para las landings + iconos de redes en los botones.
-- Las fotos van a un bucket público ("linkpages"); las landings las sirven a través de /i/<ruta>
-- en el propio dominio de la modelo (así la página no enlaza a Supabase).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('linkpages', 'linkpages', true, 8388608, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists linkpages_admin_write on storage.objects;
create policy linkpages_admin_write on storage.objects for insert to authenticated
  with check (bucket_id = 'linkpages' and public.is_admin());
drop policy if exists linkpages_admin_update on storage.objects;
create policy linkpages_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'linkpages' and public.is_admin()) with check (bucket_id = 'linkpages' and public.is_admin());
drop policy if exists linkpages_admin_delete on storage.objects;
create policy linkpages_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'linkpages' and public.is_admin());
drop policy if exists linkpages_admin_read on storage.objects;
create policy linkpages_admin_read on storage.objects for select to authenticated
  using (bucket_id = 'linkpages' and public.is_admin());

-- Imagen válida: https://… o img:<ruta en el bucket>
create or replace function public.lb_img(p text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p ~ '^img:[A-Za-z0-9][A-Za-z0-9/_.-]{2,200}$' and p !~ '[.][.]' then p
    else public.lb_https(p) end;
$$;
revoke all on function public.lb_img(text) from public, anon, authenticated;

create or replace function public.lb_buttons(d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(b order by b->>'_o'), '[]'::jsonb) from (
    select jsonb_build_object('_o', '0000', 'id', 'main',
      'label', left(coalesce(nullif(d->>'btn_text', ''), 'OnlyFans'), 60),
      'img', public.lb_img(d->>'btn_img'), 'adult', true, 'main', true, 'social', false,
      'url', public.lb_https(d->>'dest'), 'url_b', public.lb_https(d->>'dest_b'),
      'split', coalesce((d->>'split')::numeric, 50)) as b
    where public.lb_https(d->>'dest') is not null
    union all
    select jsonb_build_object('_o', lpad(x.ordinality::text, 4, '0'), 'id', x.value->>'id',
      'label', left(x.value->>'label', 60), 'img', public.lb_img(x.value->>'img'),
      'platform', left(coalesce(x.value->>'platform', ''), 30),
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
revoke all on function public.lb_buttons(jsonb) from public, anon, authenticated;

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
    'icon_color', coalesce((d->>'icon_color')::boolean, false),
    'theme', d->>'theme', 'online', coalesce((d->>'online')::boolean, false),
    'photo', public.lb_img(d->>'photo'), 'og_image', public.lb_img(d->>'og_image'),
    'escape', coalesce((d->>'escape')::boolean, true),
    'lang', case when d->>'lang' in ('es', 'en') then d->>'lang' else 'en' end,
    'buttons', (select coalesce(jsonb_agg(b - 'url' - 'url_b' - 'split' - '_o'), '[]'::jsonb)
                from jsonb_array_elements(public.lb_buttons(d)) b));
end $$;
