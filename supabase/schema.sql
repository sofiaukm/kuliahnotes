-- KuliahNotes database schema
-- Run this in the Supabase SQL editor.
-- Safe to run again: tables use "if not exists" and policies are
-- dropped before being recreated.

create extension if not exists pgcrypto;

-- ================ Tables ================

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  nickname text,
  created_at timestamptz default now()
);

create table if not exists public.lectures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users on delete cascade,
  title text,
  course_code text,
  file_name text,
  file_size bigint,
  created_at timestamptz default now()
);

create table if not exists public.slides (
  id uuid primary key default gen_random_uuid(),
  lecture_id uuid references public.lectures on delete cascade,
  idx int,
  text text,
  has_video bool,
  skip_question bool default false
);

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  slide_id uuid references public.slides on delete cascade,
  prompt text,
  expected_points jsonb,
  common_mistake text
);

create table if not exists public.attempts (
  id uuid primary key default gen_random_uuid(),
  question_id uuid references public.questions on delete cascade,
  user_id uuid references auth.users on delete cascade,
  answer text,
  verdict text,
  feedback text,
  missing jsonb,
  is_review bool default false,
  created_at timestamptz default now()
);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  question_id uuid references public.questions on delete cascade,
  user_id uuid references auth.users on delete cascade,
  step int,
  due_on date
);

-- Timestamped snapshot notes taken while watching a lecture.
-- (Also created manually in Supabase; re-running is safe.)

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid() references auth.users on delete cascade,
  lecture_id uuid references public.lectures on delete cascade,
  slide_id uuid references public.slides on delete cascade,
  t_seconds int,
  text text,
  image text,
  created_at timestamptz default now()
);

-- ================ Indexes ================

-- The tutor's re-explanation is stored on the attempt so the watch page
-- can show it again after a refresh. Safe to run again.

alter table public.attempts add column if not exists explain text;

create index if not exists lectures_user_id_idx on public.lectures (user_id);
create index if not exists slides_lecture_id_idx on public.slides (lecture_id);
create index if not exists questions_slide_id_idx on public.questions (slide_id);
create index if not exists attempts_question_id_idx on public.attempts (question_id);
create index if not exists attempts_user_id_idx on public.attempts (user_id);
create index if not exists reviews_question_id_idx on public.reviews (question_id);
create index if not exists reviews_user_id_idx on public.reviews (user_id);
create index if not exists notes_lecture_id_idx on public.notes (lecture_id);
create index if not exists notes_user_id_idx on public.notes (user_id);

-- One review row per user, question and spaced-repetition step, so the
-- grade route can upsert (onConflict question_id, user_id, step).

create unique index if not exists reviews_user_question_step_key
  on public.reviews (question_id, user_id, step);

-- ================ Row Level Security ================

alter table public.profiles enable row level security;
alter table public.lectures enable row level security;
alter table public.slides enable row level security;
alter table public.questions enable row level security;
alter table public.attempts enable row level security;
alter table public.reviews enable row level security;

-- profiles: own row only

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- lectures: own rows only

drop policy if exists "lectures_select_own" on public.lectures;
create policy "lectures_select_own" on public.lectures
  for select using (auth.uid() = user_id);

drop policy if exists "lectures_insert_own" on public.lectures;
create policy "lectures_insert_own" on public.lectures
  for insert with check (auth.uid() = user_id);

drop policy if exists "lectures_update_own" on public.lectures;
create policy "lectures_update_own" on public.lectures
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "lectures_delete_own" on public.lectures;
create policy "lectures_delete_own" on public.lectures
  for delete using (auth.uid() = user_id);

-- slides: owned through lectures.user_id

drop policy if exists "slides_select_own" on public.slides;
create policy "slides_select_own" on public.slides
  for select using (
    exists (
      select 1 from public.lectures l
      where l.id = slides.lecture_id and l.user_id = auth.uid()
    )
  );

drop policy if exists "slides_insert_own" on public.slides;
create policy "slides_insert_own" on public.slides
  for insert with check (
    exists (
      select 1 from public.lectures l
      where l.id = lecture_id and l.user_id = auth.uid()
    )
  );

