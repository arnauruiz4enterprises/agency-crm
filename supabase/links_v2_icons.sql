-- Link pages v2 · estilo de iconos (mix / color / white) y encuadre vertical de la portada.
-- Solo reemplaza lb_page (no toca datos). Idempotente.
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
    'escape', coalesce((d->>'escape')::boolean, true),
    'lang', case when d->>'lang' in ('es', 'en') then d->>'lang' else 'en' end,
    'buttons', (select coalesce(jsonb_agg(b - 'url' - 'url_b' - 'split' - '_o'), '[]'::jsonb)
                from jsonb_array_elements(public.lb_buttons(d)) b));
end $$;
