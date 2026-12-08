-- A1 / A23 against a database that already has the phase 1 migration.
-- Uses auth.uid() via request.jwt.claim.sub. Names are fixtures, not a real household.
-- Run as a role that can SET ROLE authenticated (the table owner / postgres).

insert into public.households (id, name) values
  ('11111111-1111-4111-8111-111111111111', 'TEST Household A'),
  ('22222222-2222-4222-8222-222222222222', 'TEST Household B');

insert into public.household_members (id, household_id, auth_user_id, name, role) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'TEST Parent A', 'admin'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', '11111111-1111-4111-8111-111111111111', 'aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'TEST Parent B', 'superadmin'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', '11111111-1111-4111-8111-111111111111', 'aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'TEST Kid', 'child'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '22222222-2222-4222-8222-222222222222', 'bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'TEST Neighbor', 'admin');

-- A23: new households and members received the public defaults.
do $$
declare
  s public.hermes_settings%rowtype;
  adult boolean;
  child boolean;
begin
  select * into s from public.hermes_settings where household_id = '11111111-1111-4111-8111-111111111111';
  if s.timezone is not null
     or s.pass_cadence <> 'nightly'
     or s.autonomy <> 'safe_auto'
     or s.minors_cloud <> 'masked'
     or s.shared_lists_from_private_sources
     or s.local_model_enabled
     or s.daily_token_cap <> 60000 then
    raise exception 'A23 household defaults mismatch';
  end if;
  select morning_push into adult from public.hermes_member_settings
    where member_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  select morning_push into child from public.hermes_member_settings
    where member_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
  if adult is not true or child is not false then
    raise exception 'A23 morning_push defaults mismatch';
  end if;
  if (select email_visibility from public.hermes_member_settings where member_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') <> 'owner'
     or (select own_page_access from public.hermes_member_settings where member_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3') <> 'by_role'
     or (select raw_email_retention from public.hermes_member_settings where member_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') <> 'purge_after_extract'
     or (select on_device_unsure from public.hermes_member_settings where member_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') <> 'cloud'
     or (select morning_push_local_time from public.hermes_member_settings where member_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') <> '06:30:00' then
    raise exception 'A23 member defaults mismatch';
  end if;
  update public.hermes_settings set autonomy = 'ask_first'
    where household_id = '11111111-1111-4111-8111-111111111111';
  if (select autonomy from public.hermes_settings where household_id = '11111111-1111-4111-8111-111111111111') <> 'ask_first' then
    raise exception 'A23 setting update did not stick';
  end if;
  update public.hermes_settings set autonomy = 'safe_auto'
    where household_id = '11111111-1111-4111-8111-111111111111';
end $$;

insert into public.hermes_actions (id, household_id, owner_member_id, visibility, action_type, decision) values
  ('c1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'owner', 'addTask', 'auto'),
  ('c1111111-1111-4111-8111-111111111112', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'parents', 'addBill', 'proposal'),
  ('c1111111-1111-4111-8111-111111111113', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'household', 'addShopping', 'proposal'),
  ('c2222222-2222-4222-8222-222222222221', '22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'owner', 'addTask', 'auto');

-- TEST Parent A sees their owner row, the parents row, and the household row. Zero from household B.
select set_config('request.jwt.claim.sub', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', false);
set role authenticated;
do $$
declare
  n_b int;
  n_own int;
  n_parents int;
begin
  select count(*) into n_b from public.hermes_actions where household_id = '22222222-2222-4222-8222-222222222222';
  select count(*) into n_own from public.hermes_actions where visibility = 'owner';
  select count(*) into n_parents from public.hermes_actions where visibility = 'parents';
  if n_b <> 0 then raise exception 'A1 household A saw household B rows: %', n_b; end if;
  if n_own <> 1 or n_parents <> 1 then
    raise exception 'A1 parent A visibility counts own=% parents=%', n_own, n_parents;
  end if;
end $$;
reset role;

-- TEST Kid, page still by_role, sees nothing — including visibility parents.
select set_config('request.jwt.claim.sub', 'aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaa3', false);
set role authenticated;
do $$
declare
  n_all int;
  n_parents int;
begin
  select count(*) into n_all from public.hermes_actions;
  select count(*) into n_parents from public.hermes_actions where visibility = 'parents';
  if n_all <> 0 or n_parents <> 0 then
    raise exception 'A1 child saw rows all=% parents=%', n_all, n_parents;
  end if;
end $$;
reset role;

-- A parent turns the child's page on. The child still sees zero parents rows.
reset role;
update public.hermes_member_settings set own_page_access = 'on'
  where member_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
select set_config('request.jwt.claim.sub', 'aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaa3', false);
set role authenticated;
do $$
declare
  n_parents int;
begin
  select count(*) into n_parents from public.hermes_actions where visibility = 'parents';
  if n_parents <> 0 then raise exception 'A1 child with page on saw parents rows'; end if;
end $$;
reset role;

-- Authenticated has no write grant. The server role is the only writer.
select set_config('request.jwt.claim.sub', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', false);
set role authenticated;
do $$
begin
  begin
    insert into public.hermes_actions (household_id, owner_member_id, action_type)
    values (
      '11111111-1111-4111-8111-111111111111',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      'addTask'
    );
    raise exception 'authenticated insert should have failed';
  exception
    when insufficient_privilege then
      null;
  end;
end $$;
reset role;

-- TEST Parent B is superadmin and still cannot see Parent A's owner row.
select set_config('request.jwt.claim.sub', 'aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaa2', false);
set role authenticated;
do $$
declare
  n_owner int;
  n_parents int;
  n_b int;
begin
  select count(*) into n_owner from public.hermes_actions
    where visibility = 'owner' and owner_member_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  select count(*) into n_parents from public.hermes_actions where visibility = 'parents';
  select count(*) into n_b from public.hermes_actions where household_id = '22222222-2222-4222-8222-222222222222';
  if n_owner <> 0 then raise exception 'A1 superadmin saw another member owner row'; end if;
  if n_parents <> 1 then raise exception 'A1 superadmin missed parents row'; end if;
  if n_b <> 0 then raise exception 'A1 superadmin saw the other household'; end if;
end $$;
reset role;

-- First-write validation on a brand-new key: null, non-object, missing id, and blank id must fail.
reset role;
do $$
declare
  bad_item jsonb;
  bad_items jsonb[] := array[
    null::jsonb,
    '[]'::jsonb,
    '{"title":"missing id"}'::jsonb,
    '{"id":"   ","title":"blank id"}'::jsonb
  ];
  n_rows int;
begin
  foreach bad_item in array bad_items
  loop
    begin
      perform public.family_data_upsert_item(
        '11111111-1111-4111-8111-111111111111',
        'familyos_shopping',
        bad_item,
        null
      );
      raise exception 'expected validation failure for %', bad_item;
    exception
      when raise_exception then
        if sqlerrm not in ('family_data item must be an object', 'family_data item id is required') then
          raise;
        end if;
    end;
  end loop;
  select count(*) into n_rows from public.family_data
    where household_id = '11111111-1111-4111-8111-111111111111' and key = 'familyos_shopping';
  if n_rows <> 0 then
    raise exception 'invalid first-write upsert created % rows', n_rows;
  end if;
end $$;

-- Authenticated cannot call family_data_upsert_item directly.
select set_config('request.jwt.claim.sub', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', false);
set role authenticated;
do $$
begin
  begin
    perform public.family_data_upsert_item(
      '11111111-1111-4111-8111-111111111111',
      'familyos_shopping',
      '{"id":"s1","title":"TEST Milk"}'::jsonb,
      null
    );
    raise exception 'authenticated family_data_upsert_item should have failed';
  exception
    when insufficient_privilege then
      null;
  end;
end $$;
reset role;

-- Atomic per-item write, then purge raw observation text.
reset role;
select public.family_data_upsert_item(
  '11111111-1111-4111-8111-111111111111',
  'household_tasks',
  '{"id":"t1","title":"TEST Soccer practice"}'::jsonb,
  null
);
select public.family_data_upsert_item(
  '11111111-1111-4111-8111-111111111111',
  'household_tasks',
  '{"id":"t2","title":"TEST Dentist"}'::jsonb,
  null
);
select public.family_data_upsert_item(
  '11111111-1111-4111-8111-111111111111',
  'household_tasks',
  '{"id":"t1","title":"TEST Soccer practice moved"}'::jsonb,
  null
);
do $$
declare
  v jsonb;
begin
  select value into v from public.family_data
    where household_id = '11111111-1111-4111-8111-111111111111' and key = 'household_tasks';
  if jsonb_array_length(v) <> 2 then
    raise exception 'upsert did not keep both items: %', v;
  end if;
  if v->0->>'title' <> 'TEST Soccer practice moved' or v->1->>'title' <> 'TEST Dentist' then
    raise exception 'upsert merge mismatch: %', v;
  end if;
end $$;

insert into public.hermes_observations (
  id, household_id, source_key, owner_member_id, visibility, external_id, title, body, link
) values (
  'd1111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111111',
  'email',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'owner',
  'msg-1',
  'TEST subject',
  'TEST body',
  'https://example.test/msg-1'
);
select public.hermes_purge_raw('d1111111-1111-4111-8111-111111111111');
do $$
declare
  o public.hermes_observations%rowtype;
begin
  select * into o from public.hermes_observations where id = 'd1111111-1111-4111-8111-111111111111';
  if o.title is not null or o.body is not null or o.raw_purged_at is null or o.link is null or o.external_id <> 'msg-1' then
    raise exception 'purge raw mismatch';
  end if;
end $$;
