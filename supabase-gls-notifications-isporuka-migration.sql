-- Run this once in Supabase → SQL Editor
-- (posle supabase-gls-notifications-migration.sql).
--
-- Feature: "GLS slanje" — dodaje obaveštenje "Na isporuci, stiže danas"
-- (GLS status 4). Postojeći redovi se ne menjaju.
alter table public.gls_notifications
  drop constraint if exists gls_notifications_event_check;

alter table public.gls_notifications
  add constraint gls_notifications_event_check
  check (event in ('transit', 'out', 'waiting', 'problem', 'delivered'));
