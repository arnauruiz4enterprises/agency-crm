-- ===== Rol «manager» (Account Manager): solo Posting + sus tareas. Sin contraseñas, sin CD Interface =====
alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role = any (array['admin'::text,'model'::text,'manager'::text]));

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles where user_id = auth.uid() and role = 'manager');
$$;
create or replace function public.my_name() returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce(nullif(btrim(display_name),''), email) from public.profiles where user_id = auth.uid();
$$;
-- contenido que ve el manager: solo redes (nada de OnlyFans, chatting ni tareas de la modelo) y solo lo ya aprobado para postear
create or replace function public.mgr_content_ok(d jsonb) returns boolean
language sql immutable as $$
  select coalesce(d->>'type','') not in ('OF Post','OF Story','Chatting Sales Content','Other Tasks')
     and coalesce(d->>'status','') in ('Approved','Semi-Posted','Posted');
$$;
create or replace function public.mgr_row_ok(p_col text, d jsonb) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select p_col in ('accounts','actions','variations')
      or (p_col = 'content' and public.mgr_content_ok(d))
      or (p_col = 'tasks' and public.my_name() is not null and coalesce(d->'assignee','[]'::jsonb) ? public.my_name());
$$;

drop policy if exists docs_manager_read on public.docs;
create policy docs_manager_read on public.docs for select to authenticated
  using ((select public.is_manager()) and public.mgr_row_ok(col, data));
drop policy if exists docs_manager_insert on public.docs;
create policy docs_manager_insert on public.docs for insert to authenticated
  with check ((select public.is_manager()) and col = 'actions');
drop policy if exists docs_manager_update on public.docs;
create policy docs_manager_update on public.docs for update to authenticated
  using ((select public.is_manager()) and public.mgr_row_ok(col, data))
  with check ((select public.is_manager()) and public.mgr_row_ok(col, data));

-- lo que un manager puede cambiar de cada tipo de registro (lo demás se queda como estaba, sin error)
create or replace function public.manager_write_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare allowed text[]; k text; d jsonb;
begin
  if auth.uid() is null or not public.is_manager() then return new; end if;
  if tg_op = 'INSERT' then
    if new.col <> 'actions' then raise exception 'No permitido para este rol'; end if;
    return new;
  end if;
  new.col := old.col; new.id := old.id;
  if new.col = 'actions' then return new; end if;
  new.model := old.model;
  allowed := case new.col
    when 'variations' then array['vstatus','posted','posted_at','ig_link','views','trial_made','seen']
    when 'content'    then array['status','auto_post','status_changed']
    when 'accounts'   then array['health','status','health_checked','reach_30d','followers','clicks','reach_updated','reach_change']
    when 'tasks'      then array['status','completed']
    else array[]::text[] end;
  d := old.data;
  foreach k in array allowed loop
    if new.data ? k then d := jsonb_set(d, array[k], new.data->k, true); else d := d - k; end if;
  end loop;
  if new.col = 'content' and coalesce(d->>'status','') not in ('Approved','Semi-Posted','Posted') then
    d := jsonb_set(d, '{status}', old.data->'status', true);
  end if;
  new.data := d;
  return new;
end $$;
drop trigger if exists aa_manager_write_guard on public.docs;
create trigger aa_manager_write_guard before insert or update on public.docs
  for each row execute function public.manager_write_guard();

-- modelos: el manager solo recibe id, nombre, estado y tier (nada de notas, links de OF, Drive ni formularios)
create or replace function public.staff_models() returns table(id text, name text, mstatus text, tier text)
language sql stable security definer set search_path to 'public' as $$
  select d.id, d.data->>'name', d.data->>'mstatus', d.data->>'tier'
    from public.docs d where d.col = 'models' and (public.is_manager() or public.is_admin());
$$;
revoke all on function public.staff_models() from public, anon;
grant execute on function public.staff_models() to authenticated;

