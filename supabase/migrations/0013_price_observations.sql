-- Supplier prices that people type into the calculator, kept without any account or contact detail,
-- so Costavora can show its own typical price per product once enough have been entered.
create table public.price_observations (
  id bigint generated always as identity primary key,
  hs6 text not null,
  product_name text,
  origin_iso text not null,
  dest_country text,
  currency text not null,
  unit_price numeric not null check (unit_price > 0),
  unit_label text,
  incoterm text,
  quantity numeric,
  seen_on date not null default current_date
);
create index price_observations_lookup on public.price_observations (hs6, origin_iso);
alter table public.price_observations enable row level security;
create policy "hq reads price observations" on public.price_observations for select to authenticated using (public.is_hq());
grant select on public.price_observations to authenticated;

create function public.log_prices(p_origin text, p_dest text, p_currency text, p_incoterm text, p_items jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer := 0; it jsonb;
begin
  if p_origin !~ '^[A-Z]{2}$' or p_currency !~ '^[A-Z]{3}$' or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 40 then
    return 0;
  end if;
  for it in select value from jsonb_array_elements(p_items) loop
    continue when coalesce(it->>'hs6', '') !~ '^[0-9]{6}$';
    continue when coalesce(it->>'price', '') !~ '^[0-9]+(\.[0-9]+)?$' or (it->>'price')::numeric <= 0 or (it->>'price')::numeric > 100000000;
    insert into public.price_observations (hs6, product_name, origin_iso, dest_country, currency, unit_price, unit_label, incoterm, quantity)
    values (it->>'hs6', left(it->>'name', 120), p_origin, left(p_dest, 2), p_currency, (it->>'price')::numeric, left(it->>'unit', 30),
            case when p_incoterm in ('EXW', 'FOB', 'CIF') then p_incoterm end,
            case when coalesce(it->>'qty', '') ~ '^[0-9]+(\.[0-9]+)?$' then (it->>'qty')::numeric end);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.log_prices(text, text, text, text, jsonb) from public;
grant execute on function public.log_prices(text, text, text, text, jsonb) to anon, authenticated;
