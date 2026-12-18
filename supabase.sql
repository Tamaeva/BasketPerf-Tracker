-- BasketPerf : base de données, règles d'accès et espace de stockage.
-- À coller dans Supabase > SQL Editor, puis « Run ». Peut être relancé sans perte.
--
-- Deux comptes au maximum ont accès aux données : un entraîneur et un joueur.
--   entraîneur : tous les programmes, exercices, démonstrations, objectifs, commentaires
--   joueur     : ses résultats, ses vidéos, son agenda, ses propres programmes et les exercices qu'il s'ajoute
-- « Exercice fait » est calculé ici (entry_rules), jamais par le téléphone.

-- ---------- tables ----------
create table if not exists public.profiles (
  role    text primary key check (role in ('coach', 'player')),
  user_id uuid not null unique default auth.uid() references auth.users on delete cascade,
  name    text not null check (char_length(name) between 1 and 60)
);

create table if not exists public.programs (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 80),
  note        text not null default '',
  -- jours fixes    : [{"from":"2026-01-05","to":null,"days":[1,3,5]}] ; 0 = dimanche
  -- jours au choix : [{"from":"2026-01-05","to":null,"days":[],"per_week":3}] ; placés par le joueur (sessions)
  schedule    jsonb not null default '[]',
  archived_on date,
  created_at  timestamptz not null default now()
);

create table if not exists public.exercises (
  id             uuid primary key default gen_random_uuid(),
  program_id     uuid not null references public.programs on delete cascade,
  position       integer not null default 0,
  name           text not null check (char_length(name) between 1 and 80),
  type           text not null check (type in ('panier', 'dribble', 'autre')),
  -- panier  : {"x":0.5,"y":0.4,"shots":50,"move":"Lay-up","hand":"G"} ; shots vide = autant de lancers que le joueur veut
  -- dribble : aller-retour {"distance":"...","sequence":["G","D"],"out":4,"back":4}
  --           sur place ou parcours {"mode":"surplace","move":"Entre les jambes","hand":"A","balls":2,"amount":30,"unit":"s"}
  -- passe, pieds (jeu de pieds), defense, rebond, autre :
  --           {"measure":"count","shots":20,"move":"À terre","hand":"D"} : réussis sur tentés, comme un panier
  --           {"label":"Footing","amount":20,"unit":"min"} : quantité ; amount vide = case à cocher
  -- move : geste ; hand : D (droite), G (gauche), A (en alternant), vide si sans importance
  details        jsonb not null default '{}',
  note           text not null default '',
  video_required boolean not null default false,
  goal_text      text not null default '',
  goal_pct       integer check (goal_pct between 1 and 100),
  goal_deadline  date,
  from_day       date not null default current_date,
  until_day      date,
  created_at     timestamptz not null default now()
);
create index if not exists exercises_program on public.exercises (program_id);

-- Démonstration de l'entraîneur : une vidéo envoyée OU une vidéo YouTube (ajoutée après la première version)
alter table public.exercises add column if not exists demo_path    text;
alter table public.exercises add column if not exists demo_size    bigint not null default 0;
alter table public.exercises add column if not exists demo_youtube text;                        -- identifiant, pas le lien
alter table public.exercises add column if not exists demo_start   integer not null default 0;  -- début, en secondes
alter table public.exercises drop constraint if exists one_demo;
alter table public.exercises add constraint one_demo check (demo_path is null or demo_youtube is null);
alter table public.exercises drop constraint if exists demo_format;
alter table public.exercises add constraint demo_format check (
  (demo_path is null or demo_path like 'demos/%') and
  (demo_youtube is null or demo_youtube ~ '^[A-Za-z0-9_-]{11}$') and demo_start >= 0);

-- Programme créé par le joueur pour lui-même (owner = 'player') : l'entraîneur le voit, peut le modifier, et il est prévenu.
-- owner est fixé par la base (program_owner), jamais par le téléphone.
alter table public.programs add column if not exists owner text not null default 'coach';
alter table public.programs drop constraint if exists program_owner;
alter table public.programs add constraint program_owner check (owner in ('coach', 'player'));

-- Exercice ajouté par le joueur à une de ses journées : sans programme, un seul jour.
-- source_id : l'exercice de l'entraîneur repris (voir library), vide si le joueur l'a inventé.
alter table public.exercises alter column program_id drop not null;
alter table public.exercises add column if not exists source_id uuid;
alter table public.exercises drop constraint if exists one_day_extra;
alter table public.exercises add constraint one_day_extra check (program_id is not null or (until_day is not null and until_day = from_day));