-- archivos: el manager solo abre los vídeos editados del contenido que puede ver y las capturas de las tareas de posting
create or replace function public.mgr_file_ok(p text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_manager() and (
    exists (select 1 from public.docs d where d.col = 'actions' and d.id = split_part(p,'/',2))
    or exists (select 1 from public.docs d where d.col = 'content' and d.id = split_part(p,'/',2) and public.mgr_content_ok(d.data)
               and d.data->'edited_files' @> jsonb_build_array(jsonb_build_object('path', p)))
    or exists (select 1 from public.docs d where d.col = 'content' and public.mgr_content_ok(d.data)
               and d.data->'edited_files' @> jsonb_build_array(jsonb_build_object('path', p))));
$$;
create or replace function public.mgr_upload_ok(p text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_manager() and exists (select 1 from public.docs d where d.col = 'actions' and d.id = split_part(p,'/',2));
$$;
drop policy if exists proposals_files_manager_read on storage.objects;
create policy proposals_files_manager_read on storage.objects for select to authenticated
  using (bucket_id = 'proposals' and public.mgr_file_ok(name));
drop policy if exists proposals_files_manager_insert on storage.objects;
create policy proposals_files_manager_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'proposals' and public.mgr_upload_ok(name));
drop policy if exists proposals_files_manager_delete on storage.objects;
create policy proposals_files_manager_delete on storage.objects for delete to authenticated
  using (bucket_id = 'proposals' and public.mgr_upload_ok(name));

-- ===== Assignee automático de las tareas de posting =====
create or replace function public.default_poster() returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce(nullif(btrim(display_name),''), email) from public.profiles where role = 'manager' order by created_at limit 1;
$$;
create or replace function public.action_assignee(p_acc text) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select case
    when jsonb_typeof(a.data->'assignee') = 'array' and jsonb_array_length(a.data->'assignee') > 0 then a.data->'assignee'
    when jsonb_typeof(a.data->'assignee') = 'string' and a.data->>'assignee' <> '' then jsonb_build_array(a.data->>'assignee')
    when public.default_poster() is not null then jsonb_build_array(public.default_poster())
    else null end
  from (select 1) x left join public.docs a on a.col = 'accounts' and a.id = p_acc;
$$;
create or replace function public.actions_auto_assignee() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare j jsonb;
begin
  if new.col = 'actions' and (new.data->>'account_id') is not null
     and (new.data->'assignee' is null or new.data->'assignee' in ('null'::jsonb,'[]'::jsonb,'""'::jsonb)) then
    j := public.action_assignee(new.data->>'account_id');
    if j is not null then new.data := jsonb_set(new.data, '{assignee}', j, true); end if;
  end if;
  return new;
end $$;
drop trigger if exists actions_auto_assignee on public.docs;
create trigger actions_auto_assignee before insert on public.docs
  for each row when (new.col = 'actions') execute function public.actions_auto_assignee();

-- rellena (o, con p_force, recalcula) el assignee de las tareas abiertas
create or replace function public.assign_open_actions(p_acc text default null, p_force boolean default false) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  with t as (
    select d.id, public.action_assignee(d.data->>'account_id') j
      from public.docs d
     where d.col = 'actions' and coalesce(d.data->>'status','To Do') = 'To Do'
       and (d.data->>'account_id') is not null
       and (p_acc is null or d.data->>'account_id' = p_acc)
       and (p_force or d.data->'assignee' is null or d.data->'assignee' in ('null'::jsonb,'[]'::jsonb,'""'::jsonb))
  )
  update public.docs d
     set data = case when t.j is null then d.data - 'assignee' else jsonb_set(d.data, '{assignee}', t.j, true) end,
         updated_at = now()
    from t where d.col = 'actions' and d.id = t.id
     and (d.data->'assignee') is distinct from t.j;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.assign_open_actions(text, boolean) from public, anon, authenticated;

-- si cambia el assignee de una cuenta, sus tareas abiertas cambian con ella
create or replace function public.accounts_assignee_sync() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if (old.data->'assignee') is distinct from (new.data->'assignee') then
    perform public.assign_open_actions(new.id, true);
  end if;
  return null;
end $$;
drop trigger if exists accounts_assignee_sync on public.docs;
create trigger accounts_assignee_sync after update on public.docs
  for each row when (new.col = 'accounts') execute function public.accounts_assignee_sync();

-- al crear (o renombrar) al account manager, las tareas abiertas pasan a su nombre
create or replace function public.profiles_manager_sync() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare o text; nw text;
begin
  nw := coalesce(nullif(btrim(new.display_name),''), new.email);
  if tg_op = 'UPDATE' and old.role = 'manager' and new.role = 'manager' then
    o := coalesce(nullif(btrim(old.display_name),''), old.email);
    if o is distinct from nw and o is not null and nw is not null then
      update public.docs d
         set data = jsonb_set(d.data, '{assignee}', (select jsonb_agg(case when x = o then nw else x end) from jsonb_array_elements_text(d.data->'assignee') x), true),
             updated_at = now()
       where d.col in ('actions','tasks','accounts') and jsonb_typeof(d.data->'assignee') = 'array' and d.data->'assignee' ? o
         and (d.col <> 'actions' or coalesce(d.data->>'status','To Do') = 'To Do');
    end if;
  end if;
  if new.role = 'manager' then perform public.assign_open_actions(null, false); end if;
  return null;
end $$;
drop trigger if exists profiles_manager_sync on public.profiles;
create trigger profiles_manager_sync after insert or update of role, display_name on public.profiles
  for each row execute function public.profiles_manager_sync();

-- cuentas que sigue llevando Arnau (solo en su teléfono / su ordenador)
update public.docs set data = jsonb_set(data, '{assignee}', '["Arnau Ruiz"]'::jsonb, true), updated_at = now()
 where col = 'accounts' and id in ('ig-sweetmirandaa03','x-sweetxmirii','x-sweetmirandaa03');
