--Run once in Supabase SQL Editor on a NEW project.

create extension if not exists pgcrypto;
create table public.teams(id uuid primary key default gen_random_uuid(), name text not null default 'GoldRing Workshop', invite_code text unique not null default encode(gen_random_bytes(12), 'hex'), created_at timestamptz default now());
create table public.profiles(id uuid primary key references auth.users(id) on delete cascade, team_id uuid not null references public.teams(id), full_name text, role text not null default 'member' check(role in ('owner', 'member')), created_at timestamptz default now());

create or replace function public.my_team() returns uuid language sql stable security definer set search_path=public as $$ select team_id from public.profiles where id=auth.uid() $$;
create or replace function public.is_owner() returns boolean language sql stable security definer set search_path=public as $$ select exists(select 1 from public.profiles where id=auth.uid() and role='owner') $$;
create or replace function public.new_user_profile() returns trigger language plpgsql security definer set search_path=public as $$ declare t uuid; c text;

begin
c:=nullif(trim(new.raw_user_meta_data->>'invite_code'),'');
if c is null then
--Only allow creating the first team without an invite code.
if exists(select 1 from public.teams) then raise exception 'Team invitation code is required'; end if;
insert into public.teams default values returning id into t;
insert into public.profiles(id,team_id,full_name, role) values (new.id,t,new.raw_user_meta_data->>'full_name','owner');
else
select id into t from public.teams where invite_code=c;
if t is null then raise exception 'Invalid team invitation code'; end if;
insert into public.profiles(id,team_id, full_name, role) values(new.id,t,new.raw_user_meta_data->>'full_name', 'member');
end if;
return new;
end $$;

create trigger on_auth_user_created after insert on auth.users for each row execute function public.new_user_profile();
create table public.models(id uuid primary key default gen_random_uuid(), team_id uuid not null references public.teams(id), code text not null, name text not null, photo_paths text[] not null default '{}', notes text not null default '', created_at timestamptz default now(), unique(team_id,code));
create table public.makers(id uuid primary key default gen_random_uuid(), team_id uuid not null references public.teams(id), name text not null, phone text not null default '', created_at timestamptz default now());
create table public.orders(id uuid primary key default gen_random_uuid(), team_id uuid not null references public.teams(id), customer text not null, phone text not null default '', received_date date not null, hm_due date not null, invoice_due date not null, grams numeric(12,3), ring_type text not null check(ring_type in ('Gents', 'Ladies')), ring_size text not null default '', engraving text not null, model_id uuid references public.models(id) on delete set null, order_photo_path text not null default '', outsourced boolean not null default false, maker_id uuid references public.makers(id) on delete set null,

buffer_days integer not null default 3, internal_due date, notes text not null default
status text not null default 'active' check(status in ('active', 'completed')),completed_at timestamptz,
archived_month text, received_from_maker boolean not null default false, created_at timestamptz default now());
create index on public.orders (team_id, status,hm_due);
create index on public.orders (team_id,completed_at);
alter table public.teams enable row level security;
alter table public.profiles enable row level security;
alter table public.models enable row level security;
alter table public.makers enable row level security;
alter table public.orders enable row level security;

create policy "Team members see team" on public.teams for select to authenticated using(id=public.my_team());
create policy "Team members see profiles" on public.profiles for select to authenticated using(team_id=public.my_team());
create policy "Team members read models" on public.models for select to authenticated using(team_id=public.my_team());
create policy "Team members insert models" on public.models for insert to authenticated with check(team_id=public.my_team());
create policy "Team members update models" on public.models for update to authenticated using(team_id=public.my_team())

with check(team_id=public.my_team());

create policy "Team members delete models" on public.models for delete to authenticated using(team_id=public.my_team());
create policy "Team members read makers" on public.makers for select to authenticated using(team_id=public.my_team());
create policy "Team members insert makers" on public.makers for insert to authenticated with check(team_id=public.my_team());
create policy "Team members update makers" on public.makers for update to authenticated using(team_id=public.my_team())

with check(team_id=public.my_team());

create policy "Team members delete makers" on public.makers for delete to authenticated using(team_id=public.my_team());
create policy "Team members read orders" on public.orders for select to authenticated using(team_id=public.my_team());
create policy "Team members insert orders" on public.orders for insert to authenticated with check(team_id=public.my_team());
create policy "Team members update orders" on public.orders for update to authenticated using(team_id=public.my_team())

with check(team_id=public.my_team());

create policy "Team members delete orders" on public.orders for delete to authenticated using(team_id=public.my_team());
insert into storage.buckets(id,name, public, file_size_limit,allowed_mime_types) values('ring-models', 'ring-models', false, 5242880, array['image/jpeg']) on conflict(id) do nothing;
create policy "Team photo read" on storage.objects for select to authenticated using(bucket_id='ring-models' and (storage.foldername(name))[1]=public.my_team()::text);
create policy "Team photo upload" on storage.objects for insert torauthenticated with check(bucket_id='ring-models' and (storage.foldername(name))[1]=public.my_team()::text);
create policy "Team photo delete" on storage.objects for delete to authenticated using (bucket_id='ring-models' and (storage.foldername(name))[1]=public.my_team()::text);

--Owner obtains the invitation code using the SQL Editor:
--select invite_code from public.teams;
--For more than one independent workshop, adapt the first-team registration flow before launch.