-- Tighten family_data SELECT RLS for Hermes owner-private keys (*:owner:*)
-- so another member — including superadmin — can never read them.
-- Existing finance rows (without ':owner:' in key) keep their 20260913 behavior.

drop policy if exists "members read own household data" on public.family_data;

create policy "members read own household data" on public.family_data
  for select
  to authenticated
  using (
    household_id in (select household_id from public.household_members where auth_user_id = (select auth.uid()))
    and (
      case
        when key like '%:owner:%' then
          owner_member_id in (select id from public.household_members where auth_user_id = (select auth.uid()))
        else (
          owner_member_id is null
          or owner_member_id in (select id from public.household_members where auth_user_id = (select auth.uid()))
          or exists (
            select 1 from public.household_members
            where auth_user_id = (select auth.uid()) and role = 'superadmin'
          )
        )
      end
    )
  );

-- Atomic per-item removal for Hermes Undo, so concurrent client syncs are not clobbered.
create or replace function public.family_data_remove_item(
  p_household_id uuid,
  p_key text,
  p_item_id text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_value jsonb;
begin
  if p_item_id is null or btrim(p_item_id) = '' then
    raise exception 'family_data item id is required';
  end if;

  update public.family_data
  set value = coalesce(
    (
      select jsonb_agg(elem)
      from jsonb_array_elements(
        case when jsonb_typeof(value) = 'array' then value else '[]'::jsonb end
      ) as elem
      where elem->>'id' is distinct from p_item_id
    ),
    '[]'::jsonb
  ),
  updated_at = now()
  where household_id = p_household_id
    and key = p_key
  returning value into v_value;

  return coalesce(v_value, '[]'::jsonb);
end;
$$;

revoke execute on function public.family_data_remove_item(uuid, text, text) from public, anon, authenticated;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.family_data_remove_item(uuid, text, text) to service_role';
  end if;
end
$grants$;
