-- Phase 2: real quotes from logistics partners.
-- A customer turns a saved shipment into a quote request; each active partner gets it in their portal,
-- sends a priced quote, and the customer accepts one. Every state change goes through a function below,
-- so nobody can write a quote, a status or an event directly from the browser.

-- ---------- shipments: reference, stage and the contact the customer gave when asking for quotes ----------
create sequence if not exists public.shipment_ref_seq start 2001;

alter table public.shipments
  add column if not exists ref text unique,
  add column if not exists stage text not null default 'draft'
    check (stage in ('draft', 'quoting', 'quoted', 'booked', 'in_transit', 'delivered', 'cancelled')),
  add column if not exists contact_name text,
  add column if not exists contact_company text,
  add column if not exists contact_phone text,
  add column if not exists contact_email text,
  add column if not exists requested_at timestamptz,
  -- What partners are shown: route, mode, goods, weight and goods value. Never unit costs, selling price or margin.
  add column if not exists brief_json jsonb,
  add column if not exists accepted_quote_id uuid;

alter table public.profiles
  add column if not exists full_name text,
  add column if not exists phone text;

-- ---------- partners and people ----------
create table if not exists public.partners (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  services text[] not null default '{}',
  is_test boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.partner_members (
  partner_id uuid not null references public.partners(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'staff' check (role in ('admin', 'staff')),
  created_at timestamptz not null default now(),
  primary key (partner_id, user_id)
);

create table if not exists public.hq_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- People invited by email before they have an account. Claimed on first sign-in (claim_invites).
create table if not exists public.member_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  partner_id uuid references public.partners(id) on delete cascade,
  is_hq boolean not null default false,
  role text not null default 'staff' check (role in ('admin', 'staff')),
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists member_invites_email_idx on public.member_invites (lower(email));

-- ---------- requests, quotes, events ----------
create table if not exists public.quote_requests (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  partner_id uuid not null references public.partners(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'quoted', 'declined', 'accepted', 'lost')),
  decline_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shipment_id, partner_id)
);
create index if not exists quote_requests_partner_idx on public.quote_requests (partner_id, status);

