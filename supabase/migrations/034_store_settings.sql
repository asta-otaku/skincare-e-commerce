-- 034_store_settings.sql
-- Owner-editable store settings, one JSON value per key. First key: "delivery"
-- (Ibadan LGA/area list, Ibadan fees, sale dates and free-delivery thresholds, GIG
-- fallback prices). Shape and defaults: lib/delivery/settings.ts.
--
-- Safe to apply at any time: until a row exists, the app uses the code defaults.
-- Reads at checkout use the service role. Only full admins read or write from the browser.

create table if not exists public.store_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

alter table public.store_settings enable row level security;

drop policy if exists "store_settings admin read" on public.store_settings;
create policy "store_settings admin read"
  on public.store_settings for select
  to authenticated
  using (public.is_admin());

drop policy if exists "store_settings admin insert" on public.store_settings;
create policy "store_settings admin insert"
  on public.store_settings for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "store_settings admin update" on public.store_settings;
create policy "store_settings admin update"
  on public.store_settings for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());
