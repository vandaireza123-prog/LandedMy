-- Conversation between a customer and one partner about one quote request, with file sharing.
-- One thread per quote request, so partners never see each other's conversations. HQ can read every thread.
-- Phone numbers, emails and chat links are hidden in messages until the customer has booked with that partner.

create table public.messages (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.quote_requests(id) on delete cascade,
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  partner_id uuid not null references public.partners(id) on delete cascade,
  sender_id uuid references auth.users(id),
  sender_role text not null check (sender_role in ('customer', 'partner', 'hq')),
  kind text not null default 'text' check (kind in ('text', 'quote')),
  body text not null default '',
  masked boolean not null default false,
  attachment_path text,
  attachment_name text,
  attachment_size integer,
  created_at timestamptz not null default now()
);
create index messages_request_idx on public.messages (request_id, created_at);
create index messages_shipment_idx on public.messages (shipment_id);

-- Where each person has read up to, per thread and per side (one account can be customer and partner in the sandbox).
create table public.message_reads (
  request_id uuid not null references public.quote_requests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('customer', 'partner', 'hq')),
  last_read_at timestamptz not null default now(),
  primary key (request_id, user_id, role)
);

alter table public.messages enable row level security;
alter table public.message_reads enable row level security;

create policy "read thread messages" on public.messages for select to authenticated
  using (public.owns_shipment(shipment_id) or public.is_partner_member(partner_id) or public.is_hq());
create policy "own read markers" on public.message_reads for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select on public.messages to authenticated;
grant select, insert, update on public.message_reads to authenticated;
grant all on public.messages, public.message_reads to service_role;
revoke all on public.messages, public.message_reads from anon;
revoke insert, update, delete, truncate, trigger, references on public.messages from authenticated;
revoke delete, truncate, trigger, references on public.message_reads from authenticated;

create function public.can_access_request(p_request uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.quote_requests r
    where r.id = p_request and (public.owns_shipment(r.shipment_id) or public.is_partner_member(r.partner_id) or public.is_hq())
  );
$$;

-- Replaces emails, chat links and phone numbers (9 or more digits) with a placeholder.
create function public.mask_contacts(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v text := p;
  m text;
begin
  v := regexp_replace(v, '[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}', '[hidden until booked]', 'g');
  v := regexp_replace(v, '(https?://)?(wa\.me|api\.whatsapp\.com|t\.me)/\S+', '[hidden until booked]', 'gi');
  for m in select (regexp_matches(v, '\+?\d[\d\s()-]{7,}\d', 'g'))[1] loop
    if length(regexp_replace(m, '\D', '', 'g')) >= 9 then
      v := replace(v, m, '[hidden until booked]');
    end if;
  end loop;
  return v;
end $$;

-- Send a message as the customer or as the partner on a thread the caller belongs to.
create function public.post_message(p_request uuid, p_as text, p_body text, p_attachment_path text, p_attachment_name text, p_attachment_size int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  r public.quote_requests;
  s public.shipments;
  v_body text := trim(coalesce(p_body, ''));
  v_clean text;
  v_id bigint;
  v_partner text;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.quote_requests where id = p_request;
  if not found then raise exception 'Conversation not found'; end if;
  select * into s from public.shipments where id = r.shipment_id;
  if p_as = 'customer' then
    if s.user_id is distinct from v_uid then raise exception 'Conversation not found'; end if;
  elsif p_as = 'partner' then
    if not exists (select 1 from public.partner_members m where m.partner_id = r.partner_id and m.user_id = v_uid) then raise exception 'Conversation not found'; end if;
  else
    raise exception 'Conversation not found';
  end if;
  if r.status = 'lost' then raise exception 'This request is closed: the customer booked with another partner.'; end if;
  if v_body = '' and p_attachment_path is null then raise exception 'Write a message or attach a file'; end if;
  if length(v_body) > 4000 then raise exception 'That message is too long'; end if;
  if p_attachment_path is not null and (p_attachment_path not like p_request::text || '/%' or p_attachment_path like '%..%') then raise exception 'Attachment not accepted'; end if;

  v_clean := case when r.status = 'accepted' then v_body else public.mask_contacts(v_body) end;
  insert into public.messages (request_id, shipment_id, partner_id, sender_id, sender_role, body, masked, attachment_path, attachment_name, attachment_size)
  values (p_request, r.shipment_id, r.partner_id, v_uid, p_as, v_clean, v_clean is distinct from v_body, p_attachment_path, left(p_attachment_name, 160), p_attachment_size)
  returning id into v_id;

  insert into public.message_reads (request_id, user_id, role, last_read_at) values (p_request, v_uid, p_as, now())
  on conflict (request_id, user_id, role) do update set last_read_at = now();

  -- One in-app alert for the customer per unread run, not one per message.
  if p_as = 'partner' and not exists (select 1 from public.notifications n where n.shipment_id = s.id and n.kind = 'message' and n.read_at is null) then
    select name into v_partner from public.partners where id = r.partner_id;
    insert into public.notifications (user_id, shipment_id, kind, title, body)
    values (s.user_id, s.id, 'message', 'New message about ' || coalesce(s.ref, 'your shipment'), v_partner || ' sent you a message. Open the shipment to reply.');
  end if;
  return jsonb_build_object('id', v_id, 'masked', v_clean is distinct from v_body);
end $$;

-- A replaced quote shows up in the conversation, so the thread tells the whole story.
create function public.note_revised_quote() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.quotes q where q.request_id = new.request_id and q.id <> new.id) then
    insert into public.messages (request_id, shipment_id, partner_id, sender_id, sender_role, kind, body)
    values (new.request_id, new.shipment_id, new.partner_id, new.created_by, 'partner', 'quote',
            'Revised quote: ' || new.currency || ' ' || to_char(new.total, 'FM999G999G999G990D00') || coalesce(' · about ' || new.transit_days || ' days', ''));
  end if;
  return new;
end $$;
create trigger quotes_note_revision after insert on public.quotes for each row execute function public.note_revised_quote();

revoke execute on function public.can_access_request(uuid), public.mask_contacts(text), public.post_message(uuid, text, text, text, text, int), public.note_revised_quote() from public, anon;
grant execute on function public.can_access_request(uuid), public.post_message(uuid, text, text, text, text, int) to authenticated, service_role;
revoke execute on function public.note_revised_quote() from authenticated;

-- Private file storage: one folder per conversation, readable and writable only by its two sides and HQ.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shipment-files', 'shipment-files', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/csv',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'])
on conflict (id) do nothing;

create policy "shipment files read" on storage.objects for select to authenticated
  using (bucket_id = 'shipment-files' and public.can_access_request(((storage.foldername(name))[1])::uuid));
create policy "shipment files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'shipment-files' and public.can_access_request(((storage.foldername(name))[1])::uuid));