-- Tous les exercices donnés par l'entraîneur. La liste reste entière : un exercice ou un programme supprimé n'en sort pas.
-- catégories ajoutées après la première version
alter table public.exercises drop constraint if exists exercises_type_check;
alter table public.exercises add constraint exercises_type_check check (type in ('panier', 'dribble', 'passe', 'pieds', 'defense', 'rebond', 'autre'));

create table if not exists public.library (
  exercise_id  uuid primary key,
  program_id   uuid not null,
  program_name text not null,
  exercise     jsonb not null,
  created_at   timestamptz not null default now()
);

create table if not exists public.entries (
  exercise_id uuid not null references public.exercises on delete cascade,
  day         date not null,
  made        integer not null default 0 check (made >= 0),
  attempts    integer not null default 0 check (attempts between 0 and 10000),
  reps_out    integer not null default 0 check (reps_out between 0 and 10000),
  reps_back   integer not null default 0 check (reps_back between 0 and 10000),
  amount      numeric not null default 0 check (amount between 0 and 1000000),
  checked     boolean not null default false,
  video_path  text,
  video_size  bigint not null default 0,
  video_at    timestamptz,
  done        boolean not null default false,
  updated_at  timestamptz not null default now(),
  primary key (exercise_id, day),
  constraint made_within_attempts check (made <= attempts)
);
create index if not exists entries_updated on public.entries (updated_at);

create table if not exists public.comments (
  id          uuid primary key default gen_random_uuid(),
  exercise_id uuid not null,
  day         date not null,
  body        text not null default '' check (char_length(body) <= 2000),
  audio_path  text,
  created_at  timestamptz not null default now(),
  foreign key (exercise_id, day) references public.entries on delete cascade,
  constraint not_empty check (body <> '' or audio_path is not null)
);
create index if not exists comments_entry on public.comments (exercise_id, day);

create table if not exists public.goals (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 120),
  note        text not null default '',
  deadline    date,
  achieved_on date,
  created_at  timestamptz not null default now()
);

-- planning du joueur : les jours qu'il choisit pour les programmes sans jours fixes
create table if not exists public.sessions (
  program_id uuid not null references public.programs on delete cascade,
  day        date not null,
  primary key (program_id, day)
);

-- Heure des séances dans l'agenda, choisie par le joueur. Sans heure choisie : 18 h, pendant 1 h.
-- program_id vide = exercices que le joueur s'ajoute. usual : heure habituelle à partir de day, pour les jours sans heure à eux.
create table if not exists public.times (
  program_id uuid references public.programs on delete cascade,
  day        date not null,
  usual      boolean not null default false,
  hour       time not null,
  minutes    integer not null check (minutes between 15 and 720),
  constraint one_time unique nulls not distinct (program_id, day, usual),
  constraint same_day check (extract(epoch from hour) / 60 + minutes <= 1440)
);

-- Lien secret de l'agenda, le même pour le joueur et l'entraîneur (voir calendar_events). zone : fuseau horaire des heures.
create table if not exists public.calendar (
  token      uuid primary key default gen_random_uuid(),
  zone       text not null default 'Europe/Paris',
  created_at timestamptz not null default now()
);

-- ---------- fonctions ----------
create or replace function public.my_role() returns text
language sql stable security definer set search_path = ''
as $$ select role from public.profiles where user_id = auth.uid() $$;
revoke all on function public.my_role() from public, anon;
grant execute on function public.my_role() to authenticated;

