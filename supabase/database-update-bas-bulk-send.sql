-- Bulk send of the BAS documents request (master admins only). Add-only: a new table.
create table if not exists public.bas_bulk_queue (
  job_id uuid primary key references public.jobs (id) on delete cascade,
  campaign text not null,
  added_at timestamptz not null default now(),
  sent_at timestamptz,
  sent_to text,
  error text
);
alter table public.bas_bulk_queue enable row level security;
drop policy if exists "master admins read bulk queue" on public.bas_bulk_queue;
create policy "master admins read bulk queue" on public.bas_bulk_queue
  for select to authenticated using (public.is_master());
drop policy if exists "master admins change bulk queue" on public.bas_bulk_queue;
create policy "master admins change bulk queue" on public.bas_bulk_queue
  for update to authenticated using (public.is_master()) with check (public.is_master());
revoke all on public.bas_bulk_queue from anon;
grant select, update on public.bas_bulk_queue to authenticated;
