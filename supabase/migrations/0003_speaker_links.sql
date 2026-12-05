-- Speaker links: a teacher (or an open project's maintainer) asks someone, often a native speaker without
-- an account, to record or write a list of words. The link's token is the only key: the speaker's page
-- reaches the database only through the functions below, which check the token. The link keeps working
-- until the speaker submits, then closes for good (a teacher can reopen it).
--
-- Voices: every word can keep recordings from several speakers, so learners hear the many ways a
-- language is spoken. An entry's own recording is the main one; voices are the others.

-- ---------------------------------------------------------------- links
create function private.valid_link_items(items jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  i jsonb;
  keys text[] := '{}';
begin
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) not between 1 and 100 then return false; end if;
  for i in select * from jsonb_array_elements(items) loop
    if jsonb_typeof(i) <> 'object'
      or coalesce(i->>'key', '') !~ '^[a-z0-9:._-]{1,80}$'
      or char_length(coalesce(i->>'prompt', '')) not between 1 and 300
      or char_length(coalesce(i->>'hint', '')) > 300
      or (i->>'key') = any(keys) then
      return false;
    end if;
    keys := keys || (i->>'key');
  end loop;
  return true;
end;
$$;

create table public.speaker_links (
  id uuid primary key default gen_random_uuid(),
  language_id uuid not null references public.languages(id) on delete cascade,
  token text not null unique default translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_'),
  created_by uuid not null references auth.users(id) on delete cascade,
  -- The teacher's name as the speaker sees it.
  asked_by text not null default '',
  -- Who the link is for, e.g. "Aaji" (helps the teacher tell links apart; greets the speaker).
  label text not null default '' check (char_length(label) <= 80),
  message text not null default '' check (char_length(message) <= 1000),
  wants text not null default 'both' check (wants in ('both', 'audio', 'text')),
  items jsonb not null check (private.valid_link_items(items)),
  status text not null default 'open' check (status in ('open', 'submitted', 'closed')),
  speaker_name text not null default '' check (char_length(speaker_name) <= 80),
  speaker_place text not null default '' check (char_length(speaker_place) <= 120),
  consent boolean not null default false,
  opened_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz not null default now()
);
create index speaker_links_language_idx on public.speaker_links (language_id);

create function private.guard_speaker_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then return new; end if;
  if tg_op = 'INSERT' then
    new.created_by := (select auth.uid());
    new.asked_by := coalesce((select p.display_name from public.profiles p where p.id = new.created_by), '');
    new.status := 'open';
    new.speaker_name := '';
    new.speaker_place := '';
    new.consent := false;
    new.opened_at := null;
    new.submitted_at := null;
    new.created_at := now();
  else
    -- Teachers can close a link, or reopen it so the speaker can change their answers. Only the speaker
    -- submits: speaker_link_submit sets submitted_at with the status, which teachers can't change.
    if new.status = 'submitted' and old.status <> 'submitted' and new.submitted_at is not distinct from old.submitted_at then
      new.status := old.status;
    end if;
    if new.status = 'open' and old.status <> 'open' then new.submitted_at := null; end if;
  end if;
  return new;
end;
$$;
create trigger speaker_links_guard before insert or update on public.speaker_links for each row execute function private.guard_speaker_link();

alter table public.speaker_links enable row level security;
create policy "speaker_links: managers see" on public.speaker_links for select to authenticated using ((select private.can_manage(language_id)));
create policy "speaker_links: managers create" on public.speaker_links for insert to authenticated with check ((select private.can_manage(language_id)));
create policy "speaker_links: managers change" on public.speaker_links for update to authenticated
  using ((select private.can_manage(language_id))) with check ((select private.can_manage(language_id)));
create policy "speaker_links: managers delete" on public.speaker_links for delete to authenticated using ((select private.can_manage(language_id)));
grant select, insert (language_id, label, message, wants, items), update (label, status), delete on public.speaker_links to authenticated;

-- ---------------------------------------------------------------- answers
create table public.speaker_answers (
  link_id uuid not null references public.speaker_links(id) on delete cascade,
  item_key text not null check (char_length(item_key) between 1 and 80),
  text text not null default '' check (char_length(text) <= 1000),
  romanization text not null default '' check (char_length(romanization) <= 1000),
  note text not null default '' check (char_length(note) <= 1000),
  -- unknown = "I don't know this one"; nosay = "we don't say this".
  skipped text check (skipped in ('unknown', 'nosay')),
  audio_path text check (audio_path is null or char_length(audio_path) <= 300),
  audio_mime text check (audio_mime is null or char_length(audio_mime) <= 100),
  -- What the teacher did with it.
  review text not null default 'new' check (review in ('new', 'added', 'dismissed')),
  updated_at timestamptz not null default now(),
  primary key (link_id, item_key)
);

alter table public.speaker_answers enable row level security;
create policy "speaker_answers: managers see" on public.speaker_answers for select to authenticated using (
  exists (select 1 from public.speaker_links l where l.id = link_id and (select private.can_manage(l.language_id)))
);
create policy "speaker_answers: managers mark" on public.speaker_answers for update to authenticated
  using (exists (select 1 from public.speaker_links l where l.id = link_id and (select private.can_manage(l.language_id))))
  with check (exists (select 1 from public.speaker_links l where l.id = link_id and (select private.can_manage(l.language_id))));
grant select, update (review) on public.speaker_answers to authenticated;

-- ---------------------------------------------------------------- the speaker's side (token only)
create function public.speaker_link_open(link_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  l public.speaker_links;
  lang public.languages;
  open_now boolean;
begin
  select * into l from public.speaker_links s where s.token = link_token;
  if not found then return null; end if;
  select * into lang from public.languages g where g.id = l.language_id;
  open_now := l.status = 'open';
  if open_now and l.opened_at is null then
    update public.speaker_links s set opened_at = now() where s.id = l.id;
  end if;
  return jsonb_build_object(
    'id', l.id,
    'status', l.status,
    'asked_by', l.asked_by,
    'label', l.label,
    'message', case when open_now then l.message else '' end,
    'wants', l.wants,
    'items', case when open_now then l.items else '[]'::jsonb end,
    'speaker_name', l.speaker_name,
    'speaker_place', l.speaker_place,
    'consent', l.consent,
    'language', jsonb_build_object('name', lang.name, 'variant', lang.variant, 'explain_in', lang.explain_in, 'visibility', lang.visibility, 'license', lang.license),
    'answers', case when open_now then coalesce((
      select jsonb_agg(jsonb_build_object('item_key', a.item_key, 'text', a.text, 'romanization', a.romanization, 'note', a.note, 'skipped', a.skipped, 'audio_path', a.audio_path, 'audio_mime', a.audio_mime))
      from public.speaker_answers a where a.link_id = l.id), '[]'::jsonb) else '[]'::jsonb end,
    'answered', (select count(*) from public.speaker_answers a where a.link_id = l.id and (a.audio_path is not null or a.text <> '' or a.romanization <> ''))
  );
end;
$$;

create function public.speaker_link_about(link_token text, speaker text, place text, agree boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.speaker_links s
  set speaker_name = left(btrim(coalesce(speaker, '')), 80), speaker_place = left(btrim(coalesce(place, '')), 120), consent = coalesce(agree, false)
  where s.token = link_token and s.status = 'open';
  return found;
end;
$$;

create function public.speaker_link_answer(
  link_token text, answer_key text, answer_text text, answer_roman text, answer_note text, answer_skip text, audio_file text, audio_type text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.speaker_links;
begin
  select * into l from public.speaker_links s where s.token = link_token and s.status = 'open';
  if not found then return false; end if;
  if not exists (select 1 from jsonb_array_elements(l.items) i where i->>'key' = answer_key) then
    raise exception 'That word isn’t on this list.';
  end if;
  if audio_file is not null and (split_part(audio_file, '/', 1) <> l.id::text or char_length(audio_file) > 300) then
    raise exception 'That recording doesn’t belong to this link.';
  end if;
  if answer_skip is not null and answer_skip not in ('unknown', 'nosay') then
    raise exception 'Unknown reason for skipping.';
  end if;
  insert into public.speaker_answers as a (link_id, item_key, text, romanization, note, skipped, audio_path, audio_mime, updated_at)
  values (
    l.id, answer_key, left(btrim(coalesce(answer_text, '')), 1000), left(btrim(coalesce(answer_roman, '')), 1000), left(btrim(coalesce(answer_note, '')), 1000),
    answer_skip, audio_file, case when audio_file is null then null else left(coalesce(audio_type, 'audio/webm'), 100) end, now()
  )
  on conflict (link_id, item_key) do update set
    text = excluded.text, romanization = excluded.romanization, note = excluded.note, skipped = excluded.skipped,
    audio_path = excluded.audio_path, audio_mime = excluded.audio_mime, updated_at = now();
  return true;
end;
$$;

create function public.speaker_link_submit(link_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.speaker_links;
begin
  select * into l from public.speaker_links s where s.token = link_token;
  if not found or l.status <> 'open' then return false; end if;
  if btrim(l.speaker_name) = '' then raise exception 'Add your name first.'; end if;
  if not l.consent then raise exception 'Please agree to how your recordings will be used first.'; end if;
  if not exists (select 1 from public.speaker_answers a where a.link_id = l.id and (a.audio_path is not null or a.text <> '' or a.romanization <> '' or a.skipped is not null)) then
    raise exception 'Answer at least one word first.';
  end if;
  update public.speaker_links s set status = 'submitted', submitted_at = now() where s.id = l.id;
  return true;
end;
$$;

revoke all on function public.speaker_link_open(text), public.speaker_link_about(text, text, text, boolean),
  public.speaker_link_answer(text, text, text, text, text, text, text, text), public.speaker_link_submit(text) from public;
grant execute on function public.speaker_link_open(text), public.speaker_link_about(text, text, text, boolean),
  public.speaker_link_answer(text, text, text, text, text, text, text, text), public.speaker_link_submit(text) to anon, authenticated;

-- ---------------------------------------------------------------- recordings from speakers (Storage)
-- Files live at speaker-audio/{link_id}/{item}-{random}.{ext}. The link id is only given to people with
-- the link (speaker_link_open), so knowing it is as good as having the link.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('speaker-audio', 'speaker-audio', false, 5242880, array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/aac'])
on conflict (id) do nothing;

create function private.link_folder_open(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Room for a few re-recordings of every word, so a shared link can't be used to fill the storage.
  select exists (
    select 1 from public.speaker_links l
    where l.id = private.try_uuid(split_part(object_name, '/', 1)) and l.status = 'open'
      and (select count(*) from storage.objects o where o.bucket_id = 'speaker-audio' and o.name like l.id::text || '/%') < jsonb_array_length(l.items) * 5 + 20
  );
$$;

create function private.link_folder_managed(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.speaker_links l where l.id = private.try_uuid(split_part(object_name, '/', 1)) and private.can_manage(l.language_id));
$$;
grant execute on function private.link_folder_open(text), private.link_folder_managed(text) to anon, authenticated;

create policy "speaker audio: record for an open link" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'speaker-audio' and (select private.link_folder_open(name)));
create policy "speaker audio: the speaker and teachers listen" on storage.objects for select to anon, authenticated
  using (bucket_id = 'speaker-audio' and ((select private.link_folder_open(name)) or (select private.link_folder_managed(name))));
create policy "speaker audio: teachers tidy up" on storage.objects for delete to authenticated
  using (bucket_id = 'speaker-audio' and (select private.link_folder_managed(name)));

-- ---------------------------------------------------------------- voices
create table public.voices (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.entries(id) on delete cascade,
  language_id uuid not null references public.languages(id) on delete cascade,
  speaker_name text not null default '' check (char_length(speaker_name) <= 80),
  speaker_place text not null default '' check (char_length(speaker_place) <= 120),
  -- How this speaker writes it, if differently.
  text text not null default '' check (char_length(text) <= 1000),
  romanization text not null default '' check (char_length(romanization) <= 1000),
  -- In the audio bucket, next to the entry's own recording: {language}/{entry}/voice-….
  audio_path text not null check (char_length(audio_path) <= 300),
  audio_mime text not null default 'audio/webm' check (char_length(audio_mime) <= 100),
  link_id uuid references public.speaker_links(id) on delete set null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index voices_entry_idx on public.voices (entry_id);
create index voices_language_idx on public.voices (language_id);

create function private.guard_voice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then return new; end if;
  new.created_by := (select auth.uid());
  new.created_at := now();
  if not exists (select 1 from public.entries e where e.id = new.entry_id and e.language_id = new.language_id) then
    raise exception 'That word isn’t in this language.';
  end if;
  if split_part(new.audio_path, '/', 1) <> new.language_id::text or split_part(new.audio_path, '/', 2) <> new.entry_id::text then
    raise exception 'The recording must be stored with its word.';
  end if;
  return new;
end;
$$;
create trigger voices_guard before insert on public.voices for each row execute function private.guard_voice();

alter table public.voices enable row level security;
-- Whoever can see the word can hear its voices (the entries policy applies inside the subquery).
create policy "voices: hear words you can see" on public.voices for select to anon, authenticated using (
  exists (select 1 from public.entries e where e.id = entry_id)
);
create policy "voices: managers add" on public.voices for insert to authenticated with check ((select private.can_manage(language_id)));
create policy "voices: managers remove" on public.voices for delete to authenticated using ((select private.can_manage(language_id)));
grant select on public.voices to anon, authenticated;
grant insert (entry_id, language_id, speaker_name, speaker_place, text, romanization, audio_path, audio_mime, link_id), delete on public.voices to authenticated;