create or replace function public.entry_rules() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare ex public.exercises; d jsonb; reached boolean;
begin
  if tg_op = 'UPDATE' and public.my_role() = 'coach' then
    -- l'entraîneur peut seulement effacer une vidéo : le résultat du joueur ne bouge pas
    if new.video_path is not null then new := old; return new; end if;
    new := old;
    new.video_path := null; new.video_size := 0; new.updated_at := now();
    return new;
  end if;

  if new.video_path is null then new.video_at := null; new.video_size := 0;
  elsif tg_op = 'INSERT' or old.video_path is distinct from new.video_path then new.video_at := now();
  else new.video_at := old.video_at;
  end if;
  -- vidéo effacée par l'entraîneur pour faire de la place : elle reste comptée
  if tg_op = 'UPDATE' and old.video_path is null and old.video_at is not null and new.video_path is null then
    new.video_at := old.video_at;
  end if;

  select * into ex from public.exercises where id = new.exercise_id;
  d := ex.details;
  reached := case
    -- réussis sur tentés. Nombre imposé : l'application bloque au-delà. Sans nombre, le joueur indique qu'il a fini.
    when ex.type = 'panier' or d->>'measure' = 'count' then new.attempts > 0 and case when (d->>'shots') is null then new.checked
                                                 else new.attempts >= (d->>'shots')::int end
    when ex.type = 'dribble' and coalesce(d->>'mode', 'trajet') = 'trajet' then new.reps_out >= coalesce((d->>'out')::int, 0)
                    and new.reps_back >= coalesce((d->>'back')::int, 0)
    else case when (d->>'amount') is null then new.checked
              else new.amount >= (d->>'amount')::numeric end
  end;
  new.done := coalesce(reached, false) and (not coalesce(ex.video_required, false) or new.video_at is not null);
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.entry_rules() from public, anon, authenticated;

drop trigger if exists entry_rules on public.entries;
create trigger entry_rules before insert or update on public.entries
  for each row execute function public.entry_rules();

-- la liste se remplit toute seule, et suit les corrections de l'entraîneur
create or replace function public.keep_exercise() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.library (exercise_id, program_id, program_name, exercise)
  select new.id, p.id, p.name, jsonb_build_object('name', new.name, 'type', new.type, 'details', new.details, 'note', new.note, 'video_required', new.video_required,
    'goal_text', new.goal_text, 'goal_pct', new.goal_pct, 'demo_youtube', new.demo_youtube, 'demo_start', new.demo_start)
  from public.programs p where p.id = new.program_id and p.owner = 'coach'
  on conflict (exercise_id) do update set exercise = excluded.exercise;
  return null;
end $$;
create or replace function public.keep_program_name() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.library set program_name = new.name where program_id = new.id;
  return null;
end $$;
create or replace function public.program_owner() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.owner := case when tg_op = 'UPDATE' then old.owner else coalesce(public.my_role(), new.owner) end;
  return new;
end $$;
revoke all on function public.keep_exercise(), public.keep_program_name(), public.program_owner() from public, anon, authenticated;
drop trigger if exists program_owner on public.programs;
create trigger program_owner before insert or update on public.programs
  for each row execute function public.program_owner();
drop trigger if exists keep_exercise on public.exercises;
create trigger keep_exercise after insert or update on public.exercises
  for each row when (new.program_id is not null) execute function public.keep_exercise();
drop trigger if exists keep_program_name on public.programs;
create trigger keep_program_name after update of name on public.programs
  for each row execute function public.keep_program_name();
-- exercices créés avant l'arrivée de cette liste
update public.exercises x set name = x.name where x.program_id is not null and not exists (select 1 from public.library l where l.exercise_id = x.id);

