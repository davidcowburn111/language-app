-- language-app schema: spaces (private circles and open projects), members and roles, invites,
-- entries with recordings, review of contributions, shared goals, study settings and progress.
-- Applied to project unjpjrbbjfnqnquzfvyy. Row-level security decides who sees and changes what;
-- supabase/tests/rls.sql checks it.

create extension if not exists pgcrypto with schema extensions;

-- Helper functions live in a schema the API doesn't expose.
create schema if not exists private;
grant usage on schema private to anon, authenticated, supabase_auth_admin;

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 80),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "profiles: read own" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "profiles: update own" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
grant select, update (display_name) on public.profiles to authenticated;

create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), ''), 80));
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------- spaces ("languages")
create table public.languages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  visibility text not null check (visibility in ('private', 'open')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  variant text not null default '' check (char_length(variant) <= 120),
  region text not null default '' check (char_length(region) <= 120),
  explain_in text not null default 'English' check (char_length(btrim(explain_in)) between 1 and 40),
  description text not null default '' check (char_length(description) <= 2000),
  license text not null default 'CC BY-SA 4.0' check (char_length(license) <= 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index languages_owner_idx on public.languages (owner_id);
create index languages_open_idx on public.languages (visibility) where visibility = 'open';

create table public.members (
  language_id uuid not null references public.languages (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('teacher', 'student', 'maintainer', 'trusted', 'contributor')),
  joined_at timestamptz not null default now(),
  primary key (language_id, user_id)
);
create index members_user_idx on public.members (user_id);

-- Role checks used by the policies (security definer so they can read members without recursion).
create function private.is_member(lang uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.members m where m.language_id = lang and m.user_id = (select auth.uid()));
$$;

-- Teachers (private circles) and maintainers (open projects): review, edit anything, manage members.
create function private.can_manage(lang uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.members m where m.language_id = lang and m.user_id = (select auth.uid()) and m.role in ('teacher', 'maintainer'));
$$;

-- Additions go live without review.
create function private.can_publish(lang uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.members m where m.language_id = lang and m.user_id = (select auth.uid()) and m.role in ('teacher', 'maintainer', 'trusted'));
$$;

-- May add entries at all (students can't).
create function private.can_add(lang uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.members m where m.language_id = lang and m.user_id = (select auth.uid()) and m.role in ('teacher', 'maintainer', 'trusted', 'contributor'));
$$;

create function private.is_open(lang uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.languages l where l.id = lang and l.visibility = 'open');
$$;

create function private.try_uuid(t text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return t::uuid;
exception when others then
  return null;
end;
$$;

grant execute on all functions in schema private to anon, authenticated;

-- Roles must fit the kind of space.
create function private.check_member_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v text;
begin
  select l.visibility into v from public.languages l where l.id = new.language_id;
  if (v = 'private' and new.role not in ('teacher', 'student')) or (v = 'open' and new.role not in ('maintainer', 'trusted', 'contributor')) then
    raise exception 'role % does not fit a % space', new.role, v;
  end if;
  return new;
end;
$$;
create trigger members_check_role before insert or update on public.members for each row execute function private.check_member_role();

-- The creator becomes teacher (private) or maintainer (open).
create function private.add_creator()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.members (language_id, user_id, role)
  values (new.id, new.owner_id, case when new.visibility = 'private' then 'teacher' else 'maintainer' end);
  return new;
end;
$$;
create trigger languages_add_creator after insert on public.languages for each row execute function private.add_creator();

-- A private circle never becomes public (and vice versa), and the owner never changes.
create function private.guard_language_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.visibility <> old.visibility then raise exception 'a space''s visibility cannot change'; end if;
  if new.owner_id <> old.owner_id then raise exception 'the owner cannot change'; end if;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end;
$$;
create trigger languages_guard_update before update on public.languages for each row execute function private.guard_language_update();

alter table public.languages enable row level security;
create policy "languages: read open or own spaces" on public.languages for select to anon, authenticated
  using (visibility = 'open' or owner_id = (select auth.uid()) or (select private.is_member(id)));
create policy "languages: create" on public.languages for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "languages: teachers and maintainers edit" on public.languages for update to authenticated
  using ((select private.can_manage(id))) with check ((select private.can_manage(id)));
create policy "languages: owner deletes" on public.languages for delete to authenticated
  using (owner_id = (select auth.uid()));
grant select on public.languages to anon, authenticated;
grant insert (visibility, name, variant, region, explain_in, description), update (name, variant, region, explain_in, description), delete on public.languages to authenticated;

alter table public.members enable row level security;
create policy "members: members see each other" on public.members for select to authenticated
  using ((select private.is_member(language_id)));
-- Anyone but the owner can leave. Joining, role changes and removals go through the functions below.
create policy "members: leave" on public.members for delete to authenticated
  using (user_id = (select auth.uid()) and not exists (select 1 from public.languages l where l.id = language_id and l.owner_id = (select auth.uid())));
grant select, delete on public.members to authenticated;

-- Member list with names (members only).
create function public.space_members(space_id uuid)
returns table (user_id uuid, role text, display_name text, joined_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, m.role, coalesce(p.display_name, ''), m.joined_at
  from public.members m left join public.profiles p on p.id = m.user_id
  where m.language_id = space_id
    and exists (select 1 from public.members me where me.language_id = space_id and me.user_id = (select auth.uid()))
  order by case m.role when 'teacher' then 0 when 'maintainer' then 0 when 'trusted' then 1 else 2 end, m.joined_at;
$$;

-- Join an open project (as a contributor).
create function public.join_open(space_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'not signed in'; end if;
  if not exists (select 1 from public.languages l where l.id = space_id and l.visibility = 'open') then
    raise exception 'not an open project';
  end if;
  insert into public.members (language_id, user_id, role) values (space_id, (select auth.uid()), 'contributor')
  on conflict do nothing;
end;
$$;

-- Change someone's role. Teachers/maintainers manage students and contributors; only the owner can
-- change or appoint teachers and maintainers. The owner's own role never changes.
create function public.set_member_role(space_id uuid, member_id uuid, new_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
  old_role text;
  me uuid := (select auth.uid());
begin
  select l.owner_id into owner from public.languages l where l.id = space_id;
  select m.role into old_role from public.members m where m.language_id = space_id and m.user_id = member_id;
  if owner is null or old_role is null then raise exception 'no such member'; end if;
  if not private.can_manage(space_id) then raise exception 'not allowed'; end if;
  if member_id = owner then raise exception 'the owner''s role cannot change'; end if;
  if (old_role in ('teacher', 'maintainer') or new_role in ('teacher', 'maintainer')) and me <> owner then
    raise exception 'only the owner can appoint or change teachers and maintainers';
  end if;
  update public.members set role = new_role where language_id = space_id and user_id = member_id;
end;
$$;

create function public.remove_member(space_id uuid, member_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
  old_role text;
  me uuid := (select auth.uid());
begin
  select l.owner_id into owner from public.languages l where l.id = space_id;
  select m.role into old_role from public.members m where m.language_id = space_id and m.user_id = member_id;
  if owner is null or old_role is null then raise exception 'no such member'; end if;
  if member_id = owner then raise exception 'the owner cannot be removed'; end if;
  if member_id <> me then
    if not private.can_manage(space_id) then raise exception 'not allowed'; end if;
    if old_role in ('teacher', 'maintainer') and me <> owner then raise exception 'only the owner can remove teachers and maintainers'; end if;
  end if;
  delete from public.members where language_id = space_id and user_id = member_id;
end;
$$;

-- ---------------------------------------------------------------- invites (private circles)
create table public.invites (
  code text primary key check (code ~ '^[A-HJKMNP-Z2-9]{8}$'),
  language_id uuid not null references public.languages (id) on delete cascade,
  role text not null check (role in ('teacher', 'student')),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '14 days',
  revoked boolean not null default false,
  uses integer not null default 0,
  max_uses integer not null default 20,
  created_at timestamptz not null default now()
);
create index invites_language_idx on public.invites (language_id);
alter table public.invites enable row level security;
create policy "invites: teachers see" on public.invites for select to authenticated using ((select private.can_manage(language_id)));
create policy "invites: teachers revoke" on public.invites for update to authenticated
  using ((select private.can_manage(language_id))) with check ((select private.can_manage(language_id)));
grant select, update (revoked) on public.invites to authenticated;

create function public.create_invite(space_id uuid, invite_role text)
returns public.invites
language plpgsql
security definer
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  c text;
  b bytea;
  inv public.invites;
  vis text;
  owner uuid;
begin
  select l.visibility, l.owner_id into vis, owner from public.languages l where l.id = space_id;
  if vis is distinct from 'private' then raise exception 'invites are for private circles'; end if;
  if not private.can_manage(space_id) then raise exception 'only teachers can invite'; end if;
  if invite_role not in ('teacher', 'student') then raise exception 'bad role'; end if;
  if invite_role = 'teacher' and owner <> (select auth.uid()) then raise exception 'only the owner can invite teachers'; end if;
  loop
    b := extensions.gen_random_bytes(8);
    c := '';
    for i in 0..7 loop
      c := c || substr(alphabet, (get_byte(b, i) % 31) + 1, 1);
    end loop;
    begin
      insert into public.invites (code, language_id, role, created_by) values (c, space_id, invite_role, (select auth.uid())) returning * into inv;
      return inv;
    exception when unique_violation then
      -- try another code
    end;
  end loop;
end;
$$;

-- What an invite is for, so the join screen can say "Join Aaji's Malvani Konkani as a student?".
create function public.invite_info(invite_code text)
returns table (language_id uuid, name text, variant text, role text, invited_by text, valid boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select i.language_id, l.name, l.variant, i.role, coalesce(p.display_name, ''),
    (not i.revoked and i.expires_at > now() and i.uses < i.max_uses)
  from public.invites i
  join public.languages l on l.id = i.language_id
  left join public.profiles p on p.id = i.created_by
  where i.code = upper(invite_code);
$$;

create function public.redeem_invite(invite_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv public.invites;
begin
  if (select auth.uid()) is null then raise exception 'not signed in'; end if;
  select * into inv from public.invites where code = upper(invite_code) for update;
  if inv.code is null then raise exception 'That code doesn''t exist. Check it with the person who invited you.'; end if;
  if inv.revoked or inv.expires_at <= now() or inv.uses >= inv.max_uses then
    raise exception 'That invite has expired. Ask for a new one.';
  end if;
  if not exists (select 1 from public.members m where m.language_id = inv.language_id and m.user_id = (select auth.uid())) then
    insert into public.members (language_id, user_id, role) values (inv.language_id, (select auth.uid()), inv.role);
    update public.invites set uses = uses + 1 where code = inv.code;
  end if;
  return inv.language_id;
end;
$$;

-- ---------------------------------------------------------------- entries
create table public.entries (
  id uuid primary key default gen_random_uuid(),
  language_id uuid not null references public.languages (id) on delete cascade,
  prompt_id text check (prompt_id is null or char_length(prompt_id) <= 64),
  meaning text not null check (char_length(btrim(meaning)) between 1 and 500),
  text text not null default '' check (char_length(text) <= 1000),
  romanization text not null default '' check (char_length(romanization) <= 1000),
  notes text not null default '' check (char_length(notes) <= 2000),
  category text not null default 'other' check (char_length(category) <= 40),
  kind text not null default 'word' check (kind in ('word', 'phrase', 'sentence')),
  audio_path text check (audio_path is null or char_length(audio_path) <= 300),
  audio_mime text check (audio_mime is null or char_length(audio_mime) <= 100),
  status text not null default 'published' check (status in ('draft', 'pending', 'published', 'rejected')),
  review_note text not null default '' check (char_length(review_note) <= 500),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  author_name text not null default '',
  source_entry_id uuid references public.entries (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index entries_language_idx on public.entries (language_id, status);
create index entries_created_by_idx on public.entries (created_by);
create index entries_source_idx on public.entries (source_entry_id);

-- Contributors' additions wait for review; only teachers/maintainers set review results.
-- (Skipped when there is no signed-in user, e.g. migrations run by the project owner.)
create function private.guard_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then return new; end if;
  if tg_op = 'INSERT' then
    new.created_by := me;
    new.author_name := coalesce((select p.display_name from public.profiles p where p.id = me), '');
    new.created_at := now();
    new.review_note := '';
  else
    new.language_id := old.language_id;
    new.created_by := old.created_by;
    new.author_name := old.author_name;
    new.created_at := old.created_at;
    new.source_entry_id := old.source_entry_id;
  end if;
  if not private.can_manage(new.language_id) then
    if tg_op = 'UPDATE' then new.review_note := old.review_note; end if;
    if not private.can_publish(new.language_id) then
      new.status := case when new.status = 'draft' then 'draft' else 'pending' end;
    elsif new.status = 'rejected' then
      new.status := 'pending';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger entries_guard before insert or update on public.entries for each row execute function private.guard_entry();

alter table public.entries enable row level security;
create policy "entries: read" on public.entries for select to anon, authenticated using (
  (status = 'published' and ((select private.is_open(language_id)) or (select private.is_member(language_id))))
  or (created_by = (select auth.uid()) and (select private.is_member(language_id)))
  or (select private.can_manage(language_id))
);
create policy "entries: add" on public.entries for insert to authenticated with check (
  created_by = (select auth.uid()) and (select private.can_add(language_id))
);
create policy "entries: edit" on public.entries for update to authenticated using (
  (select private.can_manage(language_id))
  or (created_by = (select auth.uid()) and (select private.can_add(language_id)) and ((select private.can_publish(language_id)) or status <> 'published'))
) with check (
  (select private.can_add(language_id))
);
create policy "entries: delete" on public.entries for delete to authenticated using (
  (select private.can_manage(language_id))
  or (created_by = (select auth.uid()) and (select private.can_add(language_id)) and ((select private.can_publish(language_id)) or status <> 'published'))
);
grant select on public.entries to anon, authenticated;
grant insert (id, language_id, prompt_id, meaning, text, romanization, notes, category, kind, audio_path, audio_mime, status),
  update (prompt_id, meaning, text, romanization, notes, category, kind, audio_path, audio_mime, status, review_note),
  delete on public.entries to authenticated;

-- Space lists with counts and my role. mode = 'mine' (spaces I'm in) or 'explore' (open projects).
create function public.list_spaces(mode text, q text default '')
returns table (
  id uuid, owner_id uuid, visibility text, name text, variant text, region text, explain_in text, description text,
  license text, created_at timestamptz, my_role text, entry_count bigint, member_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.owner_id, l.visibility, l.name, l.variant, l.region, l.explain_in, l.description, l.license, l.created_at,
    (select m.role from public.members m where m.language_id = l.id and m.user_id = (select auth.uid())),
    (select count(*) from public.entries e where e.language_id = l.id and e.status = 'published'),
    (select count(*) from public.members m where m.language_id = l.id)
  from public.languages l
  where case
    when mode = 'mine' then exists (select 1 from public.members m where m.language_id = l.id and m.user_id = (select auth.uid()))
    when mode = 'explore' then l.visibility = 'open'
      and (coalesce(q, '') = '' or l.name ilike '%' || q || '%' or l.variant ilike '%' || q || '%' or l.region ilike '%' || q || '%')
    else false
  end
  order by l.name, l.variant
  limit 200;
$$;

create function public.get_space(space_id uuid)
returns table (
  id uuid, owner_id uuid, visibility text, name text, variant text, region text, explain_in text, description text,
  license text, created_at timestamptz, my_role text, entry_count bigint, member_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.owner_id, l.visibility, l.name, l.variant, l.region, l.explain_in, l.description, l.license, l.created_at,
    (select m.role from public.members m where m.language_id = l.id and m.user_id = (select auth.uid())),
    (select count(*) from public.entries e where e.language_id = l.id and e.status = 'published'),
    (select count(*) from public.members m where m.language_id = l.id)
  from public.languages l
  where l.id = space_id
    and (l.visibility = 'open' or exists (select 1 from public.members m where m.language_id = l.id and m.user_id = (select auth.uid())));
$$;

-- Copy entries from a private circle into an open project (same language). The copies go through
-- that project's review unless the person can publish there. Returns old → new ids so the app can
-- copy the recordings.
create function public.contribute_entries(entry_ids uuid[], target uuid)
returns table (source_id uuid, new_id uuid, source_audio_path text, audio_mime text, status text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := (select auth.uid());
  e public.entries;
  nid uuid;
  st text;
begin
  if me is null then raise exception 'not signed in'; end if;
  if not private.is_open(target) then raise exception 'you can only contribute to an open project'; end if;
  if not private.can_add(target) then raise exception 'join the open project first'; end if;
  st := case when private.can_publish(target) then 'published' else 'pending' end;
  for e in select * from public.entries where id = any(entry_ids) loop
    if e.language_id = target then continue; end if;
    if not private.can_manage(e.language_id) then raise exception 'only teachers of the circle can contribute its words'; end if;
    if e.status <> 'published' then continue; end if;
    insert into public.entries (language_id, prompt_id, meaning, text, romanization, notes, category, kind, status, source_entry_id)
    values (target, e.prompt_id, e.meaning, e.text, e.romanization, e.notes, e.category, e.kind, st, e.id)
    returning id into nid;
    source_id := e.id; new_id := nid; source_audio_path := e.audio_path; audio_mime := e.audio_mime; status := st;
    return next;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- goals
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  language_id uuid not null references public.languages (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  why text not null default '' check (char_length(why) <= 500),
  target_date date not null,
  template_id text check (template_id is null or char_length(template_id) <= 64),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 2000),
  shared boolean not null default false,
  status text not null default 'active' check (status in ('active', 'achieved', 'archived')),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index goals_language_idx on public.goals (language_id);
alter table public.goals enable row level security;
-- Shared goals belong to private circles and are set by teachers; anyone can keep a personal goal.
create policy "goals: read" on public.goals for select to authenticated using (
  (shared and (select private.is_member(language_id))) or (created_by = (select auth.uid()) and (select private.is_member(language_id)))
);
create policy "goals: add" on public.goals for insert to authenticated with check (
  created_by = (select auth.uid()) and (select private.is_member(language_id))
  and (not shared or ((select private.can_manage(language_id)) and not (select private.is_open(language_id))))
);
create policy "goals: edit" on public.goals for update to authenticated using (
  (shared and (select private.can_manage(language_id))) or (not shared and created_by = (select auth.uid()))
) with check (
  (shared and (select private.can_manage(language_id)) and not (select private.is_open(language_id))) or (not shared and created_by = (select auth.uid()))
);
create policy "goals: delete" on public.goals for delete to authenticated using (
  (shared and (select private.can_manage(language_id))) or (not shared and created_by = (select auth.uid()))
);
grant select, insert (id, language_id, title, why, target_date, template_id, items, shared, status),
  update (title, why, target_date, template_id, items, status), delete on public.goals to authenticated;

-- ---------------------------------------------------------------- study settings and progress
create table public.study_settings (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  language_id uuid not null references public.languages (id) on delete cascade,
  study_days smallint[] not null default '{0,1,2,3,4,5,6}' check (study_days <@ '{0,1,2,3,4,5,6}'::smallint[]),
  daily_minutes smallint not null default 15 check (daily_minutes between 5 and 120),
  updated_at timestamptz not null default now(),
  primary key (user_id, language_id)
);
alter table public.study_settings enable row level security;
create policy "study_settings: own or teacher reads" on public.study_settings for select to authenticated using (
  user_id = (select auth.uid()) or ((select private.can_manage(language_id)) and not (select private.is_open(language_id)))
);
create policy "study_settings: own add" on public.study_settings for insert to authenticated with check (user_id = (select auth.uid()) and (select private.is_member(language_id)));
create policy "study_settings: own edit" on public.study_settings for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and (select private.is_member(language_id)));
grant select, insert (user_id, language_id, study_days, daily_minutes), update (user_id, language_id, study_days, daily_minutes, updated_at) on public.study_settings to authenticated;

create table public.reviews (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  entry_id uuid not null references public.entries (id) on delete cascade,
  language_id uuid not null references public.languages (id) on delete cascade,
  box smallint not null default 0 check (box between 0 and 10),
  due_on date not null,
  first_seen date not null,
  reps integer not null default 0,
  lapses integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, entry_id)
);
create index reviews_language_idx on public.reviews (language_id, user_id);
alter table public.reviews enable row level security;
-- Teachers of a private circle can follow their students' progress; in open projects it's private.
create policy "reviews: own or teacher reads" on public.reviews for select to authenticated using (
  user_id = (select auth.uid()) or ((select private.can_manage(language_id)) and not (select private.is_open(language_id)))
);
create policy "reviews: own add" on public.reviews for insert to authenticated with check (
  user_id = (select auth.uid()) and (select private.is_member(language_id))
  and exists (select 1 from public.entries e where e.id = entry_id and e.language_id = reviews.language_id)
);
create policy "reviews: own edit" on public.reviews for update to authenticated
  using (user_id = (select auth.uid())) with check (
    user_id = (select auth.uid()) and (select private.is_member(language_id))
    and exists (select 1 from public.entries e where e.id = entry_id and e.language_id = reviews.language_id)
  );
create policy "reviews: own delete" on public.reviews for delete to authenticated using (user_id = (select auth.uid()));
grant select, insert (user_id, entry_id, language_id, box, due_on, first_seen, reps, lapses),
  update (user_id, entry_id, language_id, box, due_on, first_seen, reps, lapses, updated_at), delete on public.reviews to authenticated;

-- ---------------------------------------------------------------- recordings (Storage)
-- Files live at audio/{language_id}/{entry_id}/{random}.{ext}. Whoever can see an entry can hear it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('audio', 'audio', false, 5242880, array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/aac'])
on conflict (id) do nothing;

create function private.audio_entry(object_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$ select private.try_uuid(split_part(object_name, '/', 2)) $$;

create function private.audio_language(object_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$ select private.try_uuid(split_part(object_name, '/', 1)) $$;

-- May this person upload/replace/delete the recording of this entry?
create function private.can_edit_audio(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.entries e
    where e.id = private.audio_entry(object_name)
      and e.language_id = private.audio_language(object_name)
      and (
        private.can_manage(e.language_id)
        or (e.created_by = (select auth.uid()) and private.can_add(e.language_id) and (private.can_publish(e.language_id) or e.status <> 'published'))
      )
  );
$$;
grant execute on function private.audio_entry(text), private.audio_language(text), private.can_edit_audio(text) to anon, authenticated;

create policy "audio: hear entries you can see" on storage.objects for select to anon, authenticated using (
  bucket_id = 'audio'
  and exists (select 1 from public.entries e where e.id = private.audio_entry(name) and e.language_id = private.audio_language(name))
);
create policy "audio: upload" on storage.objects for insert to authenticated with check (bucket_id = 'audio' and (select private.can_edit_audio(name)));
create policy "audio: replace" on storage.objects for update to authenticated
  using (bucket_id = 'audio' and (select private.can_edit_audio(name))) with check (bucket_id = 'audio' and (select private.can_edit_audio(name)));
create policy "audio: delete" on storage.objects for delete to authenticated using (bucket_id = 'audio' and (select private.can_edit_audio(name)));

-- ---------------------------------------------------------------- misc
-- Called by .github/workflows/keepalive.yml so the free project isn't paused.
create function public.ping()
returns text
language sql
stable
security invoker
set search_path = ''
as $$ select 'ok'::text $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.ping(), public.list_spaces(text, text), public.get_space(uuid), public.invite_info(text) to anon, authenticated;
grant execute on function public.space_members(uuid), public.join_open(uuid), public.set_member_role(uuid, uuid, text), public.remove_member(uuid, uuid),
  public.create_invite(uuid, text), public.redeem_invite(text), public.contribute_entries(uuid[], uuid) to authenticated;
