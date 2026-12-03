-- Step 3 and 4 of the build plan: booking to delivery inside Costavora, and the HQ console.
-- After a customer accepts a quote the shipment becomes a job: booking details, a document checklist,
-- tracking milestones and the partner's final invoice. HQ sees everything and manages partners.

create table public.bookings (
  shipment_id uuid primary key references public.shipments(id) on delete cascade,
  request_id uuid not null references public.quote_requests(id) on delete cascade,
  partner_id uuid not null references public.partners(id) on delete cascade,
  job_ref text,            -- the partner's own job number
  carrier text,
  vessel text,             -- vessel and voyage, or flight
  container_no text,
  transport_doc_no text,   -- bill of lading or air waybill number
  etd date,
  eta date,
  notes text,
  confirmed_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.shipment_milestones (
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  partner_id uuid not null references public.partners(id) on delete cascade,
  key text not null check (key in ('collected', 'export_cleared', 'departed', 'arrived', 'customs_cleared', 'delivered')),
  position smallint not null,
  done_on date,
  expected_on date,
  note text,
  updated_at timestamptz not null default now(),
  primary key (shipment_id, key)
);

create table public.shipment_documents (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  request_id uuid not null references public.quote_requests(id) on delete cascade,
  partner_id uuid not null references public.partners(id) on delete cascade,
  title text not null,
  hint text,
  needed_from text not null check (needed_from in ('customer', 'partner')),
  status text not null default 'needed' check (status in ('needed', 'uploaded', 'accepted', 'rejected')),
  file_path text,
  file_name text,
  file_size integer,
  review_note text,
  position smallint not null default 100,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index shipment_documents_shipment_idx on public.shipment_documents (shipment_id, position);

create table public.partner_invoices (
  shipment_id uuid primary key references public.shipments(id) on delete cascade,
  request_id uuid not null references public.quote_requests(id) on delete cascade,
  partner_id uuid not null references public.partners(id) on delete cascade,
  number text not null,
  currency text not null,
  lines_json jsonb not null,
  total numeric not null check (total > 0),
  due_on date,
  file_path text,
  file_name text,
  status text not null default 'issued' check (status in ('issued', 'paid')),
  paid_on date,
  issued_at timestamptz not null default now()
);

alter table public.bookings enable row level security;
alter table public.shipment_milestones enable row level security;
alter table public.shipment_documents enable row level security;
alter table public.partner_invoices enable row level security;

create policy "read booking" on public.bookings for select to authenticated
  using (public.owns_shipment(shipment_id) or public.is_partner_member(partner_id) or public.is_hq());
create policy "read milestones" on public.shipment_milestones for select to authenticated
  using (public.owns_shipment(shipment_id) or public.is_partner_member(partner_id) or public.is_hq());
create policy "read documents" on public.shipment_documents for select to authenticated
  using (public.owns_shipment(shipment_id) or public.is_partner_member(partner_id) or public.is_hq());
create policy "read invoice" on public.partner_invoices for select to authenticated
  using (public.owns_shipment(shipment_id) or public.is_partner_member(partner_id) or public.is_hq());

grant select on public.bookings, public.shipment_milestones, public.shipment_documents, public.partner_invoices to authenticated;
grant all on public.bookings, public.shipment_milestones, public.shipment_documents, public.partner_invoices to service_role;
revoke all on public.bookings, public.shipment_milestones, public.shipment_documents, public.partner_invoices from anon;
revoke insert, update, delete, truncate, trigger, references on public.bookings, public.shipment_milestones, public.shipment_documents, public.partner_invoices from authenticated;

-- Opens the job the moment a quote is accepted: empty booking, the standard checklist and the milestones.
create function public.open_job(p_shipment uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.quote_requests;
begin
  select * into r from public.quote_requests where shipment_id = p_shipment and status = 'accepted' limit 1;
  if not found then return; end if;
  insert into public.bookings (shipment_id, request_id, partner_id) values (p_shipment, r.id, r.partner_id) on conflict do nothing;
  insert into public.shipment_milestones (shipment_id, partner_id, key, position)
  select p_shipment, r.partner_id, k, i from unnest(array['collected', 'export_cleared', 'departed', 'arrived', 'customs_cleared', 'delivered']) with ordinality as t(k, i)
  on conflict do nothing;
  if not exists (select 1 from public.shipment_documents d where d.shipment_id = p_shipment) then
    insert into public.shipment_documents (shipment_id, request_id, partner_id, title, hint, needed_from, position) values
      (p_shipment, r.id, r.partner_id, 'Commercial invoice', 'From your supplier. Shows the goods, quantities and prices.', 'customer', 10),
      (p_shipment, r.id, r.partner_id, 'Packing list', 'From your supplier. Shows cartons, weights and dimensions.', 'customer', 20),
      (p_shipment, r.id, r.partner_id, 'Bill of lading or air waybill', 'Issued by the carrier once the cargo has departed.', 'partner', 30),
      (p_shipment, r.id, r.partner_id, 'Customs declaration', 'Lodged with customs at destination.', 'partner', 40),
      (p_shipment, r.id, r.partner_id, 'Duty and tax payment receipt', 'Proof of what was paid to customs.', 'partner', 50),
      (p_shipment, r.id, r.partner_id, 'Proof of delivery', 'Signed on handover.', 'partner', 60);
  end if;
end $$;

create function public.open_job_on_booked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.stage = 'booked' and old.stage is distinct from 'booked' then
    perform public.open_job(new.id);
  end if;
  return new;
end $$;
create trigger shipments_open_job after update on public.shipments for each row execute function public.open_job_on_booked();

-- Shipments booked before this release.
do $$ declare s record; begin
  for s in select id from public.shipments where stage in ('booked', 'in_transit', 'delivered') loop perform public.open_job(s.id); end loop;
end $$;

-- Shared check: the caller works for the partner that won this request. Returns the request row.
create function public.my_job(p_request uuid) returns public.quote_requests
language plpgsql stable security definer set search_path = '' as $$
declare r public.quote_requests;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into r from public.quote_requests where id = p_request and status = 'accepted';
  if not found or not exists (select 1 from public.partner_members m where m.partner_id = r.partner_id and m.user_id = auth.uid()) then
    raise exception 'Job not found';
  end if;
  return r;
end $$;

create function public.notify_customer(p_shipment uuid, p_title text, p_body text) returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, shipment_id, kind, title, body)
  select s.user_id, s.id, 'status', p_title, p_body from public.shipments s where s.id = p_shipment and s.user_id is not null;
$$;

-- Partner: fill in or change the booking details.
create function public.save_booking(p_request uuid, p_data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.quote_requests := public.my_job(p_request);
  v_first boolean;
  v_partner text;
begin
  select confirmed_at is null into v_first from public.bookings where shipment_id = r.shipment_id;
  update public.bookings set
    job_ref = nullif(left(trim(coalesce(p_data->>'job_ref', '')), 60), ''),
    carrier = nullif(left(trim(coalesce(p_data->>'carrier', '')), 80), ''),
    vessel = nullif(left(trim(coalesce(p_data->>'vessel', '')), 80), ''),
    container_no = nullif(left(trim(coalesce(p_data->>'container_no', '')), 60), ''),
    transport_doc_no = nullif(left(trim(coalesce(p_data->>'transport_doc_no', '')), 60), ''),
    etd = nullif(p_data->>'etd', '')::date,
    eta = nullif(p_data->>'eta', '')::date,
    notes = nullif(left(trim(coalesce(p_data->>'notes', '')), 600), ''),
    confirmed_at = coalesce(confirmed_at, now()),
    updated_at = now()
  where shipment_id = r.shipment_id;
  update public.shipment_milestones set expected_on = nullif(p_data->>'etd', '')::date where shipment_id = r.shipment_id and key = 'departed' and done_on is null;
  update public.shipment_milestones set expected_on = nullif(p_data->>'eta', '')::date where shipment_id = r.shipment_id and key = 'arrived' and done_on is null;
  select name into v_partner from public.partners where id = r.partner_id;
  insert into public.shipment_events (shipment_id, kind, body, actor_id, actor_role, partner_id)
  values (r.shipment_id, 'booking_saved', v_partner || case when v_first then ' confirmed the booking' else ' updated the booking' end
          || coalesce(': departs ' || to_char(nullif(p_data->>'etd', '')::date, 'DD Mon'), '') || coalesce(', arrives ' || to_char(nullif(p_data->>'eta', '')::date, 'DD Mon'), ''),
          auth.uid(), 'partner', r.partner_id);
  if v_first then
    perform public.notify_customer(r.shipment_id, 'Booking confirmed', v_partner || ' confirmed your booking. Open the shipment for dates and the document checklist.');
  end if;
end $$;

-- Partner: mark a milestone done (with its date), or set when it is expected.
create function public.set_milestone(p_request uuid, p_key text, p_done_on date, p_expected_on date, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.quote_requests := public.my_job(p_request);
  m public.shipment_milestones;
  v_label text;
  v_stage text;
begin
  select * into m from public.shipment_milestones where shipment_id = r.shipment_id and key = p_key;
  if not found then raise exception 'Unknown milestone'; end if;
  if p_done_on is not null and p_done_on > current_date + 1 then raise exception 'A completed step cannot be dated in the future'; end if;
  update public.shipment_milestones set done_on = p_done_on, expected_on = coalesce(p_expected_on, expected_on),
    note = nullif(left(trim(coalesce(p_note, '')), 300), ''), updated_at = now()
  where shipment_id = r.shipment_id and key = p_key;

  -- The shipment stage follows the furthest completed milestone.
  select case when bool_or(key = 'delivered' and done_on is not null) then 'delivered'
              when bool_or(key in ('collected', 'export_cleared', 'departed', 'arrived', 'customs_cleared') and done_on is not null) then 'in_transit'
              else 'booked' end
    into v_stage from public.shipment_milestones where shipment_id = r.shipment_id;
  perform set_config('costavora.workflow', 'on', true);
  update public.shipments set stage = v_stage, updated_at = now() where id = r.shipment_id and stage <> v_stage;
  perform set_config('costavora.workflow', '', true);

  if p_done_on is not null and m.done_on is null then
    v_label := case p_key when 'collected' then 'Collected from the supplier' when 'export_cleared' then 'Export cleared' when 'departed' then 'Departed'
      when 'arrived' then 'Arrived at the destination port' when 'customs_cleared' then 'Customs cleared' else 'Delivered' end;
    insert into public.shipment_events (shipment_id, kind, body, actor_id, actor_role, partner_id)
    values (r.shipment_id, 'milestone', v_label || ' on ' || to_char(p_done_on, 'DD Mon YYYY') || coalesce(': ' || nullif(trim(coalesce(p_note, '')), ''), ''), auth.uid(), 'partner', r.partner_id);
    perform public.notify_customer(r.shipment_id, v_label, 'Your shipment: ' || lower(v_label) || ' on ' || to_char(p_done_on, 'DD Mon YYYY') || '.');
  end if;
end $$;

-- Partner: ask the customer (or note for themselves) for one more document.
create function public.add_document(p_request uuid, p_title text, p_hint text, p_needed_from text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  r public.quote_requests := public.my_job(p_request);
  v_id uuid;
begin
  if length(trim(coalesce(p_title, ''))) < 3 then raise exception 'Give the document a name'; end if;
  if p_needed_from not in ('customer', 'partner') then raise exception 'Choose who provides it'; end if;
  if (select count(*) from public.shipment_documents where shipment_id = r.shipment_id) >= 30 then raise exception 'Too many documents on this shipment'; end if;
  insert into public.shipment_documents (shipment_id, request_id, partner_id, title, hint, needed_from)
  values (r.shipment_id, r.id, r.partner_id, left(trim(p_title), 80), nullif(left(trim(coalesce(p_hint, '')), 200), ''), p_needed_from)
  returning id into v_id;
  if p_needed_from = 'customer' then
    perform public.notify_customer(r.shipment_id, 'Document needed: ' || left(trim(p_title), 80), 'Your logistics partner asked for one more document. Open the shipment to upload it.');
  end if;
  return v_id;
end $$;

-- Either side: attach the file for a document they are responsible for.
create function public.attach_document(p_document uuid, p_as text, p_path text, p_name text, p_size int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.shipment_documents;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into d from public.shipment_documents where id = p_document for update;
  if not found then raise exception 'Document not found'; end if;
  if p_as = 'customer' then
    if not exists (select 1 from public.shipments s where s.id = d.shipment_id and s.user_id = v_uid) then raise exception 'Document not found'; end if;
  elsif p_as = 'partner' then
    if not exists (select 1 from public.partner_members m where m.partner_id = d.partner_id and m.user_id = v_uid) then raise exception 'Document not found'; end if;
  else raise exception 'Document not found';
  end if;
  if d.needed_from <> p_as then raise exception 'This document is provided by the other side'; end if;
  if d.status = 'accepted' and p_as = 'customer' then raise exception 'This document was already accepted'; end if;
  if p_path is null or p_path not like d.request_id::text || '/%' or p_path like '%..%' then raise exception 'File not accepted'; end if;
  update public.shipment_documents set file_path = p_path, file_name = left(p_name, 160), file_size = p_size,
    status = case when p_as = 'partner' then 'accepted' else 'uploaded' end, review_note = null, updated_at = now()
  where id = p_document;
  insert into public.shipment_events (shipment_id, kind, body, actor_id, actor_role, partner_id)
  values (d.shipment_id, 'document', d.title || ' uploaded', v_uid, p_as, d.partner_id);
  if p_as = 'partner' then
    perform public.notify_customer(d.shipment_id, 'New document: ' || d.title, 'Your logistics partner added a document to your shipment.');
  end if;
end $$;

-- Partner: accept the customer's document, or send it back with a reason.
create function public.review_document(p_document uuid, p_accept boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.shipment_documents;
begin
  select * into d from public.shipment_documents where id = p_document for update;
  if not found or auth.uid() is null or not exists (select 1 from public.partner_members m where m.partner_id = d.partner_id and m.user_id = auth.uid()) then
    raise exception 'Document not found';
  end if;
  if d.file_path is null then raise exception 'Nothing has been uploaded yet'; end if;
  if not p_accept and length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Say what is wrong so the customer can fix it'; end if;
  update public.shipment_documents set status = case when p_accept then 'accepted' else 'rejected' end,
    review_note = case when p_accept then null else left(trim(p_note), 300) end, updated_at = now() where id = p_document;
  if not p_accept then
    perform public.notify_customer(d.shipment_id, 'Please replace: ' || d.title, left(trim(p_note), 300));
  end if;
end $$;

-- Partner: issue (or correct, while unpaid) the final invoice. The total is added up here.
create function public.issue_invoice(p_request uuid, p_number text, p_currency text, p_lines jsonb, p_due_on date, p_path text, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.quote_requests := public.my_job(p_request);
  v_lines jsonb;
  v_total numeric;
  v_partner text;
begin
  if length(trim(coalesce(p_number, ''))) < 1 then raise exception 'Give the invoice number'; end if;
  if p_currency !~ '^[A-Z]{3}$' then raise exception 'Currency must be a 3-letter code'; end if;
  if exists (select 1 from public.partner_invoices i where i.shipment_id = r.shipment_id and i.status = 'paid') then raise exception 'This invoice is already paid and cannot be changed'; end if;
  if p_path is not null and (p_path not like p_request::text || '/%' or p_path like '%..%') then raise exception 'File not accepted'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'Add at least one line'; end if;
  select jsonb_agg(jsonb_build_object('label', left(trim(l->>'label'), 80), 'amount', round((l->>'amount')::numeric, 2))), sum(round((l->>'amount')::numeric, 2))
    into v_lines, v_total
  from jsonb_array_elements(p_lines) l
  where trim(coalesce(l->>'label', '')) <> '' and (l->>'amount') ~ '^\d+(\.\d+)?$' and (l->>'amount')::numeric > 0;
  if v_lines is null or v_total <= 0 then raise exception 'Add at least one line'; end if;
  insert into public.partner_invoices (shipment_id, request_id, partner_id, number, currency, lines_json, total, due_on, file_path, file_name)
  values (r.shipment_id, r.id, r.partner_id, left(trim(p_number), 40), p_currency, v_lines, v_total, p_due_on, p_path, left(p_name, 160))
  on conflict (shipment_id) do update set number = excluded.number, currency = excluded.currency, lines_json = excluded.lines_json, total = excluded.total,
    due_on = excluded.due_on, file_path = coalesce(excluded.file_path, public.partner_invoices.file_path), file_name = coalesce(excluded.file_name, public.partner_invoices.file_name), issued_at = now();
  select name into v_partner from public.partners where id = r.partner_id;
  insert into public.shipment_events (shipment_id, kind, body, actor_id, actor_role, partner_id)
  values (r.shipment_id, 'invoice', v_partner || ' issued invoice ' || left(trim(p_number), 40) || ': ' || p_currency || ' ' || to_char(v_total, 'FM999G999G999G990D00'), auth.uid(), 'partner', r.partner_id);
  perform public.notify_customer(r.shipment_id, 'Invoice from ' || v_partner, 'Invoice ' || left(trim(p_number), 40) || ' for ' || p_currency || ' ' || to_char(v_total, 'FM999G999G999G990D00') || coalesce(', due ' || to_char(p_due_on, 'DD Mon YYYY'), '') || '.');
end $$;

-- Partner: record that the customer has paid. A record only; no money moves through Costavora.
create function public.mark_invoice_paid(p_request uuid, p_paid_on date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.quote_requests := public.my_job(p_request);
begin
  update public.partner_invoices set status = 'paid', paid_on = coalesce(p_paid_on, current_date) where shipment_id = r.shipment_id and status = 'issued';
  if not found then raise exception 'There is no unpaid invoice on this job'; end if;
  insert into public.shipment_events (shipment_id, kind, body, actor_id, actor_role, partner_id)
  values (r.shipment_id, 'invoice_paid', 'Invoice marked as paid', auth.uid(), 'partner', r.partner_id);
end $$;

-- ---------- HQ ----------
create function public.hq_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_hq() then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'shipments', coalesce((select jsonb_agg(x order by (x->>'updated_at') desc) from (
      select jsonb_build_object(
        'id', s.id, 'ref', s.ref, 'stage', s.stage, 'company', s.contact_company, 'contact', s.contact_name, 'phone', s.contact_phone, 'email', s.contact_email,
        'from', s.brief_json->>'from', 'to', s.brief_json->>'to', 'mode', s.brief_json->>'mode',
        'requested_at', s.requested_at, 'updated_at', s.updated_at,
        'requests', (select count(*) from public.quote_requests r where r.shipment_id = s.id),
        'open', (select count(*) from public.quote_requests r where r.shipment_id = s.id and r.status = 'open'),
        'quotes', (select count(*) from public.quotes q where q.shipment_id = s.id and q.status in ('sent', 'accepted')),
        'messages', (select count(*) from public.messages m where m.shipment_id = s.id),
        'partner', (select p.name from public.quote_requests r join public.partners p on p.id = r.partner_id where r.shipment_id = s.id and r.status = 'accepted' limit 1),
        'booked_total', (select q.currency || ' ' || to_char(q.total, 'FM999G999G999G990') from public.quotes q where q.id = s.accepted_quote_id),
        'docs_waiting', (select count(*) from public.shipment_documents d where d.shipment_id = s.id and d.status in ('needed', 'rejected')),
        'invoice', (select i.status from public.partner_invoices i where i.shipment_id = s.id)
      ) as x from public.shipments s where s.stage <> 'draft') t), '[]'::jsonb),
    'partners', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'active', p.active, 'is_test', p.is_test,
        'members', (select count(*) from public.partner_members m where m.partner_id = p.id),
        'invited', (select coalesce(jsonb_agg(i.email), '[]'::jsonb) from public.member_invites i where i.partner_id = p.id and i.claimed_at is null),
        'requests', (select count(*) from public.quote_requests r where r.partner_id = p.id),
        'waiting', (select count(*) from public.quote_requests r where r.partner_id = p.id and r.status = 'open'),
        'quoted', (select count(distinct q.request_id) from public.quotes q where q.partner_id = p.id),
        'won', (select count(*) from public.quote_requests r where r.partner_id = p.id and r.status = 'accepted'),
        'reply_hours', (select round(avg(extract(epoch from (fq.first_at - r.created_at)) / 3600)::numeric, 1)
                        from public.quote_requests r join (select request_id, min(created_at) first_at from public.quotes group by 1) fq on fq.request_id = r.id where r.partner_id = p.id)
      ) order by p.name) from public.partners p), '[]'::jsonb),
    'customers', (select count(distinct user_id) from public.shipments where stage <> 'draft'),
    'signups', (select count(*) from auth.users)
  );
end $$;

-- HQ: everything on one shipment, including every conversation.
create function public.hq_shipment(p_shipment uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_hq() then raise exception 'Not allowed'; end if;
  return (select jsonb_build_object(
    'shipment', jsonb_build_object('id', s.id, 'ref', s.ref, 'stage', s.stage, 'brief', s.brief_json, 'company', s.contact_company, 'contact', s.contact_name,
                                   'phone', s.contact_phone, 'email', s.contact_email, 'requested_at', s.requested_at),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'partner', p.name, 'status', r.status, 'decline_reason', r.decline_reason, 'created_at', r.created_at,
        'quote', (select jsonb_build_object('currency', q.currency, 'total', q.total, 'lines', q.lines_json, 'transit_days', q.transit_days, 'valid_until', q.valid_until, 'status', q.status, 'created_at', q.created_at)
                  from public.quotes q where q.request_id = r.id and q.status in ('sent', 'accepted', 'rejected') order by q.created_at desc limit 1),
        'messages', coalesce((select jsonb_agg(jsonb_build_object('role', m.sender_role, 'kind', m.kind, 'body', m.body, 'file', m.attachment_name, 'masked', m.masked, 'at', m.created_at) order by m.id)
                              from public.messages m where m.request_id = r.id), '[]'::jsonb)
      ) order by r.created_at) from public.quote_requests r join public.partners p on p.id = r.partner_id where r.shipment_id = s.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('body', e.body, 'role', e.actor_role, 'at', e.created_at) order by e.created_at desc) from public.shipment_events e where e.shipment_id = s.id), '[]'::jsonb)
  ) from public.shipments s where s.id = p_shipment);
