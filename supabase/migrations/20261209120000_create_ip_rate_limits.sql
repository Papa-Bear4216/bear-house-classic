-- Shared counters for unauthenticated public endpoints. IP addresses are
-- hashed by the API before they are stored; client roles cannot access rows.
create table public.ip_rate_limits (
  bucket text not null check (bucket <> ''),
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  count integer not null check (count > 0),
  window_start bigint not null,
  primary key (bucket, ip_hash)
);

alter table public.ip_rate_limits enable row level security;
revoke all on table public.ip_rate_limits from public, anon, authenticated;
grant all on table public.ip_rate_limits to service_role;