-- Notifications, application Android fermée : chaque téléphone garde un jeton secret. Il donne seulement
-- au joueur la date du dernier commentaire, à l'entraîneur la date du dernier exercice ajouté et le bilan chiffré d'une journée.
create table if not exists public.watchers (
  token      uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
drop function if exists public.watch_comments(); -- noms d'une version précédente
drop function if exists public.unwatch_comments(uuid);

create or replace function public.start_watch() returns uuid
language plpgsql security definer set search_path = ''
as $$
declare t uuid;
begin
  if public.my_role() is null then raise exception 'accès refusé' using errcode = '42501'; end if;
  -- cinq appareils au plus par personne : les plus anciens jetons ne marchent plus
  delete from public.watchers where user_id = auth.uid() and token not in
    (select w.token from public.watchers w where w.user_id = auth.uid() order by w.created_at desc limit 4);
  insert into public.watchers (user_id) values (auth.uid()) returning token into t;
  return t;
end $$;
create or replace function public.stop_watch(watcher uuid) returns void
language sql security definer set search_path = ''
as $$ delete from public.watchers where token = watcher and user_id = auth.uid() $$;

-- joueur : date du dernier commentaire en millisecondes, 0 s'il n'y en a pas, rien si le jeton est inconnu
create or replace function public.last_comment(watcher uuid) returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce((select floor(extract(epoch from max(c.created_at)) * 1000) from public.comments c), 0)::bigint
  from public.watchers w join public.profiles p on p.user_id = w.user_id and p.role = 'player' where w.token = watcher
$$;

-- entraîneur : date du dernier exercice ajouté ou programme créé par le joueur, même principe
create or replace function public.last_extra(watcher uuid) returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(floor(extract(epoch from greatest(
    (select max(x.created_at) from public.exercises x where x.program_id is null),
    (select max(g.created_at) from public.programs g where g.owner = 'player'))) * 1000), 0)::bigint
  from public.watchers w join public.profiles p on p.user_id = w.user_id and p.role = 'coach' where w.token = watcher
$$;

-- entraîneur : {"planned": exercices prévus ce jour-là, "done": faits, "unplaced": séances de la semaine jamais placées}
-- Les exercices ajoutés par le joueur n'y comptent pas. Même calcul que dayReport dans stats.js. Rien si le jeton est inconnu.
create or replace function public.day_report(watcher uuid, on_day date) returns jsonb
language sql stable security definer set search_path = ''
as $$
  with steps as (
    select p.id, (s->>'from')::date as first, coalesce((s->>'to')::date, 'infinity') as last, s->'days' as days, (s->>'per_week')::int as per_week
    from public.programs p cross join lateral jsonb_array_elements(p.schedule) s
  ), items as (
    select coalesce(n.done, false) as done
    from public.exercises x left join public.entries n on n.exercise_id = x.id and n.day = on_day
    where x.program_id is not null and (n.day is not null or (on_day >= x.from_day and (x.until_day is null or on_day <= x.until_day) and exists (
      select 1 from steps t where t.id = x.program_id and on_day between t.first and t.last and (
        t.days @> to_jsonb(extract(dow from on_day)::int)
        or (t.per_week is not null and exists (select 1 from public.sessions z where z.program_id = t.id and z.day = on_day))))))
  ), free_days as ( -- jours de la semaine où un programme « au choix » pouvait être placé
    select t.id, g.d, t.per_week, exists (select 1 from public.sessions z where z.program_id = t.id and z.day = g.d) as placed
    from steps t cross join lateral (select date_trunc('week', on_day::timestamp)::date + i as d from generate_series(0, 6) i) g
    where t.per_week is not null and g.d between t.first and t.last and exists (select 1 from public.exercises x
      where x.program_id = t.id and g.d >= x.from_day and (x.until_day is null or g.d <= x.until_day))
  ), weeks as (
    select greatest(0, least(count(*), (array_agg(per_week order by d desc))[1]) - count(*) filter (where placed)) as missing
    from free_days group by id having max(d) = on_day
  )
  select jsonb_build_object('planned', (select count(*) from items), 'done', (select count(*) from items where done),
    'unplaced', (select coalesce(sum(missing), 0) from weeks))
  from public.watchers w join public.profiles p on p.user_id = w.user_id and p.role = 'coach' where w.token = watcher
$$;
-- Agenda (Google Agenda...) : donne le lien secret commun, en crée un s'il n'y en a pas. renew : nouveau lien, l'ancien ne marche plus.
create or replace function public.calendar_link(zone text, renew boolean default false) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare t uuid; z text := calendar_link.zone;
begin
  if public.my_role() is null then raise exception 'accès refusé' using errcode = '42501'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = z) then z := 'Europe/Paris'; end if;
  if renew then delete from public.calendar where true; end if;
  update public.calendar c set zone = z where true returning c.token into t;
  if t is null then insert into public.calendar (zone) values (z) returning token into t; end if;
  return t;
end $$;