drop policy if exists "slides_update_own" on public.slides;
create policy "slides_update_own" on public.slides
  for update using (
    exists (
      select 1 from public.lectures l
      where l.id = slides.lecture_id and l.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.lectures l
      where l.id = lecture_id and l.user_id = auth.uid()
    )
  );

drop policy if exists "slides_delete_own" on public.slides;
create policy "slides_delete_own" on public.slides
  for delete using (
    exists (
      select 1 from public.lectures l
      where l.id = slides.lecture_id and l.user_id = auth.uid()
    )
  );

-- questions: owned through slides -> lectures.user_id
-- Note: the ownership subquery must not select from public.questions,
-- otherwise evaluating the policy recurses into itself (SQLSTATE 42P17,
-- "infinite recursion detected in policy"). The current row is addressed
-- directly as "questions" and joined via slides.

drop policy if exists "questions_select_own" on public.questions;
create policy "questions_select_own" on public.questions
  for select using (
    exists (
      select 1
      from public.slides s
      join public.lectures l on l.id = s.lecture_id
      where s.id = questions.slide_id and l.user_id = auth.uid()
    )
  );

drop policy if exists "questions_insert_own" on public.questions;
create policy "questions_insert_own" on public.questions
  for insert with check (
    exists (
      select 1
      from public.slides s
      join public.lectures l on l.id = s.lecture_id
      where s.id = slide_id and l.user_id = auth.uid()
    )
  );

drop policy if exists "questions_update_own" on public.questions;
create policy "questions_update_own" on public.questions
  for update using (
    exists (
      select 1
      from public.slides s
      join public.lectures l on l.id = s.lecture_id
      where s.id = questions.slide_id and l.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1
      from public.slides s
      join public.lectures l on l.id = s.lecture_id
      where s.id = slide_id and l.user_id = auth.uid()
    )
  );

drop policy if exists "questions_delete_own" on public.questions;
create policy "questions_delete_own" on public.questions
  for delete using (
    exists (
      select 1
      from public.slides s
      join public.lectures l on l.id = s.lecture_id
      where s.id = questions.slide_id and l.user_id = auth.uid()
    )
  );

-- attempts: own rows only

drop policy if exists "attempts_select_own" on public.attempts;
create policy "attempts_select_own" on public.attempts
  for select using (auth.uid() = user_id);

drop policy if exists "attempts_insert_own" on public.attempts;
create policy "attempts_insert_own" on public.attempts
  for insert with check (auth.uid() = user_id);

drop policy if exists "attempts_update_own" on public.attempts;
create policy "attempts_update_own" on public.attempts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "attempts_delete_own" on public.attempts;
create policy "attempts_delete_own" on public.attempts
  for delete using (auth.uid() = user_id);

-- reviews: own rows only

drop policy if exists "reviews_select_own" on public.reviews;
create policy "reviews_select_own" on public.reviews
  for select using (auth.uid() = user_id);

drop policy if exists "reviews_insert_own" on public.reviews;
create policy "reviews_insert_own" on public.reviews
  for insert with check (auth.uid() = user_id);

drop policy if exists "reviews_update_own" on public.reviews;
create policy "reviews_update_own" on public.reviews
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "reviews_delete_own" on public.reviews;
create policy "reviews_delete_own" on public.reviews
  for delete using (auth.uid() = user_id);

-- notes: own rows only

drop policy if exists "notes_select_own" on public.notes;
create policy "notes_select_own" on public.notes
  for select using (auth.uid() = user_id);

drop policy if exists "notes_insert_own" on public.notes;
create policy "notes_insert_own" on public.notes
  for insert with check (auth.uid() = user_id);

drop policy if exists "notes_delete_own" on public.notes;
create policy "notes_delete_own" on public.notes
  for delete using (auth.uid() = user_id);

-- ================ Grants ================

-- RLS policies alone are not enough: the anon/authenticated roles also need
-- table privileges, otherwise inserts fail with "permission denied for
-- table profiles" (SQLSTATE 42501).

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
