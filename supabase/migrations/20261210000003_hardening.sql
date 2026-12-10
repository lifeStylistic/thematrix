-- Hardening from the Supabase security advisor (2026-12-10).
-- 1. Pin search_path on the two functions that did not set it.
alter function public.dfp_is_service() set search_path = public;
alter function public.dfp_touch() set search_path = public;
-- 2. Trigger-only functions are never called as RPCs. Supabase grants EXECUTE to
--    authenticated by default, so revoke it explicitly.
revoke execute on function public.dfp_guard_history() from authenticated;
revoke execute on function public.dfp_link_access() from authenticated;
revoke execute on function public.dfp_touch() from authenticated, anon, public;
