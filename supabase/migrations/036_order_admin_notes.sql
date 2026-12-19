-- 036_order_admin_notes.sql
-- The store owner's private note on an order. Kept out of public.orders because customers can
-- read their own order rows (policy "orders: owner read"), so anything stored there is visible
-- to them. Only full admins can read this table; writes go through the service role
-- (/api/admin/orders/create), so there are no insert or update policies.
--
-- Safe to run more than once. Moves any note already saved inside orders.offline_payment into
-- this table and removes it from the order row (none are expected before this release).
--
-- ROLLBACK (manual, in the SQL editor). Dropping the table deletes every note in it, so copy
-- them back onto the orders first:
--   update public.orders o
--   set offline_payment = coalesce(o.offline_payment, '{}'::jsonb) || jsonb_build_object('note', n.note)
--   from public.order_admin_notes n
--   where n.order_id = o.id;
--   drop table if exists public.order_admin_notes;

create table if not exists public.order_admin_notes (
  order_id   uuid primary key references public.orders (id) on delete cascade,
  note       text not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.order_admin_notes enable row level security;

drop policy if exists "order_admin_notes: admin read" on public.order_admin_notes;
create policy "order_admin_notes: admin read"
  on public.order_admin_notes for select
  to authenticated
  using (public.is_admin());

insert into public.order_admin_notes (order_id, note, created_by)
select id, offline_payment->>'note', created_by
from public.orders
where offline_payment ? 'note'
  and coalesce(trim(offline_payment->>'note'), '') <> ''
on conflict (order_id) do nothing;

update public.orders
set offline_payment = offline_payment - 'note'
where offline_payment ? 'note';

-- Check after running (expect 1 row with rowsecurity = true):
--   select tablename, rowsecurity from pg_tables where tablename = 'order_admin_notes';
