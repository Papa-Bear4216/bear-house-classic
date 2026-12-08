-- Upsert source cursors through a function so PostgreSQL can target the
-- unique expression index that treats a null owner as the household-level row.
create or replace function public.hermes_upsert_source_cursor(
  p_household_id uuid,
  p_source_key text,
  p_owner_member_id uuid,
  p_cursor text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.hermes_source_cursors (
    household_id,
    source_key,
    owner_member_id,
    cursor
  )
  values (
    p_household_id,
    p_source_key,
    p_owner_member_id,
    p_cursor
  )
  on conflict (
    household_id,
    source_key,
    (coalesce(owner_member_id, '00000000-0000-0000-0000-000000000000'::uuid))
  ) do update
  set cursor = excluded.cursor,
      updated_at = now();
end;
$$;

revoke execute on function public.hermes_upsert_source_cursor(uuid, text, uuid, text)
  from public, anon, authenticated;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.hermes_upsert_source_cursor(uuid, text, uuid, text) to service_role';
  end if;
end
$grants$;
