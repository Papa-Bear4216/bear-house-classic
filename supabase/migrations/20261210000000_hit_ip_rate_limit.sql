-- Count one hit atomically. A read followed by a separate write lets parallel
-- requests all see the same count and pass the limit.
create or replace function public.hit_ip_rate_limit(
  p_bucket text,
  p_ip_hash text,
  p_now bigint,
  p_window bigint
) returns public.ip_rate_limits
language sql
security definer
set search_path = public
as $$
  insert into public.ip_rate_limits as r (bucket, ip_hash, count, window_start)
  values (p_bucket, p_ip_hash, 1, p_now)
  on conflict (bucket, ip_hash) do update set
    count = case when p_now - r.window_start >= p_window then 1 else r.count + 1 end,
    window_start = case when p_now - r.window_start >= p_window then p_now else r.window_start end
  returning r.*;
$$;

revoke execute on function public.hit_ip_rate_limit(text, text, bigint, bigint)
  from public, anon, authenticated;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.hit_ip_rate_limit(text, text, bigint, bigint) to service_role';
  end if;
end
$grants$;
