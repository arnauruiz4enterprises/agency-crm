-- Link pages v2 · animaciones de botones (pulse/bounce/pop/shake/wobble/glow) y medidas de la imagen al compartir.
-- Solo reemplaza funciones. Idempotente.
create or replace function public.lb_buttons(d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(b order by b->>'_o'), '[]'::jsonb) from (
    select jsonb_build_object('_o', '0000', 'id', 'main',
      'label', left(coalesce(nullif(d->>'btn_text', ''), 'OnlyFans'), 60),
      'img', public.lb_img(d->>'btn_img'), 'adult', true, 'main', true, 'social', false,
      'anim', case when d->>'btn_anim' in ('pulse', 'bounce', 'pop', 'shake', 'wobble', 'glow') then d->>'btn_anim' end,
      'url', public.lb_https(d->>'dest'), 'url_b', public.lb_https(d->>'dest_b'),
      'split', coalesce((d->>'split')::numeric, 50)) as b
    where public.lb_https(d->>'dest') is not null
    union all
    select jsonb_build_object('_o', lpad(x.ordinality::text, 4, '0'), 'id', x.value->>'id',
      'label', left(x.value->>'label', 60), 'img', public.lb_img(x.value->>'img'),
      'platform', left(coalesce(x.value->>'platform', ''), 30),
      'anim', case when x.value->>'anim' in ('pulse', 'bounce', 'pop', 'shake', 'wobble', 'glow') then x.value->>'anim' end,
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
    'icon_style', case when d->>'icon_style' in ('mix', 'color', 'white') then d->>'icon_style'
                       when coalesce((d->>'icon_color')::boolean, false) then 'color' else 'mix' end,
    'cover_y', case when coalesce(d->>'cover_y', '') ~ '^[0-9]{1,3}$' then least(100, (d->>'cover_y')::int) else 20 end,
    'card_y', case when coalesce(d->>'card_y', '') ~ '^[0-9]{1,3}$' then least(100, (d->>'card_y')::int) else 30 end,
    'theme', d->>'theme', 'online', coalesce((d->>'online')::boolean, false),
    'photo', public.lb_img(d->>'photo'), 'og_image', public.lb_img(d->>'og_image'), 'og_auto', public.lb_img(d->>'og_auto'),
    'og_w', case when coalesce(d->>'og_auto_w', '') ~ '^[0-9]{2,5}$' and nullif(d->>'og_auto', '') is not null then (d->>'og_auto_w')::int end,
    'og_h', case when coalesce(d->>'og_auto_h', '') ~ '^[0-9]{2,5}$' and nullif(d->>'og_auto', '') is not null then (d->>'og_auto_h')::int end,
    'escape', coalesce((d->>'escape')::boolean, true),
    'lang', case when d->>'lang' in ('es', 'en') then d->>'lang' else 'en' end,
    'buttons', (select coalesce(jsonb_agg(b - 'url' - 'url_b' - 'split' - '_o'), '[]'::jsonb)
                from jsonb_array_elements(public.lb_buttons(d)) b));
end $$;
