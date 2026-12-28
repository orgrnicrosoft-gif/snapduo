-- DuoSnap Supabase Schema
-- Run this entire script once in Supabase Dashboard -> SQL Editor -> New Query.
-- It creates all tables, locks the app to strictly 2 users, sets up RLS policies,
-- enables Realtime updates, and creates the private media bucket.

-- ============================================================
-- 1. PROFILES (Strictly capped at 2 users!)
-- ============================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  display_name text not null,
  avatar_emoji text default '😊',
  avatar_color text default '#FFFC00',
  avatar_url text,
  bio text default '',
  mood_emoji text default '✨',
  mood_label text default 'Chilling',
  ghost_mode boolean default false,
  lat double precision,
  lng double precision,
  location_updated_at timestamptz,
  retention_mode text default 'keep' check (retention_mode in ('view_once', '24h', 'keep')),
  my_eyes_only_pin_hash text,
  sound_enabled boolean default true,
  active_session_id text,
  last_seen_at timestamptz default now(),
  created_at timestamptz default now()
);

-- If you already ran an earlier version of this schema, run this safe migration too:
alter table public.profiles add column if not exists active_session_id text;

-- Enforce strict 2-user limit at the database level
create or replace function public.enforce_two_users()
returns trigger
language plpgsql
security definer
as $$
begin
  if (select count(*) from public.profiles) >= 2 then
    raise exception 'DuoSnap is private and limited to 2 accounts only.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_two_users on public.profiles;
create trigger trg_enforce_two_users
before insert on public.profiles
for each row execute function public.enforce_two_users();

-- ============================================================
-- 2. MESSAGES (Text, Snaps, Voice Notes, Story Replies, Calls)
-- ============================================================
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('text', 'snap_photo', 'snap_video', 'voice', 'story_reply', 'call', 'system')),
  text_content text,
  media_path text,
  media_mime text,
  media_duration integer, -- seconds for voice/video
  snap_timer integer default 5, -- 1-10s or 0 for infinite
  caption text,
  reply_to_id uuid references public.messages(id) on delete set null,
  reaction text,
  saved boolean default false,
  opened_at timestamptz,
  replayed_at timestamptz,
  replay_used boolean default false,
  screenshot_alerted boolean default false,
  expires_at timestamptz,
  deleted_for_all boolean default false,
  created_at timestamptz default now()
);

create index if not exists idx_messages_created_at on public.messages (created_at asc);

-- ============================================================
-- 3. STORIES (24-hour expiring photo/video stories)
-- ============================================================
create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  media_type text not null check (media_type in ('photo', 'video')),
  media_path text not null,
  caption text,
  duration integer default 5,
  viewed_by_partner_at timestamptz,
  reaction text,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz default now()
);

create index if not exists idx_stories_expires_at on public.stories (expires_at desc);

-- ============================================================
-- 4. MEMORIES (Permanent vault + My Eyes Only)
-- ============================================================
create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  media_type text not null check (media_type in ('photo', 'video')),
  media_path text not null,
  caption text,
  favorite boolean default false,
  my_eyes_only boolean default false,
  created_at timestamptz default now()
);

create index if not exists idx_memories_owner on public.memories (owner_id, created_at desc);

-- ============================================================
-- 5. STREAK STATE (Single shared row for the two people)
-- ============================================================
create table if not exists public.streaks (
  id integer primary key default 1 check (id = 1),
  current_streak integer not null default 0,
  longest_streak integer not null default 0,
  total_snaps integer not null default 0,
  last_streak_date date,
  last_snap_by jsonb not null default '{}'::jsonb, -- { "<user_id>": "<iso timestamp>" }
  deadline_at timestamptz,
  restores_left integer not null default 1,
  restore_month text default to_char(now(), 'YYYY-MM'),
  updated_at timestamptz default now()
);

insert into public.streaks (id) values (1)
on conflict (id) do nothing;

-- ============================================================
-- 6. ROW LEVEL SECURITY (RLS)
-- ============================================================
alter table public.profiles enable row level security;
alter table public.messages enable row level security;
alter table public.stories enable row level security;
alter table public.memories enable row level security;
alter table public.streaks enable row level security;

-- Helper: only authenticated DuoSnap members (there are max 2)
-- Profiles: both users can read both profiles, users update only their own
create policy "profiles_select_auth" on public.profiles
  for select to authenticated using (true);
create policy "profiles_insert_self" on public.profiles
  for insert to authenticated with check (auth.uid() = id);
create policy "profiles_update_self" on public.profiles
  for update to authenticated using (auth.uid() = id);

-- Messages: both users can read/send/update messages where they are sender or receiver
create policy "messages_select_duo" on public.messages
  for select to authenticated using (auth.uid() = sender_id or auth.uid() = receiver_id);
create policy "messages_insert_duo" on public.messages
  for insert to authenticated with check (auth.uid() = sender_id);
create policy "messages_update_duo" on public.messages
  for update to authenticated using (auth.uid() = sender_id or auth.uid() = receiver_id);
create policy "messages_delete_duo" on public.messages
  for delete to authenticated using (auth.uid() = sender_id or auth.uid() = receiver_id);

-- Stories: both users can see active stories; author creates/deletes; partner can update viewed/reaction
create policy "stories_select_duo" on public.stories
  for select to authenticated using (true);
create policy "stories_insert_self" on public.stories
  for insert to authenticated with check (auth.uid() = author_id);
create policy "stories_update_duo" on public.stories
  for update to authenticated using (true);
create policy "stories_delete_self" on public.stories
  for delete to authenticated using (auth.uid() = author_id);

-- Memories: private to each owner (users manage their own vault)
create policy "memories_select_own" on public.memories
  for select to authenticated using (auth.uid() = owner_id);
create policy "memories_insert_own" on public.memories
  for insert to authenticated with check (auth.uid() = owner_id);
create policy "memories_update_own" on public.memories
  for update to authenticated using (auth.uid() = owner_id);
create policy "memories_delete_own" on public.memories
  for delete to authenticated using (auth.uid() = owner_id);

-- Streaks: shared single row readable & updatable by both authenticated users
create policy "streaks_select_duo" on public.streaks
  for select to authenticated using (true);
create policy "streaks_update_duo" on public.streaks
  for update to authenticated using (true);

-- ============================================================
-- 7. STORAGE BUCKET (snaps — public read with obscure UUID paths or signed URLs)
-- ============================================================
insert into storage.buckets (id, name, public)
values ('snaps', 'snaps', false)
on conflict (id) do nothing;

create policy "snaps_storage_read" on storage.objects
  for select to authenticated using (bucket_id = 'snaps');
create policy "snaps_storage_insert" on storage.objects
  for insert to authenticated with check (bucket_id = 'snaps');
create policy "snaps_storage_delete" on storage.objects
  for delete to authenticated using (bucket_id = 'snaps');

-- ============================================================
-- 8. REALTIME PUBLICATION
-- ============================================================
alter publication supabase_realtime add table public.profiles;
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.stories;
alter publication supabase_realtime add table public.streaks;
