-- Build plan steps 1, 2 and 5: the importer's own back office.
-- Suppliers and products saved once and reused; shipments handled outside Costavora can be tracked too;
-- and a payments ledger of everything owed and paid. Payments are records only: no money moves through Costavora.

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  country text,
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  contact_name text,
  contact_email text,
  contact_phone text,
  notes text,
  created_at timestamptz not null default now()
);
create unique index suppliers_user_name_idx on public.suppliers (user_id, lower(name));

create table public.my_products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete set null,
  name text not null check (length(trim(name)) between 1 and 160),
  hs_code text,
  hs_check boolean not null default false,
  unit_label text,
  spec_json jsonb,                 -- the calculator's product row, so it can be dropped straight back in
  buy_price numeric,
  buy_currency text,
  landed_cost numeric,             -- last calculated landed cost per unit, destination currency
  landed_currency text,
  last_shipment_id uuid references public.shipments(id) on delete set null,
  last_calculated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index my_products_user_name_idx on public.my_products (user_id, lower(name));
create index my_products_supplier_idx on public.my_products (supplier_id);

-- A saved calculation can also stand for a shipment arranged outside Costavora.
alter table public.shipments
  add column supplier_id uuid references public.suppliers(id) on delete set null,
  add column own_status text check (own_status in ('ordered', 'in_transit', 'received'));

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  shipment_id uuid references public.shipments(id) on delete set null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  kind text not null check (kind in ('factory', 'freight', 'customs', 'local', 'other')),
  label text not null check (length(trim(label)) between 1 and 120),
  payee text,
  amount numeric not null check (amount > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  due_on date,
  status text not null default 'pending' check (status in ('pending', 'paid')),
  paid_on date,
  proof_path text,
  proof_name text,
  source text not null default 'manual' check (source in ('manual', 'invoice')),
  created_at timestamptz not null default now()
);
create index payments_user_idx on public.payments (user_id, status, due_on);
create unique index payments_invoice_idx on public.payments (shipment_id) where source = 'invoice';

alter table public.suppliers enable row level security;
alter table public.my_products enable row level security;
alter table public.payments enable row level security;

create policy "own suppliers" on public.suppliers for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own products" on public.my_products for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "read own payments" on public.payments for select to authenticated
  using (user_id = (select auth.uid()));
-- Rows that mirror a partner's invoice are kept by the system; people add and change only their own entries.
create policy "add own payments" on public.payments for insert to authenticated
  with check (user_id = (select auth.uid()) and source = 'manual');
create policy "change own manual payments" on public.payments for update to authenticated
  using (user_id = (select auth.uid()) and source = 'manual') with check (user_id = (select auth.uid()) and source = 'manual');
create policy "remove own manual payments" on public.payments for delete to authenticated
  using (user_id = (select auth.uid()) and source = 'manual');

grant select, insert, update, delete on public.suppliers, public.my_products, public.payments to authenticated;
grant all on public.suppliers, public.my_products, public.payments to service_role;
revoke all on public.suppliers, public.my_products, public.payments from anon;
revoke truncate, trigger, references on public.suppliers, public.my_products, public.payments from authenticated;

-- A partner's final invoice shows up in the customer's ledger by itself, and follows it when corrected or paid.
create function public.mirror_invoice_to_payments() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_partner text;
begin
  select user_id into v_user from public.shipments where id = new.shipment_id;
  if v_user is null then return new; end if;
  select name into v_partner from public.partners where id = new.partner_id;
  insert into public.payments (user_id, shipment_id, kind, label, payee, amount, currency, due_on, status, paid_on, proof_path, proof_name, source)
  values (v_user, new.shipment_id, 'freight', 'Invoice ' || new.number, v_partner, new.total, new.currency, new.due_on, case when new.status = 'paid' then 'paid' else 'pending' end,
          new.paid_on, null, null, 'invoice')
  on conflict (shipment_id) where source = 'invoice' do update set
    label = excluded.label, payee = excluded.payee, amount = excluded.amount, currency = excluded.currency,
    due_on = excluded.due_on, status = excluded.status, paid_on = excluded.paid_on;
  return new;
end $$;
create trigger partner_invoices_mirror after insert or update on public.partner_invoices
  for each row execute function public.mirror_invoice_to_payments();
revoke execute on function public.mirror_invoice_to_payments() from public, anon, authenticated;

-- Invoices issued before this release.
insert into public.payments (user_id, shipment_id, kind, label, payee, amount, currency, due_on, status, paid_on, source)
select s.user_id, i.shipment_id, 'freight', 'Invoice ' || i.number, p.name, i.total, i.currency, i.due_on, case when i.status = 'paid' then 'paid' else 'pending' end, i.paid_on, 'invoice'
from public.partner_invoices i join public.shipments s on s.id = i.shipment_id join public.partners p on p.id = i.partner_id
where s.user_id is not null
on conflict do nothing;

-- Private files that belong to one person (payment proofs). One folder per account.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('account-files', 'account-files', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy "account files read" on storage.objects for select to authenticated
  using (bucket_id = 'account-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "account files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'account-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
