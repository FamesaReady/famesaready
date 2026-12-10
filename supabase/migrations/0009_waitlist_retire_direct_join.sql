-- FAMESA Ready: remove the old one-step waitlist sign-up.
-- Run this only after the site that uses the `waitlist` edge function is live. Until then the
-- previous site still calls join_waitlist(). After it, every sign-up goes through the emailed link.
drop function if exists join_waitlist(jsonb);