end $$;

-- HQ: add a logistics partner and invite its first person by email. New partners start in test mode.
create function public.hq_add_partner(p_name text, p_email text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_slug text;
begin
  if not public.is_hq() then raise exception 'Not allowed'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Give the company name'; end if;
  v_slug := trim(both '-' from regexp_replace(lower(trim(p_name)), '[^a-z0-9]+', '-', 'g'));
  if exists (select 1 from public.partners where slug = v_slug) then raise exception 'A partner with this name already exists'; end if;
  insert into public.partners (name, slug, is_test) values (left(trim(p_name), 80), v_slug, true) returning id into v_id;
  if nullif(trim(coalesce(p_email, '')), '') is not null then perform public.hq_invite(v_id, p_email); end if;
  return v_id;
end $$;

-- HQ: give a person access to a partner's portal. Takes effect the next time they sign in with that email.
create function public.hq_invite(p_partner uuid, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_user uuid;
begin
  if not public.is_hq() then raise exception 'Not allowed'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email address does not look right'; end if;
  if not exists (select 1 from public.partners where id = p_partner) then raise exception 'Partner not found'; end if;
  select id into v_user from auth.users where lower(email) = v_email and email_confirmed_at is not null;
  if v_user is not null then
    insert into public.partner_members (partner_id, user_id) values (p_partner, v_user) on conflict do nothing;
  elsif not exists (select 1 from public.member_invites i where lower(i.email) = v_email and i.partner_id = p_partner and i.claimed_at is null) then
    insert into public.member_invites (email, partner_id) values (v_email, p_partner);
  end if;
end $$;

-- HQ: switch a partner on or off, or take it out of test mode so real customers reach it.
create function public.hq_set_partner(p_partner uuid, p_active boolean, p_is_test boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_hq() then raise exception 'Not allowed'; end if;
  update public.partners set active = p_active, is_test = p_is_test where id = p_partner;
  if not found then raise exception 'Partner not found'; end if;
end $$;

revoke execute on function public.open_job(uuid), public.open_job_on_booked(), public.my_job(uuid), public.notify_customer(uuid, text, text),
  public.save_booking(uuid, jsonb), public.set_milestone(uuid, text, date, date, text), public.add_document(uuid, text, text, text),
  public.attach_document(uuid, text, text, text, int), public.review_document(uuid, boolean, text),
  public.issue_invoice(uuid, text, text, jsonb, date, text, text), public.mark_invoice_paid(uuid, date),
  public.hq_overview(), public.hq_shipment(uuid), public.hq_add_partner(text, text), public.hq_invite(uuid, text), public.hq_set_partner(uuid, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.save_booking(uuid, jsonb), public.set_milestone(uuid, text, date, date, text), public.add_document(uuid, text, text, text),
  public.attach_document(uuid, text, text, text, int), public.review_document(uuid, boolean, text),
  public.issue_invoice(uuid, text, text, jsonb, date, text, text), public.mark_invoice_paid(uuid, date),
  public.hq_overview(), public.hq_shipment(uuid), public.hq_add_partner(text, text), public.hq_invite(uuid, text), public.hq_set_partner(uuid, boolean, boolean)
  to authenticated, service_role;
