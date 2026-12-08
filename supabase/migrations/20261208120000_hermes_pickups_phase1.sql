-- Hermes Pickups phase 1.
-- The server (service_role) is the only writer. Browsers may select rows
-- that hermes_can_see allows. Owner-visibility rows are hidden from every
-- other member, including superadmin. No prompt text is stored.

-- ---------------------------------------------------------------------------
-- Settings. Defaults live here so a household can change them without a deploy.
-- timezone null means "use the household's existing zone, otherwise UTC".
-- ---------------------------------------------------------------------------

create table public.hermes_settings (
  household_id uuid primary key references public.households(id) on delete cascade,
  timezone text,
  pass_cadence text not null default 'nightly' check (pass_cadence = 'nightly'),
  autonomy text not null default 'safe_auto' check (autonomy in ('safe_auto', 'ask_first', 'quiet')),
  minors_cloud text not null default 'masked' check (minors_cloud in ('masked', 'local_only', 'off')),
  shared_lists_from_private_sources boolean not null default false,
  local_model_enabled boolean not null default false,
  daily_token_cap integer not null default 60000 check (daily_token_cap >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hermes_member_settings (
  member_id uuid primary key references public.household_members(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  email_visibility text not null default 'owner' check (email_visibility in ('owner', 'household')),
  morning_push boolean not null default false,
  morning_push_local_time time not null default '06:30',
  private_mode boolean not null default false,
  on_device_unsure text not null default 'cloud' check (on_device_unsure in ('cloud', 'ask', 'never')),
  raw_email_retention text not null default 'purge_after_extract'
    check (raw_email_retention in ('purge_after_extract', 'keep_24h', 'keep_7d')),
  own_page_access text not null default 'by_role' check (own_page_access in ('by_role', 'on', 'off')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index hermes_member_settings_household_idx
  on public.hermes_member_settings (household_id);

create or replace function public.hermes_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger hermes_settings_touch
  before update on public.hermes_settings
  for each row execute function public.hermes_touch_updated_at();

create trigger hermes_member_settings_touch
  before update on public.hermes_member_settings
  for each row execute function public.hermes_touch_updated_at();

create or replace function public.hermes_settings_for_new_household()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.hermes_settings (household_id) values (new.id)
  on conflict (household_id) do nothing;
  return new;
end;
$$;

create trigger hermes_settings_after_household
  after insert on public.households
  for each row execute function public.hermes_settings_for_new_household();

-- Adults default morning_push on. Children and pets default it off.
create or replace function public.hermes_member_settings_for_new_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.hermes_member_settings (member_id, household_id, morning_push)
  values (new.id, new.household_id, new.role in ('admin', 'superadmin'))
  on conflict (member_id) do nothing;
  return new;
end;
$$;

create trigger hermes_member_settings_after_member
  after insert on public.household_members
  for each row execute function public.hermes_member_settings_for_new_member();

insert into public.hermes_settings (household_id)
select id from public.households
on conflict (household_id) do nothing;

insert into public.hermes_member_settings (member_id, household_id, morning_push)
select id, household_id, role in ('admin', 'superadmin')
from public.household_members
on conflict (member_id) do nothing;

-- ---------------------------------------------------------------------------
-- Sources, observations, runs, actions, digests, model calls, circuit.
-- ---------------------------------------------------------------------------

create table public.hermes_sources (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  source_key text not null,
  owner_member_id uuid references public.household_members(id) on delete cascade,
  status text not null default 'ok' check (status in ('ok', 'needs_reconnect', 'off')),
  label text,
  blurb text,
  risk_ceiling text not null default 'standard'
    check (risk_ceiling in ('micro', 'standard', 'careful', 'deep_risky')),
  updated_at timestamptz not null default now()
);

create unique index hermes_sources_identity_idx
  on public.hermes_sources (
    household_id,
    source_key,
    coalesce(owner_member_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

create table public.hermes_source_cursors (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  source_key text not null,
  owner_member_id uuid references public.household_members(id) on delete cascade,
  cursor text not null default '',
  updated_at timestamptz not null default now()
);

create unique index hermes_source_cursors_identity_idx
  on public.hermes_source_cursors (
    household_id,
    source_key,
    coalesce(owner_member_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

create table public.hermes_observations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  source_key text not null,
  owner_member_id uuid not null references public.household_members(id) on delete cascade,
  visibility text not null default 'owner' check (visibility in ('owner', 'household', 'parents')),
  external_id text not null,
  title text,
  body text,
  link text,
  observed_at timestamptz not null default now(),
  raw_purged_at timestamptz,
  created_at timestamptz not null default now(),
  unique (household_id, source_key, owner_member_id, external_id)
);

create index hermes_observations_household_idx
  on public.hermes_observations (household_id, observed_at desc);

create table public.hermes_runs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  local_day date not null,
  status text not null default 'running'
    check (status in ('running', 'ok', 'partial', 'paused', 'error')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  lease_owner text,
  lease_expires_at timestamptz,
  time_budget_ms integer not null default 20000 check (time_budget_ms > 0),
  resume_first boolean not null default false,
  unique (household_id, local_day)
);

create index hermes_runs_resume_idx
  on public.hermes_runs (resume_first, started_at)
  where status = 'partial';

create table public.hermes_actions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  owner_member_id uuid not null references public.household_members(id) on delete cascade,
  run_id uuid references public.hermes_runs(id) on delete set null,
  observation_id uuid references public.hermes_observations(id) on delete set null,
  visibility text not null default 'owner' check (visibility in ('owner', 'household', 'parents')),
  shared_at timestamptz,
  shared_by uuid references public.household_members(id) on delete set null,
  action_type text not null,
  decision text not null default 'proposal'
    check (decision in ('auto', 'proposal', 'approved', 'rejected', 'undone')),
  confidence numeric(4, 3),
  verified boolean not null default false,
  payload jsonb not null default '{}'::jsonb,
  undo_payload jsonb,
  evidence jsonb not null default '{}'::jsonb,
  target_key text,
  target_item_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hermes_actions_quote_bytes check (
    not (evidence ? 'quote')
    or (
      jsonb_typeof(evidence->'quote') = 'string'
      and octet_length(evidence->>'quote') <= 200
    )
  )
);

create index hermes_actions_household_idx
  on public.hermes_actions (household_id, created_at desc);
create index hermes_actions_owner_idx
  on public.hermes_actions (owner_member_id);

create trigger hermes_actions_touch
  before update on public.hermes_actions
  for each row execute function public.hermes_touch_updated_at();

create table public.hermes_digests (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  member_id uuid not null references public.household_members(id) on delete cascade,
  run_id uuid references public.hermes_runs(id) on delete set null,
  local_day date not null,
  headline text not null,
  lines jsonb not null default '[]'::jsonb,
  push_after timestamptz,
  push_attempts integer not null default 0 check (push_attempts >= 0),
  pushed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (member_id, local_day)
);

create index hermes_digests_household_idx
  on public.hermes_digests (household_id, local_day);

-- Token ledger only. Do not add a prompt or response column.
create table public.hermes_model_calls (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  run_id uuid references public.hermes_runs(id) on delete set null,
  lane text not null,
  model text not null,
  status text not null,
  input_tokens integer,
  output_tokens integer,
  token_source text check (token_source in ('reported', 'estimated')),
  created_at timestamptz not null default now()
);

comment on table public.hermes_model_calls is
  'One row per model call. Prompt text and response text are never stored.';

create index hermes_model_calls_household_idx
  on public.hermes_model_calls (household_id, created_at desc);

create table public.hermes_circuit (
  household_id uuid not null references public.households(id) on delete cascade,
  scope text not null default 'pass',
  strikes integer not null default 0 check (strikes >= 0),
  open_until timestamptz,
  last_status text,
  updated_at timestamptz not null default now(),
  primary key (household_id, scope)
);

create table public.hermes_shared_lists (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  list_key text not null check (list_key in ('shopping', 'meals', 'pantry')),
  item_id text not null,
  owner_member_id uuid not null references public.household_members(id) on delete cascade,
  source_action_id uuid references public.hermes_actions(id) on delete set null,
  added_by text not null default 'hermes',
  created_at timestamptz not null default now(),
  unique (household_id, list_key, item_id)
);

create index hermes_shared_lists_owner_idx
  on public.hermes_shared_lists (owner_member_id);

-- ---------------------------------------------------------------------------
-- Visibility. Children and pets see their own page only when a parent sets
-- own_page_access to 'on'. by_role leaves that page off.
-- ---------------------------------------------------------------------------

create or replace function public.hermes_page_open(p_role text, p_access text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case
    when p_role in ('child', 'pet') then coalesce(p_access, 'by_role') = 'on'
    else coalesce(p_access, 'by_role') <> 'off'
  end;
$$;

create or replace function public.hermes_can_see(
  p_household_id uuid,
  p_owner_member_id uuid,
  p_visibility text
) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.household_members me
    left join public.hermes_member_settings ms on ms.member_id = me.id
    where me.auth_user_id = (select auth.uid())
      and me.household_id = p_household_id
      and public.hermes_page_open(me.role, ms.own_page_access)
      and (
        (p_visibility = 'owner' and me.id = p_owner_member_id)
        or p_visibility = 'household'
        or (p_visibility = 'parents' and me.role in ('admin', 'superadmin'))
      )
  );
$$;

comment on function public.hermes_can_see(uuid, uuid, text) is
  'True only for rows the signed-in member may see. visibility=owner matches the owner and nobody else, superadmin included.';

create or replace function public.hermes_purge_raw(p_observation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.hermes_observations
  set body = null,
      title = null,
      raw_purged_at = coalesce(raw_purged_at, now())
  where id = p_observation_id;
end;
$$;

-- Replace one id inside a family_data JSON array, or append it. One statement,
-- so two writers cannot drop each other's item the way a read-modify-write can.
-- Does not stamp owner_member_id onto an existing shared row: that would hide
-- every item in the array. A new row may carry owner_member_id when the caller
-- passes one (per-member keys). Item-level privacy is enforced by readers.
create or replace function public.family_data_merge_item(p_current jsonb, p_item jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_id text;
  v_next jsonb := '[]'::jsonb;
  v_found boolean := false;
  v_elem jsonb;
begin
  if p_item is null or jsonb_typeof(p_item) <> 'object' then
    raise exception 'family_data item must be an object';
  end if;
  v_id := p_item->>'id';
  if v_id is null or btrim(v_id) = '' then
    raise exception 'family_data item id is required';
  end if;
  if p_current is null then
    return jsonb_build_array(p_item);
  end if;
  if jsonb_typeof(p_current) <> 'array' then
    raise exception 'family_data value is not an array';
  end if;
  for v_elem in select value from jsonb_array_elements(p_current)
  loop
    if v_elem->>'id' = v_id then
      v_next := v_next || jsonb_build_array(p_item);
      v_found := true;
    else
      v_next := v_next || jsonb_build_array(v_elem);
    end if;
  end loop;
  if not v_found then
    v_next := v_next || jsonb_build_array(p_item);
  end if;
  return v_next;
end;
$$;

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
    jsonb_build_array(p_item),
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

-- ---------------------------------------------------------------------------
-- RLS. Select only. No insert/update/delete policies, so authenticated writes
-- fail. service_role bypasses RLS and is the writer.
-- ---------------------------------------------------------------------------

alter table public.hermes_settings enable row level security;
alter table public.hermes_member_settings enable row level security;
alter table public.hermes_sources enable row level security;
alter table public.hermes_source_cursors enable row level security;
alter table public.hermes_observations enable row level security;
alter table public.hermes_runs enable row level security;
alter table public.hermes_actions enable row level security;
alter table public.hermes_digests enable row level security;
alter table public.hermes_model_calls enable row level security;
alter table public.hermes_circuit enable row level security;
alter table public.hermes_shared_lists enable row level security;

alter table public.hermes_settings force row level security;
alter table public.hermes_member_settings force row level security;
alter table public.hermes_sources force row level security;
alter table public.hermes_source_cursors force row level security;
alter table public.hermes_observations force row level security;
alter table public.hermes_runs force row level security;
alter table public.hermes_actions force row level security;
alter table public.hermes_digests force row level security;
alter table public.hermes_model_calls force row level security;
alter table public.hermes_circuit force row level security;
alter table public.hermes_shared_lists force row level security;

create policy hermes_settings_select on public.hermes_settings
  for select to authenticated
  using (
    exists (
      select 1
      from public.household_members me
      left join public.hermes_member_settings ms on ms.member_id = me.id
      where me.auth_user_id = (select auth.uid())
        and me.household_id = hermes_settings.household_id
        and public.hermes_page_open(me.role, ms.own_page_access)
    )
  );

create policy hermes_member_settings_select on public.hermes_member_settings
  for select to authenticated
  using (
    member_id in (
      select id from public.household_members where auth_user_id = (select auth.uid())
    )
    or exists (
      select 1 from public.household_members me
      where me.auth_user_id = (select auth.uid())
        and me.household_id = hermes_member_settings.household_id
        and me.role in ('admin', 'superadmin')
    )
  );

create policy hermes_sources_select on public.hermes_sources
  for select to authenticated
  using (
    (
      owner_member_id is null
      and exists (
        select 1 from public.household_members me
        where me.auth_user_id = (select auth.uid())
          and me.household_id = hermes_sources.household_id
          and me.role in ('admin', 'superadmin')
      )
    )
    or (
      owner_member_id is not null
      and public.hermes_can_see(household_id, owner_member_id, 'owner')
    )
  );

create policy hermes_source_cursors_select on public.hermes_source_cursors
  for select to authenticated
  using (
    (
      owner_member_id is null
      and exists (
        select 1 from public.household_members me
        where me.auth_user_id = (select auth.uid())
          and me.household_id = hermes_source_cursors.household_id
          and me.role in ('admin', 'superadmin')
      )
    )
    or (
      owner_member_id is not null
      and public.hermes_can_see(household_id, owner_member_id, 'owner')
    )
  );

create policy hermes_observations_select on public.hermes_observations
  for select to authenticated
  using (public.hermes_can_see(household_id, owner_member_id, visibility));

create policy hermes_runs_select on public.hermes_runs
  for select to authenticated
  using (
    exists (
      select 1 from public.household_members me
      where me.auth_user_id = (select auth.uid())
        and me.household_id = hermes_runs.household_id
        and me.role in ('admin', 'superadmin')
    )
  );

create policy hermes_actions_select on public.hermes_actions
  for select to authenticated
  using (public.hermes_can_see(household_id, owner_member_id, visibility));

create policy hermes_digests_select on public.hermes_digests
  for select to authenticated
  using (public.hermes_can_see(household_id, member_id, 'owner'));

create policy hermes_model_calls_select on public.hermes_model_calls
  for select to authenticated
  using (
    exists (
      select 1 from public.household_members me
      where me.auth_user_id = (select auth.uid())
        and me.household_id = hermes_model_calls.household_id
        and me.role in ('admin', 'superadmin')
    )
  );

create policy hermes_circuit_select on public.hermes_circuit
  for select to authenticated
  using (
    exists (
      select 1 from public.household_members me
      where me.auth_user_id = (select auth.uid())
        and me.household_id = hermes_circuit.household_id
        and me.role in ('admin', 'superadmin')
    )
  );

create policy hermes_shared_lists_select on public.hermes_shared_lists
  for select to authenticated
  using (
    exists (
      select 1
      from public.household_members me
      left join public.hermes_member_settings ms on ms.member_id = me.id
      where me.auth_user_id = (select auth.uid())
        and me.household_id = hermes_shared_lists.household_id
        and public.hermes_page_open(me.role, ms.own_page_access)
    )
  );

revoke all on public.hermes_settings from anon, authenticated;
revoke all on public.hermes_member_settings from anon, authenticated;
revoke all on public.hermes_sources from anon, authenticated;
revoke all on public.hermes_source_cursors from anon, authenticated;
revoke all on public.hermes_observations from anon, authenticated;
revoke all on public.hermes_runs from anon, authenticated;
revoke all on public.hermes_actions from anon, authenticated;
revoke all on public.hermes_digests from anon, authenticated;
revoke all on public.hermes_model_calls from anon, authenticated;
revoke all on public.hermes_circuit from anon, authenticated;
revoke all on public.hermes_shared_lists from anon, authenticated;

grant select on public.hermes_settings to authenticated;
grant select on public.hermes_member_settings to authenticated;
grant select on public.hermes_sources to authenticated;
grant select on public.hermes_source_cursors to authenticated;
grant select on public.hermes_observations to authenticated;
grant select on public.hermes_runs to authenticated;
grant select on public.hermes_actions to authenticated;
grant select on public.hermes_digests to authenticated;
grant select on public.hermes_model_calls to authenticated;
grant select on public.hermes_circuit to authenticated;
grant select on public.hermes_shared_lists to authenticated;

revoke all on function public.hermes_can_see(uuid, uuid, text) from public;
revoke execute on function public.hermes_purge_raw(uuid) from public, anon, authenticated;
revoke execute on function public.family_data_merge_item(jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.family_data_upsert_item(uuid, text, jsonb, uuid) from public, anon, authenticated;
revoke execute on function public.hermes_settings_for_new_household() from public, anon, authenticated;
revoke execute on function public.hermes_member_settings_for_new_member() from public, anon, authenticated;

grant execute on function public.hermes_page_open(text, text) to authenticated;
grant execute on function public.hermes_can_see(uuid, uuid, text) to authenticated;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.hermes_purge_raw(uuid) to service_role';
    execute 'grant execute on function public.family_data_merge_item(jsonb, jsonb) to service_role';
    execute 'grant execute on function public.family_data_upsert_item(uuid, text, jsonb, uuid) to service_role';
    execute 'grant execute on function public.hermes_can_see(uuid, uuid, text) to service_role';
    execute 'grant execute on function public.hermes_page_open(text, text) to service_role';
    execute 'grant execute on function public.hermes_touch_updated_at() to service_role';
    execute 'grant execute on function public.hermes_settings_for_new_household() to service_role';
    execute 'grant execute on function public.hermes_member_settings_for_new_member() to service_role';
  end if;
end
$grants$;