create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.quote_requests(id) on delete cascade,
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  partner_id uuid not null references public.partners(id) on delete cascade,
  currency text not null,
  lines_json jsonb not null,           -- [{label, amount}]
  total numeric not null check (total > 0),
  transit_days integer check (transit_days between 1 and 365),
  valid_until date not null,
  notes text,
  status text not null default 'sent' check (status in ('sent', 'accepted', 'rejected', 'withdrawn', 'expired')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists quotes_shipment_idx on public.quotes (shipment_id);
create index if not exists quotes_request_idx on public.quotes (request_id);

alter table public.shipments
  drop constraint if exists shipments_accepted_quote_fk,
  add constraint shipments_accepted_quote_fk foreign key (accepted_quote_id) references public.quotes(id) on delete set null;

create table if not exists public.shipment_events (
  id bigint generated always as identity primary key,
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  kind text not null,
  body text not null,
  actor_id uuid references auth.users(id),
  actor_role text not null check (actor_role in ('customer', 'partner', 'hq', 'system')),
  partner_id uuid references public.partners(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists shipment_events_shipment_idx on public.shipment_events (shipment_id, created_at);

-- ---------- helpers used by the policies (security definer so policies never recurse) ----------
create or replace function public.is_hq() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.hq_members h where h.user_id = (select auth.uid()));
$$;

create or replace function public.is_partner_member(p_partner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.partner_members m where m.partner_id = p_partner and m.user_id = (select auth.uid()));
$$;

create or replace function public.owns_shipment(p_shipment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.shipments s where s.id = p_shipment and s.user_id = (select auth.uid()));
$$;

create or replace function public.partner_sees_shipment(p_shipment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.quote_requests r
    join public.partner_members m on m.partner_id = r.partner_id
    where r.shipment_id = p_shipment and m.user_id = (select auth.uid())
  );
$$;

-- ---------- row-level security ----------
alter table public.partners enable row level security;
alter table public.partner_members enable row level security;
alter table public.hq_members enable row level security;
alter table public.member_invites enable row level security;   -- no policies: only the functions below touch it
alter table public.quote_requests enable row level security;
alter table public.quotes enable row level security;
alter table public.shipment_events enable row level security;

drop policy if exists "partners readable when signed in" on public.partners;
create policy "partners readable when signed in" on public.partners for select to authenticated
  using (active or public.is_partner_member(id) or public.is_hq());

drop policy if exists "own memberships" on public.partner_members;
create policy "own memberships" on public.partner_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_hq());

drop policy if exists "own hq row" on public.hq_members;
create policy "own hq row" on public.hq_members for select to authenticated
  using (user_id = (select auth.uid()));

-- Partners never read the shipments table (it holds the customer's costs and margin); they get the brief
-- through partner_inbox() below. HQ reads everything.
drop policy if exists "hq read shipments" on public.shipments;
create policy "hq read shipments" on public.shipments for select to authenticated
  using (public.is_hq());

-- The old public-share policy let anyone read any shipment carrying a share slug. The app shares by link
-- data, not by slug, and shipments now hold contact details, so the policy goes.
drop policy if exists "shared shipment read" on public.shipments;

drop policy if exists "read quote requests" on public.quote_requests;
create policy "read quote requests" on public.quote_requests for select to authenticated
  using (public.owns_shipment(shipment_id) or public.is_partner_member(partner_id) or public.is_hq());

-- A partner sees only its own quotes; the customer sees every quote on their shipment.
drop policy if exists "read quotes" on public.quotes;
create policy "read quotes" on public.quotes for select to authenticated
  using (public.owns_shipment(shipment_id) or public.is_partner_member(partner_id) or public.is_hq());

-- Events tied to one partner (their quote, their decline) stay hidden from the other partners.
drop policy if exists "read events" on public.shipment_events;
create policy "read events" on public.shipment_events for select to authenticated
  using (
    public.owns_shipment(shipment_id) or public.is_hq()
    or (public.partner_sees_shipment(shipment_id) and (partner_id is null or public.is_partner_member(partner_id)))
  );

grant select on public.partners, public.partner_members, public.hq_members, public.quote_requests, public.quotes, public.shipment_events to authenticated;
grant all on public.partners, public.partner_members, public.hq_members, public.member_invites, public.quote_requests, public.quotes, public.shipment_events to service_role;
revoke all on public.partners, public.partner_members, public.hq_members, public.member_invites, public.quote_requests, public.quotes, public.shipment_events from anon;
revoke insert, update, delete on public.partners, public.partner_members, public.hq_members, public.quote_requests, public.quotes, public.shipment_events from authenticated;
revoke all on public.member_invites from authenticated;

-- A customer may edit their own shipment, but not the fields the workflow owns.
create or replace function public.guard_shipment_workflow() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('costavora.workflow', true), '') = 'on' then
    return new;
  end if;
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.ref := null; new.stage := 'draft'; new.accepted_quote_id := null; new.requested_at := null;
    else
      new.ref := old.ref; new.stage := old.stage; new.accepted_quote_id := old.accepted_quote_id; new.requested_at := old.requested_at;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists shipments_guard_workflow on public.shipments;
create trigger shipments_guard_workflow before insert or update on public.shipments
  for each row execute function public.guard_shipment_workflow();

-- Once quotes have been asked for, the record is shared with partners and HQ: the customer can no longer delete it.
create or replace function public.guard_shipment_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and old.stage <> 'draft' then
    raise exception 'This shipment has quote requests and cannot be deleted. Ask Costavora to cancel it.';
  end if;
  return old;
end $$;

drop trigger if exists shipments_guard_delete on public.shipments;
create trigger shipments_guard_delete before delete on public.shipments
  for each row execute function public.guard_shipment_delete();

-- ---------- workflow functions ----------
-- Links the signed-in person to any partner / HQ invitation sent to their email.
create or replace function public.claim_invites() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  r record;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select lower(u.email) into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is not null then
    for r in select * from public.member_invites i where lower(i.email) = v_email and i.claimed_at is null loop
      if r.partner_id is not null then
        insert into public.partner_members (partner_id, user_id, role) values (r.partner_id, v_uid, r.role) on conflict do nothing;
      end if;
      if r.is_hq then
        insert into public.hq_members (user_id) values (v_uid) on conflict do nothing;
      end if;
      update public.member_invites set claimed_at = now() where id = r.id;
    end loop;
  end if;
  return jsonb_build_object(
    'is_hq', exists (select 1 from public.hq_members h where h.user_id = v_uid),
    'partners', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'is_test', p.is_test))
                          from public.partner_members m join public.partners p on p.id = m.partner_id where m.user_id = v_uid), '[]'::jsonb)
  );