-- Séances de 60 jours en arrière à 180 jours en avant, pour la fonction « calendar » (supabase/functions/calendar).
-- Une séance = un programme ou les exercices ajoutés par le joueur, un jour donné. Même calcul que agendaDay dans stats.js.
-- Heures en UTC. Rien si le lien est inconnu.
create or replace function public.calendar_events(link uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  with cal as (
    select c.zone, (now() at time zone c.zone)::date as today from public.calendar c where c.token = link
  ), days as (
    select c.today + i as d from cal c cross join generate_series(-60, 180) i
  ), steps as (
    select p.id, (s->>'from')::date as first, coalesce((s->>'to')::date, 'infinity') as last, s->'days' as days, (s->>'per_week')::int as per_week
    from public.programs p cross join lateral jsonb_array_elements(p.schedule) s
  ), items as (
    select x.program_id, g.d, x.name, x.position, x.id, coalesce(n.done, false) as done
    from public.exercises x cross join days g left join public.entries n on n.exercise_id = x.id and n.day = g.d
    where n.day is not null or (g.d >= x.from_day and (x.until_day is null or g.d <= x.until_day) and (x.program_id is null or exists (
      select 1 from steps t where t.id = x.program_id and g.d between t.first and t.last and (
        t.days @> to_jsonb(extract(dow from g.d)::int)
        or (t.per_week is not null and exists (select 1 from public.sessions z where z.program_id = t.id and z.day = g.d))))))
  ), events as (
    select i.program_id, i.d, jsonb_agg(jsonb_build_object('name', i.name, 'done', i.done) order by i.position, i.id) as exercises
    from items i group by i.program_id, i.d
  ), timed as (
    select e.*, coalesce(p.name, 'Exercices ajoutés') as title, h.hour, h.minutes, (e.d + h.hour)::timestamp as starts
    from events e left join public.programs p on p.id = e.program_id
    cross join lateral (
      select z.hour, z.minutes from (
        select t.hour, t.minutes, case when t.usual then 1 else 0 end as rank, t.day from public.times t
        where t.program_id is not distinct from e.program_id and (t.day = e.d or (t.usual and t.day <= e.d))
        union all select time '18:00', 60, 2, null) z
      order by z.rank, z.day desc limit 1) h
  )
  select jsonb_build_object('zone', c.zone, 'events', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', coalesce(e.program_id::text, 'extra') || '-' || to_char(e.d, 'YYYYMMDD'),
      'day', e.d, 'title', e.title, 'hour', to_char(e.hour, 'HH24:MI'), 'minutes', e.minutes,
      'start', to_char((e.starts at time zone c.zone) at time zone 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'),
      'end', to_char(((e.starts + make_interval(mins => e.minutes)) at time zone c.zone) at time zone 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'),
      'exercises', e.exercises) order by e.starts, e.title)
    from timed e), '[]'))
  from cal c
$$;

revoke all on function public.start_watch(), public.stop_watch(uuid), public.last_comment(uuid), public.last_extra(uuid), public.day_report(uuid, date),
  public.calendar_link(text, boolean), public.calendar_events(uuid) from public, anon, authenticated;
grant execute on function public.start_watch(), public.stop_watch(uuid), public.calendar_link(text, boolean) to authenticated;
grant execute on function public.last_comment(uuid), public.last_extra(uuid), public.day_report(uuid, date), public.calendar_events(uuid) to anon, authenticated;

-- ---------- droits ----------
alter table public.profiles  enable row level security;
alter table public.programs  enable row level security;
alter table public.exercises enable row level security;
alter table public.entries   enable row level security;
alter table public.comments  enable row level security;
alter table public.goals     enable row level security;
alter table public.sessions  enable row level security;
alter table public.library   enable row level security; -- remplie par keep_exercise
alter table public.watchers  enable row level security; -- aucun accès direct
alter table public.times     enable row level security;
alter table public.calendar  enable row level security; -- aucun accès direct

revoke all on public.profiles, public.programs, public.exercises, public.entries, public.comments, public.goals, public.sessions, public.library, public.watchers,
  public.times, public.calendar from anon, authenticated;
grant select, insert on public.profiles to authenticated;
grant update (name) on public.profiles to authenticated;
grant select, insert, update, delete on public.programs, public.exercises, public.goals to authenticated;
grant select, insert, update on public.entries to authenticated;
grant select on public.library to authenticated;
grant select, insert, delete on public.comments, public.sessions to authenticated;
grant select, insert, update, delete on public.times to authenticated;

drop policy if exists "lire" on public.profiles;
create policy "lire" on public.profiles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.my_role()) is not null);
drop policy if exists "choisir son profil" on public.profiles;
create policy "choisir son profil" on public.profiles for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists "changer son nom" on public.profiles;
create policy "changer son nom" on public.profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

do $$
declare t text;
begin
  foreach t in array array['programs', 'exercises', 'entries', 'comments', 'goals', 'sessions', 'library', 'times'] loop
    execute format('drop policy if exists "lire" on public.%I', t);
    execute format('create policy "lire" on public.%I for select to authenticated using ((select public.my_role()) is not null)', t);
  end loop;
  foreach t in array array['programs', 'comments', 'goals'] loop
    execute format('drop policy if exists "entraîneur" on public.%I', t);
    execute format('create policy "entraîneur" on public.%I for all to authenticated using ((select public.my_role()) = ''coach'') with check ((select public.my_role()) = ''coach'')', t);
  end loop;
