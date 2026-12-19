-- 037_private_codes.sql
-- Private codes: the store owner gives one person (by email) a one-time code with their own
-- discount, which can also unlock "Collect from HAYDA SKINCo." and paying her directly.
-- Written only by /api/admin/codes and the order route, with the service role.
--
--   assigned_email           set = private code; lower case (lib/private-codes.ts normalizeEmail)
--   label                    the owner's own note for who it is for; only she sees it
--   allow_collect            unlocks the collection option at checkout
--   claimed_order_reference  the one order that carries the code, set when the order is placed
--   claimed_at               when it was claimed; a claim with no order after 10 minutes is free
--   created_by               the owner who made it
--
-- The code is used up (used_count 1, turned off) by complete_order_payment when that order is
-- paid (029), as for every promo code. Customers cannot read promo codes (031).
--
-- Safe to run more than once. No existing rows change: public codes keep assigned_email null.
-- Rollback:
--   drop function if exists public.list_private_codes();
--   drop function if exists public.claim_private_code(text, text, text);
--   drop function if exists public.private_code_status(text, text);
--   drop function if exists public.private_code_row_status(public.promo_codes, text);
--   drop index if exists public.promo_codes_claimed_order_unique;
--   alter table public.promo_codes drop constraint if exists promo_codes_private_once;
--   alter table public.promo_codes drop column if exists assigned_email, drop column if exists label,
--     drop column if exists allow_collect, drop column if exists claimed_order_reference,
--     drop column if exists claimed_at, drop column if exists created_by;

alter table public.promo_codes
  add column if not exists assigned_email text,
  add column if not exists label text,
  add column if not exists allow_collect boolean not null default false,
  add column if not exists claimed_order_reference text,
  add column if not exists claimed_at timestamptz,
  add column if not exists created_by uuid references public.profiles (id) on delete set null;

alter table public.promo_codes drop constraint if exists promo_codes_private_once;
alter table public.promo_codes add constraint promo_codes_private_once
  check (assigned_email is null or max_uses = 1);

create unique index if not exists promo_codes_claimed_order_unique
  on public.promo_codes (claimed_order_reference) where claimed_order_reference is not null;

-- The one rule for a private code's state. Reads only the row it is given (and orders, for
-- stale claims), so the check, the claim and the owner's list can never disagree.
create or replace function public.private_code_row_status(pc public.promo_codes, p_email text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when pc.assigned_email is distinct from p_email then 'invalid'
    when pc.used_count > 0 then 'used'
    when not pc.is_active then 'off'
    when pc.expires_at is not null and pc.expires_at < now() then 'expired'
    when pc.claimed_order_reference is not null
      and (exists (select 1 from public.orders o where o.reference = pc.claimed_order_reference)
           or pc.claimed_at > now() - interval '10 minutes') then 'claimed'
    else 'ok'
  end;
$$;

-- Check only (the code box at checkout): no lock.
create or replace function public.private_code_status(p_code text, p_email text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select public.private_code_row_status(pc, p_email)
     from public.promo_codes pc where pc.code = p_code),
    'invalid'
  );
$$;

-- Claim (order route): lock the row first, then decide from the locked, current row, so two
-- checkouts at the same moment cannot both get the code.
create or replace function public.claim_private_code(p_code text, p_email text, p_reference text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  pc public.promo_codes%rowtype;
  st text;
begin
  select * into pc from public.promo_codes where code = p_code for update;
  if not found then
    return 'invalid';
  end if;
  st := public.private_code_row_status(pc, p_email);
  if st <> 'ok' then
    return st;
  end if;
  update public.promo_codes
  set claimed_order_reference = p_reference, claimed_at = now()
  where code = p_code;
  return 'ok';
end;
$$;

-- The owner's list: every private code with its state.
create or replace function public.list_private_codes()
returns table (
  code text,
  assigned_email text,
  label text,
  discount_pct integer,
  discount_ngn integer,
  allow_collect boolean,
  claimed_order_reference text,
  expires_at timestamptz,
  created_at timestamptz,
  status text
)
language sql
stable
security definer
set search_path = public
as $$
  select pc.code, pc.assigned_email, pc.label, pc.discount_pct, pc.discount_ngn, pc.allow_collect,
         pc.claimed_order_reference, pc.expires_at, pc.created_at,
         public.private_code_row_status(pc, pc.assigned_email)
  from public.promo_codes pc
  where pc.assigned_email is not null
  order by pc.created_at desc;
$$;

revoke execute on function public.private_code_row_status(public.promo_codes, text) from public, anon, authenticated;
revoke execute on function public.private_code_status(text, text) from public, anon, authenticated;
revoke execute on function public.claim_private_code(text, text, text) from public, anon, authenticated;
revoke execute on function public.list_private_codes() from public, anon, authenticated;
grant execute on function public.private_code_row_status(public.promo_codes, text) to service_role;
grant execute on function public.private_code_status(text, text) to service_role;
grant execute on function public.claim_private_code(text, text, text) to service_role;
grant execute on function public.list_private_codes() to service_role;
