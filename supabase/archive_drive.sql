-- Archivo de vídeos en Google Drive (función "archive-drive")
--
-- 1) YA APLICADO (1-dic-2026): función para que archive-drive escriba en una tarea sin pisar el resto.
create or replace function public.docs_merge(p_col text, p_id text, p_patch jsonb) returns void
language sql security definer set search_path = public as $$
  update public.docs set data = data || p_patch, updated_at = now() where col = p_col and id = p_id;
$$;
revoke all on function public.docs_merge(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.docs_merge(text, text, jsonb) to service_role;

-- 2) PENDIENTE: ejecutar SOLO cuando estén puestos los secretos GOOGLE_SA_JSON, DRIVE_ROOT_ID,
--    ARCHIVE_KEY y ARCHIVE_ENABLED=1 en Edge Functions → Secrets. Lanza el archivo cada hora.
--
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- select vault.create_secret('<MISMA ARCHIVE_KEY QUE EN LOS SECRETOS>', 'archive_key');
-- select cron.schedule('archive-drive-hourly', '17 * * * *', $cron$
--   select net.http_post(
--     url := 'https://jlayspupohmyejbnldgk.supabase.co/functions/v1/archive-drive',
--     headers := jsonb_build_object('Content-Type', 'application/json',
--                'x-archive-key', (select decrypted_secret from vault.decrypted_secrets where name = 'archive_key')),
--     body := '{"action":"tick"}'::jsonb,
--     timeout_milliseconds := 400000);
-- $cron$);
--
-- Para apagarlo:  select cron.unschedule('archive-drive-hourly');
