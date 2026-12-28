-- 1. Create custom schema
create schema if not exists qbm;

-- 2. Grant schema usage & table privileges for Supabase API roles
grant usage on schema qbm to anon, authenticated, service_role;
grant all on all tables in schema qbm to anon, authenticated, service_role;
grant all on all routines in schema qbm to anon, authenticated, service_role;
grant all on all sequences in schema qbm to anon, authenticated, service_role;

alter default privileges for role postgres in schema qbm
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema qbm
  grant all on routines to anon, authenticated, service_role;
alter default privileges for role postgres in schema qbm
  grant all on sequences to anon, authenticated, service_role;

-- 3. Create bookmarks table in qbm schema
create table if not exists qbm.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  url text not null,
  title text not null,
  favicon_url text default '',
  pinned_at timestamptz default null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, url)
);

-- 4. Indexes for fast newest-first and pinned user queries
create index if not exists idx_bookmarks_user_created
  on qbm.bookmarks (user_id, created_at desc);

create index if not exists idx_bookmarks_user_pinned
  on qbm.bookmarks (user_id, pinned_at desc)
  where pinned_at is not null;

-- 5. Auto-update updated_at timestamp
create or replace function qbm.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_bookmarks_updated_at on qbm.bookmarks;
create trigger trg_bookmarks_updated_at
  before update on qbm.bookmarks
  for each row execute function qbm.set_updated_at();

-- 6. Enable Row Level Security (RLS)
alter table qbm.bookmarks enable row level security;

create policy "Users can view own bookmarks"
  on qbm.bookmarks for select
  using (auth.uid() = user_id);

create policy "Users can insert own bookmarks"
  on qbm.bookmarks for insert
  with check (auth.uid() = user_id);

create policy "Users can update own bookmarks"
  on qbm.bookmarks for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete own bookmarks"
  on qbm.bookmarks for delete
  using (auth.uid() = user_id);