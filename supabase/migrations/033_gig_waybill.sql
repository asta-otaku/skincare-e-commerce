-- 033_gig_waybill.sql
-- GIG Logistics: store the booked shipment waybill on the order.
--
-- The waybill is ALSO mirrored into shipping_address.delivery.waybill (JSON) by the
-- booking route, so the app works correctly before this migration is applied. This
-- dedicated column exists for querying/indexing (e.g. admin lookup by waybill).

alter table public.orders
  add column if not exists gig_waybill text;

create index if not exists orders_gig_waybill_idx on public.orders (gig_waybill);
