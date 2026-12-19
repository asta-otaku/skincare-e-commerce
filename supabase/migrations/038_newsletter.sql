-- 038_newsletter.sql
-- Newsletter: one-click unsubscribe, campaigns the owner writes in the admin, and a batch
-- sender that never emails the same address twice for one campaign.
--
-- Part 1 (unsubscribe): a private token per subscriber, `unsubscribed_at`, the "active"
--   view, and newsletter_unsubscribe(token).
-- Part 2 (campaigns): newsletter_campaigns.
-- Part 3 (bulk send): newsletter_sends and the claim / finish / progress functions.
--
-- Run staging first, then prod, BEFORE deploying the code that reads these columns.
-- Safe to re-run. The token backfill below is a data change (every existing subscriber
-- row gets a token); nothing is deleted.
--
-- Rollback:
--   drop function if exists public.newsletter_release_batch(uuid, text);
--   drop function if exists public.newsletter_finish_batch(uuid, jsonb);
--   drop function if exists public.newsletter_claim_batch(uuid, integer, integer);
--   drop function if exists public.newsletter_campaign_progress(uuid);
--   drop function if exists public.newsletter_unsubscribe(text);
--   drop table if exists public.newsletter_sends;
--   drop table if exists public.newsletter_campaigns;
--   drop view if exists public.newsletter_active_subscribers;
--   alter table public.newsletter_subscribers drop column if exists unsubscribed_at,
--     drop column if exists unsubscribe_token;
--   (and put the profiles.preferences default back to newsletter:true, see section 5)
--   create policy "newsletter: public insert" on public.newsletter_subscribers
--     for insert with check (true);   -- only if the code is rolled back too, see section 6

-- ── 1. Subscribers: token + unsubscribed_at ───────────────────────────────────
-- The token is 64 random hex characters, the same shape lib/newsletter/tokens.ts makes. It is
-- kept in clear (not hashed) because every campaign email must carry each person's link, so
-- the sender has to be able to read it back. It can only unsubscribe that one address.
alter table public.newsletter_subscribers
  add column if not exists unsubscribe_token text,
  add column if not exists unsubscribed_at timestamptz;

update public.newsletter_subscribers
set unsubscribe_token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
where unsubscribe_token is null;

alter table public.newsletter_subscribers
  alter column unsubscribe_token set default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  alter column unsubscribe_token set not null;

create unique index if not exists newsletter_subscribers_unsubscribe_token_idx
  on public.newsletter_subscribers (unsubscribe_token);

-- The one definition of "active". The sender and the inbox count read this view; nothing else
-- filters on unsubscribed_at. security_invoker: the table's RLS (full admins only) still applies.
create or replace view public.newsletter_active_subscribers
with (security_invoker = true) as
  select id, email, source, created_at, unsubscribe_token
  from public.newsletter_subscribers
  where unsubscribed_at is null;

revoke all on public.newsletter_active_subscribers from anon;
grant select on public.newsletter_active_subscribers to authenticated, service_role;

-- ── 2. Campaigns ──────────────────────────────────────────────────────────────
create table if not exists public.newsletter_campaigns (
  id           uuid primary key default gen_random_uuid(),
  subject      text not null,
  preheader    text not null default '',
  content      jsonb not null default '{}'::jsonb,
  status       text not null default 'draft' check (status in ('draft', 'sending', 'sent')),
  created_by   uuid references auth.users (id) on delete set null,
  sent_count   integer not null default 0,
  failed_count integer not null default 0,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);

create index if not exists newsletter_campaigns_created_at_idx
  on public.newsletter_campaigns (created_at desc);

alter table public.newsletter_campaigns enable row level security;

-- Owner read only. Every write goes through the service-role routes under /api/admin/newsletter.
drop policy if exists "newsletter_campaigns: owner read" on public.newsletter_campaigns;
create policy "newsletter_campaigns: owner read"
  on public.newsletter_campaigns for select
  to authenticated
  using (public.is_admin());

-- ── 3. Sends: one row per (campaign, address) ─────────────────────────────────
create table if not exists public.newsletter_sends (
  campaign_id uuid not null references public.newsletter_campaigns (id) on delete cascade,
  email       text not null,
  status      text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  -- One value per claim, shared by the whole batch; the Resend idempotency key is built from it.
  batch_key   text,
  resend_id   text,
  error       text,
  claimed_at  timestamptz not null default now(),
  sent_at     timestamptz,
  constraint newsletter_sends_campaign_email_unique unique (campaign_id, email)
);

