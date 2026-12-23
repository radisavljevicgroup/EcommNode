-- Run this once in Supabase → SQL Editor.
--
-- Feature: premium alat "GLS slanje" (ecommnode-premium, server/premium/gls)
-- — liste "Za slanje" i "Poslate" na stranici Porudžbine.
--
-- Pošiljke moraju biti u bazi (ne u server/data JSON fajlu): unique indeks
-- ispod je ono što sprečava da dva radnika, ili dva Node procesa, naprave
-- dve GLS adresnice za istu porudžbinu. Pristupni podaci za GLS NISU ovde —
-- oni su u server/data/gls-connections.json, kao i ostale integracije.
--
-- connection_id i order_id nisu FK — žive u WooCommerce-u i lokalnom
-- store.js, isto kao u order_assignments.

-- Jedno klikanje na "Pošalji u GLS" = jedna grupa, red u Istorijatu.
create table if not exists public.gls_batches (
  id uuid primary key default gen_random_uuid(),
  firma_id uuid not null references public.firme(id) on delete cascade,
  environment text not null check (environment in ('production', 'test')),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists gls_batches_list_idx
  on public.gls_batches (firma_id, environment, created_at desc);

create table if not exists public.gls_shipments (
  id uuid primary key default gen_random_uuid(),
  firma_id uuid not null references public.firme(id) on delete cascade,
  -- Test i pravi GLS server se nikad ne mešaju na istoj listi.
  environment text not null check (environment in ('production', 'test')),
  -- Ručno napravljena adresnica: connection_id = 'rucno', order_id = uuid.
  connection_id text not null,
  order_id text not null,
  order_number text not null,
  client_reference text not null,
  -- sending   — zahtev ka GLS-u je u toku
  -- unknown   — GLS nije odgovorio; adresnica možda postoji, mora provera
  -- sent      — adresnica napravljena
  -- failed    — GLS odbio, adresnica ne postoji
  -- cancelled — adresnica poništena u GLS-u
  status text not null
    check (status in ('sending', 'unknown', 'sent', 'failed', 'cancelled')),
  -- [{ parcelId, parcelNumber }] — jedan red po paketu
  parcels jsonb not null default '[]',
  recipient jsonb not null default '{}',
  batch_id uuid references public.gls_batches(id) on delete set null,
  -- Artikli u trenutku slanja, za listu za pakovanje:
  -- [{ name, sku, quantity, meta: [{ label, value }] }]
  items jsonb not null default '[]',
  cod_amount numeric(12, 2) not null default 0,
  parcel_count integer not null default 1 check (parcel_count between 1 and 99),
  -- Kretanje paketa, iz GLS statusa
  delivery_state text not null default 'created'
    check (delivery_state in ('created', 'transit', 'waiting', 'problem', 'delivered', 'returned')),
  gls_status_code integer,
  gls_status_at timestamptz,
  gls_history jsonb not null default '[]',
  status_checked_at timestamptz,
  error text,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  printed_at timestamptz,
  cancelled_at timestamptz
);

-- Najviše jedna živa pošiljka po porudžbini. Posle poništavanja ili
-- odbijanja porudžbina može ponovo da se pošalje.
create unique index if not exists gls_shipments_one_active_idx
  on public.gls_shipments (firma_id, environment, connection_id, order_id)
  where status in ('sending', 'unknown', 'sent');

create index if not exists gls_shipments_list_idx
  on public.gls_shipments (firma_id, environment, created_at desc);

-- Provera "da li je ova porudžbina već poslata" pri svakom otvaranju liste
-- porudžbina; bez ovoga bi čitala sve pošiljke firme.
create index if not exists gls_shipments_order_idx
  on public.gls_shipments (firma_id, environment, order_id);

create index if not exists gls_shipments_batch_idx
  on public.gls_shipments (batch_id);

-- Ispravke unete pre slanja (adresa, otkup, broj paketa).
create table if not exists public.gls_drafts (
  firma_id uuid not null references public.firme(id) on delete cascade,
  connection_id text not null,
  order_id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (firma_id, connection_id, order_id)
);

-- Server čita i piše preko service-role ključa i sam proverava firmu.
-- Bez politika: podaci o primaocima nisu dostupni direktno iz pregledača.
alter table public.gls_batches enable row level security;
alter table public.gls_shipments enable row level security;
alter table public.gls_drafts enable row level security;
