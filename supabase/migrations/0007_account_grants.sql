-- Signed-in people could not save shipments, profiles or read their alerts: the tables had row-level
-- security policies but the API role was never granted access to them. Policies still decide the rows.
grant select, insert, update, delete on public.shipments, public.shipment_lines, public.profiles to authenticated;
grant select, update on public.notifications to authenticated;
-- Rights the browser roles never need.
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
