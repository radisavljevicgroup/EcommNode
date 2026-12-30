-- Run this once in Supabase → SQL Editor (posle supabase-gls-migration.sql).
--
-- Feature: "GLS slanje" — obaveštenja kupcima o pošiljci
-- (ecommnode-premium, server/premium/gls/notifications.js). Mejl šalje sama
-- prodavnica: server doda napomenu za kupca na WooCommerce porudžbinu.
--
-- Jedan red po pošiljci i događaju. Red se upisuje PRE slanja, pa primarni
-- ključ ne dozvoljava da dva Node procesa pošalju isto obaveštenje.
create table if not exists public.gls_notifications (
  shipment_id uuid not null references public.gls_shipments(id) on delete cascade,
  -- Isto što i gls_shipments.delivery_state u trenutku slanja.
  event text not null check (event in ('transit', 'waiting', 'problem', 'delivered')),
  firma_id uuid not null references public.firme(id) on delete cascade,
  -- sending — zahtev ka prodavnici je u toku (predugo: isto što i unknown)
  -- sent    — napomena je dodata, prodavnica šalje mejl
  -- unknown — prodavnica nije potvrdila; mejl je možda otišao, ne ponavlja se
  -- failed  — sigurno nije poslato, sme da se ponovi
  -- skipped — ne šalje se (porudžbina otkazana, nema mejl adrese...)
  status text not null
    check (status in ('sending', 'sent', 'unknown', 'failed', 'skipped')),
  -- Raste pri svakom pokušaju; po njemu se vidi da li je neko bio brži.
  attempts integer not null default 1,
  error text,
  -- Ostaje i kad kasnije ručno slanje ne uspe.
  sent_at timestamptz,
  -- Neki raniji pokušaj je ostao nepoznat.
  uncertain boolean not null default false,
  -- Ko je kliknuo; null = poslato automatski.
  sent_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (shipment_id, event)
);

-- Bez politika, isto kao gls_shipments: čita i piše samo server.
alter table public.gls_notifications enable row level security;
