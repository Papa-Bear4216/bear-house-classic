-- Let a household run Hermes on Gemini as well as Claude.
-- The original check only allowed haiku|sonnet, so a Gemini selection could not be saved.
do $$
declare
  r record;
begin
  for r in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'households'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%hermes_model_tier%'
  loop
    execute format('alter table public.households drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.households
  add constraint households_hermes_model_tier_check
  check (hermes_model_tier in ('haiku', 'sonnet', 'gemini-flash', 'gemini-pro'));