end $$;

-- Customer: ask every active partner for a quote on a saved shipment.
create or replace function public.request_quotes(p_shipment uuid, p_name text, p_company text, p_phone text, p_brief jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  s public.shipments;
  v_email text;
  v_count int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into s from public.shipments where id = p_shipment and user_id = v_uid for update;
  if not found then raise exception 'Shipment not found'; end if;
  if s.stage not in ('draft', 'quoting', 'quoted') then raise exception 'This shipment is already booked'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Please give your name'; end if;
  if length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) < 7 then raise exception 'Please give a phone number'; end if;
  if jsonb_typeof(p_brief) is distinct from 'object' or length(p_brief::text) > 20000 then raise exception 'Shipment summary is missing'; end if;
  select u.email into v_email from auth.users u where u.id = v_uid;

  perform set_config('costavora.workflow', 'on', true);
  update public.shipments set
    ref = coalesce(ref, 'CV-' || nextval('public.shipment_ref_seq')),
    stage = case when stage = 'draft' then 'quoting' else stage end,
    contact_name = left(trim(p_name), 120),
    contact_company = nullif(left(trim(coalesce(p_company, '')), 160), ''),
    contact_phone = left(trim(p_phone), 40),
    contact_email = v_email,
    brief_json = p_brief - 'sell_price' - 'unit_cost' - 'margin',
    requested_at = coalesce(requested_at, now()),
    updated_at = now()
  where id = p_shipment
  returning * into s;
  perform set_config('costavora.workflow', '', true);

  insert into public.profiles (id, email, full_name, company_name, phone)
  values (v_uid, v_email, s.contact_name, s.contact_company, s.contact_phone)
  on conflict (id) do update set
    full_name = excluded.full_name,
    phone = excluded.phone,
    company_name = coalesce(excluded.company_name, public.profiles.company_name);

  -- Test partners only ever receive requests from HQ accounts, so real customers never land in a sandbox.
  insert into public.quote_requests (shipment_id, partner_id)
  select p_shipment, p.id from public.partners p
  where p.active and (not p.is_test or exists (select 1 from public.hq_members h where h.user_id = v_uid))
  on conflict do nothing;
  select count(*) into v_count from public.quote_requests where shipment_id = p_shipment;

  if not exists (select 1 from public.shipment_events e where e.shipment_id = p_shipment and e.kind = 'quotes_requested') then
    insert into public.shipment_events (shipment_id, kind, body, actor_id, actor_role)
    values (p_shipment, 'quotes_requested', 'Quotes requested from ' || v_count || case when v_count = 1 then ' partner' else ' partners' end, v_uid, 'customer');
  end if;
  return jsonb_build_object('ref', s.ref, 'partners', v_count);
end $$;

