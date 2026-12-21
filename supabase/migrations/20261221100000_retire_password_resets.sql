-- Retire GM-issued reset codes (#206). Forgotten passwords now get an emailed
-- link through Supabase Auth, so the codes, their table and the reset-password
-- Edge Function go. The old migration (20261110100000) stays as history.
--
-- Order matters: claim_password_reset declares a password_resets row variable,
-- so the functions go before the table. public.is_gm() stays: other policies use it.

drop function if exists public.claim_password_reset(text, text);
drop function if exists public.issue_password_reset(text);
drop function if exists public.reset_code_hash(text);
drop table if exists public.password_resets;

-- The admins' table described reset codes as their job; they no longer exist.
comment on table public.gms is 'The app''s admins (by email). Managed by hand (SQL), never from the app.';
