-- Internal functions (triggers and the API-key counter) were callable through the public API. Only the server may call them.
revoke execute on function public.touch_api_key(text), public.handle_new_user(), public.rls_auto_enable() from public, anon, authenticated;
grant execute on function public.touch_api_key(text) to service_role;