create index if not exists newsletter_sends_campaign_status_idx
  on public.newsletter_sends (campaign_id, status);

alter table public.newsletter_sends enable row level security;

drop policy if exists "newsletter_sends: owner read" on public.newsletter_sends;
create policy "newsletter_sends: owner read"
  on public.newsletter_sends for select
  to authenticated
  using (public.is_admin());

-- ── 4. Functions (service role only) ──────────────────────────────────────────

-- One transaction: mark the address unsubscribed and, if the email has an account, switch the
-- account's newsletter preference off, so a later settings save cannot re-subscribe them.
-- Returns false for an unknown token. Calling it twice changes nothing.
create or replace function public.newsletter_unsubscribe(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
begin
  update public.newsletter_subscribers
  set unsubscribed_at = coalesce(unsubscribed_at, now())
  where unsubscribe_token = p_token
  returning email into v_email;

  if v_email is null then
    return false;
  end if;

  update public.profiles
  set preferences = jsonb_set(coalesce(preferences, '{}'::jsonb), '{newsletter}', 'false'::jsonb)
  where lower(email) = lower(v_email);

  return true;
end;
$$;

-- Where a campaign stands: status, counters, and how many addresses are not finished yet
-- (active addresses with no send row, plus rows still "sending").
create or replace function public.newsletter_campaign_progress(p_campaign uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'status', c.status,
    'sent', c.sent_count,
    'failed', c.failed_count,
    'remaining', case when c.status = 'sent' then 0 else
      (select count(*) from public.newsletter_active_subscribers a
        where not exists (
          select 1 from public.newsletter_sends s where s.campaign_id = c.id and s.email = a.email))
      + (select count(*) from public.newsletter_sends s where s.campaign_id = c.id and s.status = 'sending')
    end
  )
  from public.newsletter_campaigns c
  where c.id = p_campaign;
$$;

-- Claim the next batch of addresses for a campaign, in one transaction. Every row of one claim
-- gets the same batch_key, and the caller builds the Resend idempotency key from it.
--  1. If a batch has been "sending" for more than p_stale_minutes (a lost response, a crash or
--     a closed tab), exactly one whole stale batch (the oldest batch_key) is taken again, never
--     a mix, so a retry is the same set of addresses with the same key. Only one updater wins
--     each row.
--  2. Otherwise the next p_size active addresses with no row for this campaign are inserted
--     under a new batch_key. The unique (campaign_id, email) key plus "on conflict do nothing"
--     means two tabs pressing Resume at once never claim the same address.
-- The returned token comes from newsletter_active_subscribers, so an address that unsubscribed
-- after it was claimed comes back with a null token and the caller does not email it.
-- The size and the stale window come from the caller (lib/newsletter/campaign.ts).
drop function if exists public.newsletter_claim_batch(uuid, integer, integer);
create or replace function public.newsletter_claim_batch(
  p_campaign uuid,
  p_size integer,
  p_stale_minutes integer
)
returns table (email text, unsubscribe_token text, batch_key text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_claimed text[] := '{}';
  v_key text;
begin
  if p_size < 1 or not exists (
    select 1 from public.newsletter_campaigns c where c.id = p_campaign and c.status = 'sending'
  ) then
    return;
  end if;

  select s.batch_key into v_key
  from public.newsletter_sends s
  where s.campaign_id = p_campaign
    and s.status = 'sending'
    and s.claimed_at < now() - make_interval(mins => p_stale_minutes)
  order by s.claimed_at, s.batch_key
  limit 1;

  if v_key is not null then
    with reclaimed as (
      update public.newsletter_sends s
      set claimed_at = now()
      where s.campaign_id = p_campaign
        and s.status = 'sending'
        and s.batch_key = v_key
        and s.claimed_at < now() - make_interval(mins => p_stale_minutes)
      returning s.email
    )
    select coalesce(array_agg(r.email order by r.email), '{}') into v_claimed from reclaimed r;
  end if;

  if cardinality(v_claimed) = 0 then
    v_key := gen_random_uuid()::text;
    with inserted as (
      insert into public.newsletter_sends (campaign_id, email, status, batch_key, claimed_at)
      select p_campaign, a.email, 'sending', v_key, now()
      from public.newsletter_active_subscribers a
      where not exists (
        select 1 from public.newsletter_sends s
        where s.campaign_id = p_campaign and s.email = a.email
      )
      order by a.email
      limit p_size
      on conflict (campaign_id, email) do nothing
      returning email
    )
    select coalesce(array_agg(i.email order by i.email), '{}') into v_claimed from inserted i;
  end if;

  return query
    select s.email, sub.unsubscribe_token, s.batch_key
    from public.newsletter_sends s
    left join public.newsletter_active_subscribers sub on sub.email = s.email
    where s.campaign_id = p_campaign and s.email = any(v_claimed)
    order by s.email;
end;
$$;

-- Give a batch back when Resend answered with a definite error (nothing was sent): the rows
-- are deleted so the addresses are claimed again, under a new batch_key, by the next call.
-- Never used after a lost response, because then the batch may have gone out.
create or replace function public.newsletter_release_batch(p_campaign uuid, p_batch_key text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_released integer;
begin
  delete from public.newsletter_sends
  where campaign_id = p_campaign and batch_key = p_batch_key and status = 'sending';
  get diagnostics v_released = row_count;
  return v_released;
end;
$$;

-- Record one batch: p_results is [{email, ok, resend_id, error}]. Updates the send rows that are
-- still "sending", adds to the campaign counters with one `set x = x + n` update (atomic, so
-- parallel requests do not lose counts), and flips sending -> sent when nothing is left.
create or replace function public.newsletter_finish_batch(p_campaign uuid, p_results jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sent integer;
  v_failed integer;
  v_progress jsonb;
begin
  with r as (
    select * from jsonb_to_recordset(coalesce(p_results, '[]'::jsonb))
      as x(email text, ok boolean, resend_id text, error text)
  ),
  upd as (
    update public.newsletter_sends s
    set status = case when coalesce(r.ok, false) then 'sent' else 'failed' end,
        resend_id = r.resend_id,
        error = left(r.error, 300),
        sent_at = case when coalesce(r.ok, false) then now() end
    from r
    where s.campaign_id = p_campaign and s.email = r.email and s.status = 'sending'
    returning coalesce(r.ok, false) as ok
  )
  select count(*) filter (where ok), count(*) filter (where not ok)
  into v_sent, v_failed
  from upd;

  update public.newsletter_campaigns
  set sent_count = sent_count + v_sent,
      failed_count = failed_count + v_failed
  where id = p_campaign;

  v_progress := public.newsletter_campaign_progress(p_campaign);

  if v_progress->>'status' = 'sending' and (v_progress->>'remaining')::integer = 0 then
    update public.newsletter_campaigns
    set status = 'sent', sent_at = now()
    where id = p_campaign and status = 'sending';
    v_progress := public.newsletter_campaign_progress(p_campaign);
  end if;

  return v_progress;
end;
$$;

revoke execute on function public.newsletter_unsubscribe(text) from public, anon, authenticated;
revoke execute on function public.newsletter_campaign_progress(uuid) from public, anon, authenticated;
revoke execute on function public.newsletter_claim_batch(uuid, integer, integer) from public, anon, authenticated;
revoke execute on function public.newsletter_finish_batch(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.newsletter_release_batch(uuid, text) from public, anon, authenticated;
grant execute on function public.newsletter_unsubscribe(text) to service_role;
grant execute on function public.newsletter_campaign_progress(uuid) to service_role;
grant execute on function public.newsletter_claim_batch(uuid, integer, integer) to service_role;
grant execute on function public.newsletter_finish_batch(uuid, jsonb) to service_role;
grant execute on function public.newsletter_release_batch(uuid, text) to service_role;

-- ── 5. New accounts do not start out "subscribed" ─────────────────────────────
-- Only the column default changes (006 had newsletter:true). Existing profiles keep what they
-- have stored; nothing is rewritten.
alter table public.profiles
  alter column preferences
  set default '{"newsletter":false,"orderUpdates":true,"newProducts":false,"saleAlerts":true}'::jsonb;

-- ── 6. No public insert into the list ─────────────────────────────────────────
-- 014 let anyone insert (with check (true)). Every insert now goes through a route that uses the
-- service role (app/api/newsletter and app/api/newsletter/prefs; both refuse to run without it),
-- so the browser key can no longer add addresses or probe the table.
drop policy if exists "newsletter: public insert" on public.newsletter_subscribers;