-- Partner: the to-do list. One row per request sent to a partner the caller belongs to, with the shipment
-- brief. The customer's name and contact details appear only once that partner's quote has been accepted,
-- so the job stays inside Costavora until it is won.
create or replace function public.partner_inbox() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(item order by sort_at desc), '[]'::jsonb) from (
    select r.created_at as sort_at, jsonb_build_object(
      'request_id', r.id,
      'partner_id', r.partner_id,
      'partner_name', p.name,
      'status', r.status,
      'decline_reason', r.decline_reason,
      'requested_at', r.created_at,
      'ref', s.ref,
      'stage', s.stage,
      'company', s.contact_company,
      'contact', case when r.status = 'accepted' then jsonb_build_object('name', s.contact_name, 'phone', s.contact_phone, 'email', s.contact_email) end,
      'brief', s.brief_json,
      'quote', (select jsonb_build_object('id', q.id, 'currency', q.currency, 'lines', q.lines_json, 'total', q.total, 'transit_days', q.transit_days,
                                         'valid_until', q.valid_until, 'notes', q.notes, 'status', q.status, 'created_at', q.created_at)
                from public.quotes q where q.request_id = r.id and q.status in ('sent', 'accepted', 'rejected') order by q.created_at desc limit 1)
    ) as item
    from public.quote_requests r
    join public.partner_members m on m.partner_id = r.partner_id and m.user_id = (select auth.uid())
    join public.partners p on p.id = r.partner_id
    join public.shipments s on s.id = r.shipment_id
  ) t;
$$;

