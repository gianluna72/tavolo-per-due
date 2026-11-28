-- Tavolo per Due: database condiviso. Incolla tutto in Supabase > SQL Editor > Run.

create table if not exists public.places (
  id text primary key,
  google_id text,
  nome text not null,
  lat double precision,
  lng double precision,
  indirizzo text,
  citta text,
  tipo text,
  cucina text,
  prezzo int,
  telefono text,
  sito text,
  maps_url text,
  google_rating numeric,
  google_count int,
  orari jsonb,
  fonte text,
  stato text not null default 'da_provare' check (stato in ('da_provare','provato')),
  priorita int default 2,
  note text,
  consigliato_da text,
  aggiunto_da text,
  creato_il timestamptz default now(),
  proposto_da text
);

create table if not exists public.valutazioni (
  place_id text references public.places(id) on delete cascade,
  persona text not null,
  cibo int check (cibo between 1 and 5),
  servizio int check (servizio between 1 and 5),
  atmosfera int check (atmosfera between 1 and 5),
  qualita_prezzo int check (qualita_prezzo between 1 and 5),
  commento text,
  torneremmo boolean,
  data_visita date,
  primary key (place_id, persona)
);

create table if not exists public.foto (
  id uuid primary key default gen_random_uuid(),
  place_id text references public.places(id) on delete cascade,
  path text not null,
  persona text,
  creato_il timestamptz default now()
);

-- Solo chi ha fatto l'accesso (voi due) legge e scrive.
alter table public.places enable row level security;
alter table public.valutazioni enable row level security;
alter table public.foto enable row level security;
create policy "coppia places" on public.places for all to authenticated using (true) with check (true);
create policy "coppia valutazioni" on public.valutazioni for all to authenticated using (true) with check (true);
create policy "coppia foto" on public.foto for all to authenticated using (true) with check (true);

-- Aggiornamenti in tempo reale tra i due telefoni.
alter publication supabase_realtime add table public.places, public.valutazioni, public.foto;

-- Cartella privata per le vostre foto.
insert into storage.buckets (id, name, public) values ('foto', 'foto', false) on conflict (id) do nothing;
create policy "coppia foto storage" on storage.objects for all to authenticated
  using (bucket_id = 'foto') with check (bucket_id = 'foto');

-- Aggiornamento 2026-11-28: gioco dei regali (per database creati prima)
alter table public.places add column if not exists proposto_da text;
