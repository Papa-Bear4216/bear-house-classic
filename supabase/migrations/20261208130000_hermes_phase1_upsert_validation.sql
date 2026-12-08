-- Validate first-write family_data_upsert_item inserts through
-- family_data_merge_item(null, p_item) so null, non-object, and id-less
-- items are rejected on new keys just like updates.

create or replace function public.family_data_upsert_item(
  p_household_id uuid,
  p_key text,
  p_item jsonb,
  p_owner_member_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_value jsonb;
begin
  insert into public.family_data as fd (key, household_id, value, owner_member_id, updated_at)
  values (
    p_key,
    p_household_id,
    public.family_data_merge_item(null, p_item),
    p_owner_member_id,
    now()
  )
  on conflict (key, household_id) do update
  set value = public.family_data_merge_item(fd.value, p_item),
      updated_at = now()
  returning value into v_value;
  return v_value;
end;
$$;

revoke execute on function public.family_data_upsert_item(uuid, text, jsonb, uuid) from public, anon, authenticated;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.family_data_upsert_item(uuid, text, jsonb, uuid) to service_role';
  end if;
end
$grants$;
