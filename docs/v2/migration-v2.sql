-- Physiq 2.0 (2026-12-01). Additive only; v1 keeps working.
alter table public.user_goals
  add column if not exists weight_target_low numeric,
  add column if not exists weight_target_high numeric,
  add column if not exists gym_goal int not null default 3,
  add column if not exists smoke_free_start date;

create table if not exists public.target_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  effective_day date not null,
  calories numeric not null, protein numeric not null, carbs numeric not null, fat numeric not null,
  created_at timestamptz not null default now(),
  unique (user_id, effective_day)
);

create table if not exists public.foods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  brand text,
  state text not null default 'na' check (state in ('raw','cooked','na')),
  source text not null check (source in ('usda','label','manual')),
  fdc_id bigint,
  basis text not null default '100g' check (basis in ('100g','serving')),
  kcal numeric not null, protein numeric not null, carbs numeric not null, fat numeric not null,
  serving_g numeric,
  serving_label text,
  aliases text[] not null default '{}',
  is_default_state boolean not null default true,
  last_qty numeric,
  last_unit text check (last_unit in ('g','serving')),
  use_count int not null default 0,
  last_used_at timestamptz,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists foods_user_idx on public.foods (user_id);

create table if not exists public.food_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  logged_at timestamptz not null default now(),
  meal_id uuid not null,
  food_id uuid references public.foods(id) on delete set null,
  name text not null,
  state text not null default 'na' check (state in ('raw','cooked','na')),
  qty numeric not null,
  unit text not null check (unit in ('g','serving')),
  grams numeric,
  kcal numeric not null, protein numeric not null, carbs numeric not null, fat numeric not null,
  source text not null check (source in ('my_foods','usda','label','estimate','manual')),
  input_kind text check (input_kind in ('text','voice','tap','label_photo','scale_photo','plate_photo','manual')),
  heard text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists food_log_user_day_idx on public.food_log (user_id, day);

create table if not exists public.gym_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table if not exists public.fasts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz
);
create index if not exists fasts_user_idx on public.fasts (user_id, started_at desc);

do $$
declare t text;
begin
  foreach t in array array['target_history','foods','food_log','gym_days','fasts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_own', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t || '_own', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
