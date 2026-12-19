-- 035_offline_orders.sql
-- Orders the store owner records for payments made outside the website (bank transfer, cash,
-- POS). Written only by /api/admin/orders/create with the service role; checkout orders leave
-- these columns empty.
--
--   source           null for checkout orders, 'admin' for orders the owner records
--                    (values: ORDER_SOURCES in lib/offline-order.ts; no check constraint)
--   created_by       the owner who recorded it
--   offline_payment  { method, amountNgn, reference, note, receivedAt }
--   idempotency_key  sent by the form, so a double click cannot save the same order twice
--
-- Safe to run more than once. No existing rows change: every new column is nullable with no
-- default. RLS is unchanged: inserts already go through the service role only (027).
--
-- ROLLBACK (manual, in the SQL editor):
--   drop index if exists public.orders_idempotency_key_unique;
--   alter table public.orders
--     drop column if exists idempotency_key,
--     drop column if exists offline_payment,
--     drop column if exists created_by,
--     drop column if exists source;

alter table public.orders
  add column if not exists source text,
  add column if not exists created_by uuid references public.profiles (id) on delete set null,
  add column if not exists offline_payment jsonb,
  add column if not exists idempotency_key text;

create unique index if not exists orders_idempotency_key_unique
  on public.orders (idempotency_key)
  where idempotency_key is not null;

-- Checks after running (expect 4 rows, then 1 row):
--   select column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'orders'
--     and column_name in ('source', 'created_by', 'offline_payment', 'idempotency_key');
--   select indexname from pg_indexes where indexname = 'orders_idempotency_key_unique';
