-- Build plan steps 6 and 7: real landed cost and stock. Plus the bookkeeping the email notifier needs.
-- Stock goes in when the importer confirms what a shipment delivered, at the real cost per unit.
-- Stock goes out when the importer records it (by hand or from a sales file). Costavora cannot see sales.

alter table public.shipments
  add column received_at timestamptz,
  add column actual_landed_total numeric;

alter table public.my_products
  add column real_cost numeric,                 -- landed cost per unit on the last received shipment
  add column real_vs_estimate_pct numeric;      -- how far that was from the estimate, in percent

create table public.stock_moves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product_id uuid not null references public.my_products(id) on delete cascade,
  shipment_id uuid references public.shipments(id) on delete set null,
  kind text not null check (kind in ('received', 'out', 'adjust')),
  qty numeric not null check (qty <> 0),       -- positive in, negative out
  unit_cost numeric,                            -- set on receipts
  currency text,
  note text,
  moved_on date not null default current_date,
  created_at timestamptz not null default now()
);
create index stock_moves_user_idx on public.stock_moves (user_id, product_id);

alter table public.stock_moves enable row level security;
create policy "read own stock" on public.stock_moves for select to authenticated using (user_id = (select auth.uid()));
-- Receipts are written by receive_shipment so cost and quantity stay tied to a shipment; people record what leaves and corrections.
create policy "record own stock out" on public.stock_moves for insert to authenticated
  with check (user_id = (select auth.uid()) and kind in ('out', 'adjust') and shipment_id is null
              and exists (select 1 from public.my_products p where p.id = product_id and p.user_id = (select auth.uid())));
create policy "remove own stock entries" on public.stock_moves for delete to authenticated
  using (user_id = (select auth.uid()) and kind in ('out', 'adjust'));
grant select, insert, delete on public.stock_moves to authenticated;
grant all on public.stock_moves to service_role;
revoke all on public.stock_moves from anon;

-- The importer confirms what arrived. p_lines: [{name, qty, unit_cost, estimate}] with costs per unit in p_currency.
create function public.receive_shipment(p_shipment uuid, p_lines jsonb, p_currency text, p_actual_total numeric) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  s public.shipments;
  l jsonb;
  v_name text;
  v_qty numeric;
  v_cost numeric;
  v_est numeric;
  v_product uuid;
  v_count integer := 0;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into s from public.shipments where id = p_shipment and user_id = v_uid for update;
  if not found then raise exception 'Shipment not found'; end if;
  if s.received_at is not null then raise exception 'This shipment was already added to stock'; end if;
  if p_currency !~ '^[A-Z]{3}$' then raise exception 'Currency must be a 3-letter code'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 200 then raise exception 'Nothing to receive'; end if;

  for l in select * from jsonb_array_elements(p_lines) loop
    v_name := left(trim(coalesce(l->>'name', '')), 160);
    v_qty := (l->>'qty')::numeric;
    v_cost := (l->>'unit_cost')::numeric;
    v_est := nullif(l->>'estimate', '')::numeric;
    if v_name = '' or v_qty is null or v_qty < 0 or v_cost is null or v_cost < 0 then raise exception 'Check the quantities and costs'; end if;
    if v_qty = 0 then continue; end if;
    select id into v_product from public.my_products where user_id = v_uid and lower(name) = lower(v_name);
    if v_product is null then
      insert into public.my_products (user_id, name, landed_currency) values (v_uid, v_name, p_currency) returning id into v_product;
    end if;
    insert into public.stock_moves (user_id, product_id, shipment_id, kind, qty, unit_cost, currency, note)
    values (v_uid, v_product, p_shipment, 'received', v_qty, round(v_cost, 4), p_currency, coalesce(s.ref, s.name));
    update public.my_products set real_cost = round(v_cost, 2), landed_currency = coalesce(landed_currency, p_currency),
      real_vs_estimate_pct = case when v_est > 0 then round((v_cost / v_est - 1) * 100, 1) end, updated_at = now()
    where id = v_product;
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then raise exception 'Enter at least one quantity received'; end if;

  update public.shipments set received_at = now(), actual_landed_total = p_actual_total,
    own_status = case when stage = 'draft' then 'received' else own_status end, updated_at = now()
  where id = p_shipment;
  insert into public.shipment_events (shipment_id, kind, body, actor_id, actor_role)
  values (p_shipment, 'received', 'Received into stock: ' || v_count || case when v_count = 1 then ' product' else ' products' end, v_uid, 'customer');
  return v_count;
end $$;
revoke execute on function public.receive_shipment(uuid, jsonb, text, numeric) from public, anon;
grant execute on function public.receive_shipment(uuid, jsonb, text, numeric) to authenticated, service_role;

-- Email notifier bookkeeping: which partner-side items have already been emailed.
alter table public.quote_requests add column partner_emailed_at timestamptz;
alter table public.messages add column emailed_at timestamptz;
-- Nothing that exists today should trigger an email when the notifier is first switched on.
update public.quote_requests set partner_emailed_at = now() where partner_emailed_at is null;
update public.messages set emailed_at = now() where emailed_at is null;
update public.notifications set emailed_at = now() where emailed_at is null;
