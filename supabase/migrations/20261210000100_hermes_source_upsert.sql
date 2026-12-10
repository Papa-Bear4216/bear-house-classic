-- Upsert sources through a function so PostgreSQL can target the unique
-- expression index that treats a null owner as the household-level row.
-- A null label, blurb, or risk ceiling keeps the stored value.
create or replace function public.hermes_upsert_source(
  p_household_id uuid,
  p_source_key text,
  p_owner_member_id uuid,
  p_status text,
  p_label text,
  p_blurb text,
  p_risk_ceiling text
) returns public.hermes_sources
language sql
security definer
set search_path = public
as $$
  insert into public.hermes_sources as s (
    household_id, source_key, owner_member_id, status, label, blurb, risk_ceiling
  )
  values (
    p_household_id, p_source_key, p_owner_member_id, p_status, p_label, p_blurb,
    coalesce(p_risk_ceiling, 'standard')
  )
  on conflict (
    household_id,
    source_key,
    (coalesce(owner_member_id, '00000000-0000-0000-0000-000000000000'::uuid))
  ) do update
  set status = excluded.status,
      label = coalesce(p_label, s.label),
      blurb = coalesce(p_blurb, s.blurb),
      risk_ceiling = coalesce(p_risk_ceiling, s.risk_ceiling),
      updated_at = now()
  returning s.*;
$$;

revoke execute on function public.hermes_upsert_source(uuid, text, uuid, text, text, text, text)
  from public, anon, authenticated;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.hermes_upsert_source(uuid, text, uuid, text, text, text, text) to service_role';
  end if;
end
$grants$;
