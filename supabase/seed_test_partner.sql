-- A sandbox partner so the quote flow can be tried end to end before a real partner is connected.
-- Replace owner@example.com with the address that should own the sandbox before running.
-- Test partners only receive requests made by HQ accounts.
insert into public.partners (name, slug, services, is_test)
values ('Test Forwarder (sandbox)', 'test-forwarder', '{freight,clearance,delivery}', true)
on conflict (slug) do nothing;

insert into public.member_invites (email, partner_id, is_hq, role)
select 'owner@example.com', p.id, true, 'admin' from public.partners p
where p.slug = 'test-forwarder'
  and not exists (select 1 from public.member_invites i where lower(i.email) = 'owner@example.com' and i.partner_id = p.id);
