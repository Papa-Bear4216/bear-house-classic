-- Hermes conversational runs and replay-safe execution steps.
-- Server/service_role is the only writer. Authenticated clients may select
-- only rows allowed by hermes_can_see. No prompt, response, or reasoning text
-- is stored in either table.

create table public.hermes_chat_runs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  owner_member_id uuid not null references public.household_members(id) on delete cascade,
  visibility text not null default 'owner'
    check (visibility in ('owner', 'household', 'parents')),
  goal text not null check (char_length(goal) between 1 and 4000),
  status text not null default 'active'
    check (status in ('active', 'waiting', 'completed', 'failed', 'cancelled')),
  wait_reason text
    check (
      wait_reason is null or
      wait_reason in ('approval', 'information', 'schedule', 'dependency', 'error')
    ),
  current_step integer not null default 0 check (current_step >= 0),
  pending_work jsonb not null default '[]'::jsonb
    check (jsonb_typeof(pending_work) = 'array'),
  blocker jsonb
    check (blocker is null or jsonb_typeof(blocker) = 'object'),
  resume_after timestamptz,
  iteration_count integer not null default 0 check (iteration_count >= 0),
  tool_call_count integer not null default 0 check (tool_call_count >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  -- Target for the composite foreign key on hermes_run_steps.
  constraint hermes_chat_runs_scope_key unique (id, household_id, owner_member_id),
  constraint hermes_chat_runs_wait_state check (
    (status = 'waiting' and wait_reason is not null)
    or (status <> 'waiting' and wait_reason is null)
  ),
  constraint hermes_chat_runs_terminal_time check (
    (status in ('completed', 'failed', 'cancelled') and completed_at is not null)
    or (status in ('active', 'waiting') and completed_at is null)
  )
);

create index hermes_chat_runs_household_owner_idx
  on public.hermes_chat_runs (household_id, owner_member_id, created_at desc);

create index hermes_chat_runs_status_idx
  on public.hermes_chat_runs (status, resume_after)
  where status in ('active', 'waiting');

create index hermes_chat_runs_household_updated_idx
  on public.hermes_chat_runs (household_id, updated_at desc);

create trigger hermes_chat_runs_touch
  before update on public.hermes_chat_runs
  for each row execute function public.hermes_touch_updated_at();

create table public.hermes_run_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  household_id uuid not null references public.households(id) on delete cascade,
  owner_member_id uuid not null references public.household_members(id) on delete cascade,
  step_index integer not null check (step_index >= 0),
  attempt integer not null default 1 check (attempt >= 1),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 200),
  tool_name text,
  tool_input jsonb
    check (tool_input is null or jsonb_typeof(tool_input) = 'object'),
  status text not null
    check (
      status in (
        'planned',
        'awaiting_approval',
        'executing',
        'verified',
        'rejected',
        'failed',
        'skipped'
      )
    ),
  action_id uuid references public.hermes_actions(id) on delete set null,
  result jsonb
    check (result is null or jsonb_typeof(result) = 'object'),
  error_code text,
  error_message text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  unique (run_id, step_index),
  unique (household_id, idempotency_key),
  -- A step always has the same household and owner as its run.
  constraint hermes_run_steps_run_scope
    foreign key (run_id, household_id, owner_member_id)
    references public.hermes_chat_runs (id, household_id, owner_member_id)
    on delete cascade
);

create index hermes_run_steps_run_idx
  on public.hermes_run_steps (run_id, step_index);

create index hermes_run_steps_action_idx
  on public.hermes_run_steps (action_id)
  where action_id is not null;

create index hermes_run_steps_incomplete_idx
  on public.hermes_run_steps (run_id, status)
  where status in ('planned', 'awaiting_approval', 'executing');

comment on table public.hermes_chat_runs is
  'Durable conversational Hermes goals and state. No prompt, response, or reasoning text.';

comment on table public.hermes_run_steps is
  'Replay-safe factual execution ledger. Stores tool inputs and verified outcomes, never reasoning.';

alter table public.hermes_chat_runs enable row level security;
alter table public.hermes_run_steps enable row level security;
alter table public.hermes_chat_runs force row level security;
alter table public.hermes_run_steps force row level security;

create policy hermes_chat_runs_select on public.hermes_chat_runs
  for select to authenticated
  using (public.hermes_can_see(household_id, owner_member_id, visibility));

create policy hermes_run_steps_select on public.hermes_run_steps
  for select to authenticated
  using (
    exists (
      select 1
      from public.hermes_chat_runs r
      where r.id = hermes_run_steps.run_id
        and r.household_id = hermes_run_steps.household_id
        and public.hermes_can_see(r.household_id, r.owner_member_id, r.visibility)
    )
  );

revoke all on public.hermes_chat_runs from anon, authenticated;
revoke all on public.hermes_run_steps from anon, authenticated;
grant select on public.hermes_chat_runs to authenticated;
grant select on public.hermes_run_steps to authenticated;