end $$;

drop policy if exists "entraîneur" on public.exercises;
create policy "entraîneur" on public.exercises for all to authenticated
  using ((select public.my_role()) = 'coach' and program_id is not null) with check ((select public.my_role()) = 'coach' and program_id is not null);
drop policy if exists "joueur s'ajoute un exercice" on public.exercises;
create policy "joueur s'ajoute un exercice" on public.exercises for insert to authenticated
  with check ((select public.my_role()) = 'player' and program_id is null and demo_path is null);
drop policy if exists "joueur retire son exercice" on public.exercises; -- tant qu'il n'a rien noté
create policy "joueur retire son exercice" on public.exercises for delete to authenticated
  using ((select public.my_role()) = 'player' and program_id is null and not exists (select 1 from public.entries n where n.exercise_id = exercises.id));

drop policy if exists "joueur gère ses programmes" on public.programs;
create policy "joueur gère ses programmes" on public.programs for all to authenticated
  using ((select public.my_role()) = 'player' and owner = 'player') with check ((select public.my_role()) = 'player' and owner = 'player');
-- exercices des programmes du joueur ; il n'envoie pas de vidéo de démonstration, mais garde celle de l'entraîneur
create or replace function public.demo_of(exercise uuid) returns text
language sql stable security definer set search_path = ''
as $$ select x.demo_path from public.exercises x where x.id = exercise $$;
revoke all on function public.demo_of(uuid) from public, anon;
grant execute on function public.demo_of(uuid) to authenticated;
drop policy if exists "joueur crée dans ses programmes" on public.exercises;
create policy "joueur crée dans ses programmes" on public.exercises for insert to authenticated
  with check ((select public.my_role()) = 'player' and demo_path is null and program_id in (select g.id from public.programs g where g.owner = 'player'));
drop policy if exists "joueur modifie dans ses programmes" on public.exercises;
create policy "joueur modifie dans ses programmes" on public.exercises for update to authenticated
  using ((select public.my_role()) = 'player' and program_id in (select g.id from public.programs g where g.owner = 'player'))
  with check ((select public.my_role()) = 'player' and program_id in (select g.id from public.programs g where g.owner = 'player')
    and (demo_path is null or demo_path = (select public.demo_of(id))));
drop policy if exists "joueur supprime dans ses programmes" on public.exercises;
create policy "joueur supprime dans ses programmes" on public.exercises for delete to authenticated
  using ((select public.my_role()) = 'player' and program_id in (select g.id from public.programs g where g.owner = 'player'));

drop policy if exists "joueur ajoute" on public.entries;
create policy "joueur ajoute" on public.entries for insert to authenticated
  with check ((select public.my_role()) = 'player');
drop policy if exists "modifier" on public.entries; -- limité pour l'entraîneur par entry_rules
create policy "modifier" on public.entries for update to authenticated
  using ((select public.my_role()) is not null) with check ((select public.my_role()) is not null);

drop policy if exists "joueur planifie" on public.sessions;
create policy "joueur planifie" on public.sessions for all to authenticated
  using ((select public.my_role()) = 'player') with check ((select public.my_role()) = 'player');
drop policy if exists "joueur choisit l'heure" on public.times;
create policy "joueur choisit l'heure" on public.times for all to authenticated
  using ((select public.my_role()) = 'player') with check ((select public.my_role()) = 'player');

-- ---------- vidéos et messages audio (privés, 50 Mo par fichier) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 52428800, array['video/*', 'audio/*'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "basketperf lire" on storage.objects;
create policy "basketperf lire" on storage.objects for select to authenticated
  using (bucket_id = 'media' and (select public.my_role()) is not null);
drop policy if exists "basketperf envoyer" on storage.objects;
create policy "basketperf envoyer" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (
    ((select public.my_role()) = 'player' and name like 'videos/%') or
    ((select public.my_role()) = 'coach' and (name like 'audios/%' or name like 'demos/%'))));
drop policy if exists "basketperf supprimer" on storage.objects;
create policy "basketperf supprimer" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (
    (select public.my_role()) = 'coach' or
    ((select public.my_role()) = 'player' and name like 'videos/%')));
