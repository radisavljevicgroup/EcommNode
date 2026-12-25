-- Run this once in Supabase → SQL Editor (posle supabase-gls-migration.sql).
--
-- Feature: "GLS slanje" — automatsko završavanje porudžbine kad GLS javi da
-- je isporučena, da bi Fiscomm izdao fiskalni račun
-- (ecommnode-premium, server/premium/gls/completion.js).
--
-- Jedan red po GLS pošiljci. U bazi, a ne u server/data: prelazak
-- waiting → working u jednom upitu je ono što sprečava da dva Node procesa
-- obrade istu porudžbinu.
create table if not exists public.gls_completions (
  shipment_id uuid primary key references public.gls_shipments(id) on delete cascade,
  firma_id uuid not null references public.firme(id) on delete cascade,
  -- Iznos porudžbine u trenutku slanja; za plaćene unapred otkup je 0, pa je
  -- ovo jedini trag da li je iznos posle menjan. null = nije zapamćen.
  order_total numeric(12, 2),
  -- waiting   — čeka isporuku (ili novi pokušaj)
  -- working   — obrada je u toku
  -- completed — porudžbina je Završeno, čeka se fiskalni račun
  -- done      — račun postoji
  -- review    — ne slaže se nešto, čovek mora da pogleda
  -- skipped   — ne treba račun sa sajta (npr. Završeno 2)
  -- resolved  — čovek je označio da je rešeno
  state text not null default 'waiting'
    check (state in ('waiting', 'working', 'completed', 'done', 'review', 'skipped', 'resolved')),
  reason text,
  completed_at timestamptz,
  resolved_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists gls_completions_state_idx
  on public.gls_completions (firma_id, state, updated_at desc);

-- Bez politika, isto kao gls_shipments: čita i piše samo server.
alter table public.gls_completions enable row level security;