-- Partner: send (or replace) a priced quote. The total is added up here, not trusted from the browser.
create or replace function public.send_quote(p_request uuid, p_currency text, p_lines jsonb, p_transit_days int, p_valid_until date, p_notes text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  r public.quote_requests;
  s public.shipments;
  v_lines jsonb;
  v_total numeric;
  v_id uuid;
  v_partner text;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.quote_requests where id = p_request for update;
  if not found or not exists (select 1 from public.partner_members m where m.partner_id = r.partner_id and m.user_id = v_uid) then
    raise exception 'Request not found';
  end if;
  if r.status in ('accepted', 'lost') then raise exception 'This request is closed'; end if;
  select * into s from public.shipments where id = r.shipment_id for update;
  if s.stage not in ('quoting', 'quoted') then raise exception 'This shipment is no longer open for quotes'; end if;
  if p_currency !~ '^[A-Z]{3}$' then raise exception 'Currency must be a 3-letter code'; end if;
  if p_valid_until is null or p_valid_until < current_date then raise exception 'The quote must be valid until today or later'; end if;
  if p_valid_until > current_date + 120 then raise exception 'Validity cannot be more than 120 days'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'Add at least one price line'; end if;

  select jsonb_agg(jsonb_build_object('label', left(trim(l->>'label'), 80), 'amount', round((l->>'amount')::numeric, 2))), sum(round((l->>'amount')::numeric, 2))
    into v_lines, v_total
  from jsonb_array_elements(p_lines) l
  where trim(coalesce(l->>'label', '')) <> '' and (l->>'amount') ~ '^\d+(\.\d+)?$' and (l->>'amount')::numeric > 0;
  if v_lines is null or v_total <= 0 then raise exception 'Add at least one price line'; end if;
  if jsonb_array_length(v_lines) > 20 then raise exception 'Too many price lines'; end if;

  update public.quotes set status = 'withdrawn' where request_id = p_request and status = 'sent';
  insert into public.quotes (request_id, shipment_id, partner_id, currency, lines_json, total, transit_days, valid_until, notes, created_by)
  values (p_request, r.shipment_id, r.partner_id, p_currency, v_lines, v_total, p_transit_days, p_valid_until, nullif(left(trim(coalesce(p_notes, '')), 1000), ''), v_uid)
  returning id into v_id;
  update public.quote_requests set status = 'quoted', decline_reason = null, updated_at = now() where id = p_request;

  perform set_config('costavora.workflow', 'on', true);
  update public.shipments set stage = 'quoted', updated_at = now() where id = r.shipment_id and stage = 'quoting';
  perform set_config('costavora.workflow', '', true);

  select name into v_partner from public.partners where id = r.partner_id;
  insert into public.shipment_events (shipment_id, kind, body, actor_id, actor_role, partner_id)
  values (r.shipment_id, 'quote_sent', v_partner || ' sent a quote: ' || p_currency || ' ' || to_char(v_total, 'FM999G999G999G990D00'), v_uid, 'partner', r.partner_id);
  insert into public.notifications (user_id, shipment_id, kind, title, body)
  values (s.user_id, s.id, 'quote', 'New quote for ' || coalesce(s.ref, 'your shipment'),
          v_partner || ' quoted ' || p_currency || ' ' || to_char(v_total, 'FM999G999G999G990D00') || ', valid until ' || to_char(p_valid_until, 'DD Mon YYYY') || '.');
  return v_id;
end $$;

-- Partner: say no to a request, with a reason the customer and HQ can see.
create or replace function public.decline_request(p_request uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  r public.quote_requests;
  v_partner text;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.quote_requests where id = p_request for update;
  if not found or not exists (select 1 from public.partner_members m where m.partner_id = r.partner_id and m.user_id = v_uid) then
    raise exception 'Request not found';
  end if;
  if r.status in ('accepted', 'lost') then raise exception 'This request is closed'; end if;
  update public.quotes set status = 'withdrawn' where request_id = p_request and status = 'sent';
  update public.quote_requests set status = 'declined', decline_reason = nullif(left(trim(coalesce(p_reason, '')), 300), ''), updated_at = now() where id = p_request;
  select name into v_partner from public.partners where id = r.partner_id;
  insert into public.shipment_events (shipment_id, kind, body, actor_id, actor_role, partner_id)
  values (r.shipment_id, 'request_declined', v_partner || ' cannot quote this shipment' || coalesce(': ' || nullif(left(trim(coalesce(p_reason, '')), 300), ''), ''), v_uid, 'partner', r.partner_id);
end $$;

-- Customer: choose one quote. The others are closed and the shipment becomes a booking.
create or replace function public.accept_quote(p_quote uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  q public.quotes;
  s public.shipments;
  v_partner text;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into q from public.quotes where id = p_quote for update;
  if not found then raise exception 'Quote not found'; end if;
  select * into s from public.shipments where id = q.shipment_id and user_id = v_uid for update;
  if not found then raise exception 'Quote not found'; end if;
  if s.stage not in ('quoting', 'quoted') then raise exception 'This shipment is already booked'; end if;
  if q.status <> 'sent' then raise exception 'This quote is no longer available'; end if;
  if q.valid_until < current_date then raise exception 'This quote has expired. Ask the partner to renew it.'; end if;

  update public.quotes set status = 'accepted' where id = p_quote;
  update public.quotes set status = 'rejected' where shipment_id = q.shipment_id and id <> p_quote and status = 'sent';
  update public.quote_requests set status = case when id = q.request_id then 'accepted' else 'lost' end, updated_at = now() where shipment_id = q.shipment_id;

  perform set_config('costavora.workflow', 'on', true);
  update public.shipments set stage = 'booked', accepted_quote_id = p_quote, updated_at = now() where id = q.shipment_id;
  perform set_config('costavora.workflow', '', true);

  select name into v_partner from public.partners where id = q.partner_id;
  -- Tied to the winning partner so the others never see the winning price.
  insert into public.shipment_events (shipment_id, kind, body, actor_id, actor_role, partner_id)
  values (q.shipment_id, 'quote_accepted', 'Quote from ' || v_partner || ' accepted: ' || q.currency || ' ' || to_char(q.total, 'FM999G999G999G990D00'), v_uid, 'customer', q.partner_id);
  return jsonb_build_object('ref', s.ref, 'partner', v_partner);
end $$;

-- Only signed-in people may call these; the helper for the trigger is not callable at all.
revoke execute on function public.is_hq(), public.is_partner_member(uuid), public.owns_shipment(uuid), public.partner_sees_shipment(uuid),
  public.claim_invites(), public.request_quotes(uuid, text, text, text, jsonb), public.partner_inbox(), public.send_quote(uuid, text, jsonb, int, date, text),
  public.decline_request(uuid, text), public.accept_quote(uuid), public.guard_shipment_workflow(), public.guard_shipment_delete() from public, anon;
grant execute on function public.is_hq(), public.is_partner_member(uuid), public.owns_shipment(uuid), public.partner_sees_shipment(uuid),
  public.claim_invites(), public.request_quotes(uuid, text, text, text, jsonb), public.partner_inbox(), public.send_quote(uuid, text, jsonb, int, date, text),
  public.decline_request(uuid, text), public.accept_quote(uuid) to authenticated, service_role;
revoke execute on function public.guard_shipment_workflow(), public.guard_shipment_delete() from authenticated;
