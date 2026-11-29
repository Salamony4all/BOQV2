-- Catalogue review: products and brands found by auto-matching wait here until a catalogue
-- admin approves them; only approved entries are written into brands / catalog_products.
create table if not exists public.catalog_review_queue (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('new_product', 'new_brand', 'brand_update')),
  brand text not null,
  model text not null default '',
  model_key text generated always as (lower(regexp_replace(brand || ' ' || model, '\s+', ' ', 'g'))) stored,
  budget_tier text not null default 'mid',
  payload jsonb not null,
  source text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- one pending entry per brand + model: finding it again refreshes that entry
create unique index if not exists catalog_review_queue_pending_key on public.catalog_review_queue (model_key) where status = 'pending';
create index if not exists catalog_review_queue_status_created on public.catalog_review_queue (status, created_at desc);
alter table public.catalog_review_queue enable row level security;
revoke all on public.catalog_review_queue from anon, authenticated;

-- Who may approve, delete or scrape catalogue entries.
create table if not exists public.catalog_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.catalog_admins enable row level security;
revoke all on public.catalog_admins from anon, authenticated;
