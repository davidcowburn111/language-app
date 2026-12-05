-- Access-rule tests against the real database. Everything runs inside one function whose changes
-- are rolled back at the end, so no test users or data are left behind.
-- Run in the Supabase SQL editor (or via the Management API); it returns one row per check.
--
-- People: A = teacher of a private Malvani Konkani circle, B = A's student, C = signed-in outsider,
-- D = teacher of a *different* private Konkani circle, M = maintainer of an open project,
-- K = contributor there, R = trusted contributor there, anon = not signed in (also: a native speaker
-- answering a speaker link).

create or replace function pg_temp.rls_test()
returns table (ok boolean, check_name text, detail text)
language plpgsql
as $fn$
declare
  results text[] := '{}';
  A uuid := '00000000-0000-4000-a000-00000000000a';
  B uuid := '00000000-0000-4000-a000-00000000000b';
  C uuid := '00000000-0000-4000-a000-00000000000c';
  D uuid := '00000000-0000-4000-a000-00000000000d';
  M uuid := '00000000-0000-4000-a000-00000000000e';
  K uuid := '00000000-0000-4000-a000-00000000000f';
  R uuid := '00000000-0000-4000-a000-000000000010';
  la uuid; ld uuid; lo uuid;
  e1 uuid; e2 uuid; o1 uuid; o2 uuid; o3 uuid; o4 uuid;
  code text;
  sl uuid; sl2 uuid; v1 uuid;
  tok text; tok2 text;
  j jsonb;
  n int;
  s text;
  failed boolean;
  rec record;
begin
  begin
    -- ---------- setup (as postgres) ----------
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, jsonb_build_object('display_name', u.name), now(), now()
    from (values (A, 'rls-a@example.test', 'Aaji'), (B, 'rls-b@example.test', 'Priya'), (C, 'rls-c@example.test', 'Outsider'),
                 (D, 'rls-d@example.test', 'Other teacher'), (M, 'rls-m@example.test', 'Maintainer'), (K, 'rls-k@example.test', 'Contributor'),
                 (R, 'rls-r@example.test', 'Trusted')) as u(id, email, name);

    -- helper: become someone
    -- (set_config(..., true) lasts until the end of this transaction / sub-block)

    -- ---------- private circle ----------
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    insert into public.languages (visibility, name, variant) values ('private', 'Konkani', 'Malvani') returning id into la;
    select count(*) into n from public.members where language_id = la and user_id = A and role = 'teacher';
    results := array_append(results, (format('%s|creator becomes teacher|', n = 1))::text);
    select display_name into s from public.profiles where id = A;
    results := array_append(results, (format('%s|profile created with display name|%s', s = 'Aaji', s))::text);
    select (public.create_invite(la, 'student')).code into code;
    results := array_append(results, (format('%s|teacher creates a student invite|%s', code ~ '^[A-HJKMNP-Z2-9]{8}$', code))::text);
    insert into public.entries (language_id, prompt_id, meaning, text, status) values (la, 'greet.hello', 'Hello', 'नमस्कार', 'published') returning id into e1;
    insert into public.entries (language_id, meaning, text, status) values (la, 'Draft word', 'x', 'draft') returning id into e2;
    select author_name into s from public.entries where id = e1;
    results := array_append(results, (format('%s|entry gets the author''s name|%s', s = 'Aaji', s))::text);

    perform set_config('request.jwt.claims', json_build_object('sub', D, 'role', 'authenticated')::text, true);
    insert into public.languages (visibility, name, variant, prompt_level, prompt_categories) values ('private', 'Konkani', 'Goan', 0, '{}') returning id into ld;
    select prompt_level::text into s from public.languages where id = ld;
    results := array_append(results, (format('%s|a language can start with an empty word bank|%s', s = '0', s))::text);

    -- student joins with the code
    perform set_config('request.jwt.claims', json_build_object('sub', B, 'role', 'authenticated')::text, true);
    select count(*) into n from public.invite_info(code) i where i.valid and i.role = 'student' and i.invited_by = 'Aaji';
    results := array_append(results, (format('%s|invite info shows who invited and the role|', n = 1))::text);
    results := array_append(results, (format('%s|student redeems invite|', public.redeem_invite(code) = la))::text);
    select count(*) into n from public.entries where language_id = la;
    results := array_append(results, (format('%s|student sees published entries only|%s visible', n = 1, n))::text);
    failed := false;
    begin
      insert into public.entries (language_id, meaning, text) values (la, 'Sneaky', 'x');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|student cannot add entries|', failed))::text);
    update public.entries set meaning = 'Changed' where id = e1;
    get diagnostics n = row_count;
    results := array_append(results, (format('%s|student cannot edit entries|%s rows', n = 0, n))::text);
    insert into public.reviews (entry_id, language_id, box, due_on, first_seen) values (e1, la, 1, current_date + 1, current_date);
    results := array_append(results, ('true|student saves own progress|')::text);
    insert into public.study_settings (language_id, study_days, daily_minutes) values (la, '{1,3,5}', 20);
    results := array_append(results, ('true|student saves study settings|')::text);
    insert into public.study_settings (user_id, language_id, study_days, daily_minutes, updated_at) values (B, la, '{2,4}', 30, now())
    on conflict (user_id, language_id) do update set user_id = excluded.user_id, language_id = excluded.language_id, study_days = excluded.study_days,
      daily_minutes = excluded.daily_minutes, updated_at = excluded.updated_at;
    insert into public.reviews (user_id, entry_id, language_id, box, due_on, first_seen, reps, lapses, updated_at) values (B, e1, la, 2, current_date + 3, current_date, 1, 0, now())
    on conflict (user_id, entry_id) do update set user_id = excluded.user_id, entry_id = excluded.entry_id, language_id = excluded.language_id, box = excluded.box,
      due_on = excluded.due_on, first_seen = excluded.first_seen, reps = excluded.reps, lapses = excluded.lapses, updated_at = excluded.updated_at;
    select box || ':' || (select daily_minutes from public.study_settings where user_id = B and language_id = la) into s from public.reviews where user_id = B and entry_id = e1;
    results := array_append(results, (format('%s|progress and study days save the way the app sends them|%s', s = '2:30', s))::text);
    failed := false;
    begin
      insert into public.goals (language_id, title, target_date, items, shared) values (la, 'Mine for everyone', current_date + 30, '[]', true);
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|student cannot set the shared goal|', failed))::text);
    insert into public.goals (language_id, title, target_date, items, shared) values (la, 'My own goal', current_date + 30, '["greet.hello"]', false);
    results := array_append(results, ('true|student keeps a personal goal|')::text);
    failed := false;
    begin
      perform public.create_invite(la, 'student');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|student cannot create invites|', failed))::text);

    -- teacher sees the student's progress, not their personal goal
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    select count(*) into n from public.reviews where language_id = la and user_id = B;
    results := array_append(results, (format('%s|teacher sees student progress|', n = 1))::text);
    select count(*) into n from public.study_settings where language_id = la and user_id = B;
    results := array_append(results, (format('%s|teacher sees student study days|', n = 1))::text);
    insert into public.goals (language_id, title, target_date, items, shared) values (la, 'Talk with Aaji at Diwali', current_date + 40, '["greet.hello"]', true);
    select count(*) into n from public.goals where language_id = la;
    results := array_append(results, (format('%s|teacher sees the shared goal but not the student''s own|%s visible', n = 1, n))::text);
    select count(*) into n from public.space_members(la);
    results := array_append(results, (format('%s|members list for members|%s', n = 2, n))::text);
    select count(*) into n from public.languages where id = ld;
    results := array_append(results, (format('%s|teacher cannot see another Konkani circle|', n = 0))::text);
    failed := false;
    begin
      update public.languages set visibility = 'open' where id = la;
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|a private circle cannot be made public|', failed))::text);
    failed := false;
    begin
      update public.entries set created_by = B, author_name = 'Priya' where id = e1;
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|who added a word can''t be rewritten|', failed))::text);

    perform set_config('request.jwt.claims', json_build_object('sub', B, 'role', 'authenticated')::text, true);
    select count(*) into n from public.goals where language_id = la;
    results := array_append(results, (format('%s|student sees shared + own goals|%s', n = 2, n))::text);

    -- outsiders and the other Konkani teacher see nothing
    perform set_config('request.jwt.claims', json_build_object('sub', C, 'role', 'authenticated')::text, true);
    select count(*) into n from public.languages where id = la;
    results := array_append(results, (format('%s|outsider cannot see the circle|', n = 0))::text);
    select count(*) into n from public.entries where language_id = la;
    results := array_append(results, (format('%s|outsider cannot see its entries|', n = 0))::text);
    select count(*) into n from public.get_space(la);
    results := array_append(results, (format('%s|outsider cannot open the circle|', n = 0))::text);
    select count(*) into n from public.space_members(la);
    results := array_append(results, (format('%s|outsider cannot list members|', n = 0))::text);
    failed := false;
    begin
      insert into public.reviews (entry_id, language_id, box, due_on, first_seen) values (e1, la, 1, current_date, current_date);
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|outsider cannot save progress in the circle|', failed))::text);
    failed := false;
    begin
      perform public.redeem_invite('ZZZZZZZZ');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|a wrong code is refused|', failed))::text);

    perform set_config('request.jwt.claims', json_build_object('sub', D, 'role', 'authenticated')::text, true);
    select count(*) into n from public.entries where language_id = la;
    results := array_append(results, (format('%s|other Konkani teacher cannot see A''s entries|', n = 0))::text);
    select count(*) into n from public.list_spaces('mine');
    results := array_append(results, (format('%s|"my spaces" lists only your own|%s', n = 1, n))::text);

    -- anonymous visitors
    perform set_config('role', 'anon', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    select count(*) into n from public.entries where language_id = la;
    results := array_append(results, (format('%s|anonymous visitor cannot see a private circle|', n = 0))::text);

    -- ---------- open project ----------
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', M, 'role', 'authenticated')::text, true);
    insert into public.languages (visibility, name, variant) values ('open', 'Konkani', 'All dialects') returning id into lo;
    select count(*) into n from public.members where language_id = lo and user_id = M and role = 'maintainer';
    results := array_append(results, (format('%s|open project creator becomes maintainer|', n = 1))::text);
    insert into public.entries (language_id, meaning, text, status) values (lo, 'Water', 'उदक', 'published') returning id into o1;
    failed := false;
    begin
      insert into public.goals (language_id, title, target_date, items, shared) values (lo, 'Everyone', current_date + 30, '[]', true);
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|open projects have no shared goals|', failed))::text);
    failed := false;
    begin
      perform public.create_invite(lo, 'student');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|open projects don''t use invites|', failed))::text);

    perform set_config('request.jwt.claims', json_build_object('sub', K, 'role', 'authenticated')::text, true);
    perform public.join_open(lo);
    select role into s from public.members where language_id = lo and user_id = K;
    results := array_append(results, (format('%s|joining an open project makes you a contributor|%s', s = 'contributor', s))::text);
    insert into public.entries (language_id, meaning, text, status) values (lo, 'Fire', 'उजो', 'published') returning id into o2;
    select status into s from public.entries where id = o2;
    results := array_append(results, (format('%s|contributor addition waits for review|%s', s = 'pending', s))::text);
    update public.entries set status = 'published' where id = o2;
    select status into s from public.entries where id = o2;
    results := array_append(results, (format('%s|contributor cannot publish their own addition|%s', s = 'pending', s))::text);
    update public.entries set meaning = 'Changed' where id = o1;
    get diagnostics n = row_count;
    results := array_append(results, (format('%s|contributor cannot edit others'' entries|%s rows', n = 0, n))::text);
    select count(*) into n from public.entries where language_id = lo;
    results := array_append(results, (format('%s|contributor sees published + own pending|%s', n = 2, n))::text);
    failed := false;
    begin
      perform public.set_member_role(lo, K, 'maintainer');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|contributor cannot promote themselves|', failed))::text);
    insert into public.reviews (entry_id, language_id, box, due_on, first_seen) values (o1, lo, 1, current_date + 1, current_date);

    perform set_config('role', 'anon', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    select count(*) into n from public.entries where language_id = lo;
    results := array_append(results, (format('%s|anonymous visitor sees published entries only|%s', n = 1, n))::text);
    select count(*) into n from public.list_spaces('explore', 'konk');
    results := array_append(results, (format('%s|explore finds the open project|%s', n = 1, n))::text);

    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', C, 'role', 'authenticated')::text, true);
    select count(*) into n from public.entries where language_id = lo;
    results := array_append(results, (format('%s|signed-in non-member sees published only|%s', n = 1, n))::text);

    perform set_config('request.jwt.claims', json_build_object('sub', M, 'role', 'authenticated')::text, true);
    select count(*) into n from public.entries where language_id = lo and status = 'pending';
    results := array_append(results, (format('%s|maintainer sees the review queue|%s', n = 1, n))::text);
    update public.entries set status = 'published', review_note = 'Thanks!' where id = o2;
    select status into s from public.entries where id = o2;
    results := array_append(results, (format('%s|maintainer approves|%s', s = 'published', s))::text);
    select count(*) into n from public.reviews where language_id = lo and user_id = K;
    results := array_append(results, (format('%s|progress in open projects stays private|', n = 0))::text);
    failed := false;
    begin
      perform public.set_member_role(lo, K, 'teacher');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|roles must fit the kind of space|', failed))::text);

    perform set_config('request.jwt.claims', json_build_object('sub', R, 'role', 'authenticated')::text, true);
    perform public.join_open(lo);
    perform set_config('request.jwt.claims', json_build_object('sub', M, 'role', 'authenticated')::text, true);
    perform public.set_member_role(lo, R, 'trusted');
    perform set_config('request.jwt.claims', json_build_object('sub', R, 'role', 'authenticated')::text, true);
    insert into public.entries (language_id, meaning, text, status) values (lo, 'Moon', 'चंद्र', 'published') returning id into o3;
    select status into s from public.entries where id = o3;
    results := array_append(results, (format('%s|trusted contributor publishes directly|%s', s = 'published', s))::text);

    perform set_config('role', 'anon', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    select count(*) into n from public.entries where language_id = lo;
    results := array_append(results, (format('%s|approved entries become public|%s', n = 3, n))::text);

    -- ---------- private → open contribution ----------
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    perform public.join_open(lo);
    select count(*) into n from public.contribute_entries(array[e1, e2], lo) c where c.status = 'pending';
    results := array_append(results, (format('%s|teacher contributes a published word (drafts skipped), as pending|%s copied', n = 1, n))::text);
    select count(*) into n from public.entries where language_id = lo and source_entry_id = e1 and created_by = A;
    results := array_append(results, (format('%s|the copy is credited to the teacher|', n = 1))::text);
    select count(*) into n from public.entries where id = e1 and language_id = la;
    results := array_append(results, (format('%s|the private original stays private|', n = 1))::text);

    perform set_config('request.jwt.claims', json_build_object('sub', B, 'role', 'authenticated')::text, true);
    perform public.join_open(lo);
    failed := false;
    begin
      perform public.contribute_entries(array[e1], lo);
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|a student cannot contribute the circle''s words|', failed))::text);

    -- ---------- recordings ----------
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    insert into storage.objects (bucket_id, name, owner) values ('audio', la || '/' || e1 || '/a.webm', A);
    results := array_append(results, ('true|teacher uploads a recording|')::text);
    perform set_config('request.jwt.claims', json_build_object('sub', B, 'role', 'authenticated')::text, true);
    select count(*) into n from storage.objects where bucket_id = 'audio' and name = la || '/' || e1 || '/a.webm';
    results := array_append(results, (format('%s|student can hear it|', n = 1))::text);
    failed := false;
    begin
      insert into storage.objects (bucket_id, name, owner) values ('audio', la || '/' || e1 || '/b.webm', B);
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|student cannot upload recordings|', failed))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', C, 'role', 'authenticated')::text, true);
    select count(*) into n from storage.objects where bucket_id = 'audio' and name like la || '/%';
    results := array_append(results, (format('%s|outsider cannot hear the circle''s recordings|', n = 0))::text);
    failed := false;
    begin
      insert into storage.objects (bucket_id, name, owner) values ('audio', 'not-a-uuid/x/y.webm', C);
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|odd file paths are refused|', failed))::text);

    perform set_config('request.jwt.claims', json_build_object('sub', K, 'role', 'authenticated')::text, true);
    insert into public.entries (language_id, meaning, text) values (lo, 'Rain', 'पावस') returning id into o4;
    insert into storage.objects (bucket_id, name, owner) values ('audio', lo || '/' || o4 || '/r.webm', K);
    results := array_append(results, ('true|contributor uploads a recording for their pending entry|')::text);
    failed := false;
    begin
      insert into storage.objects (bucket_id, name, owner) values ('audio', lo || '/' || o1 || '/k.webm', K);
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|contributor cannot change others'' recordings|', failed))::text);
    perform set_config('role', 'anon', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    select count(*) into n from storage.objects where bucket_id = 'audio' and name = lo || '/' || o4 || '/r.webm';
    results := array_append(results, (format('%s|pending recordings are not public|', n = 0))::text);

    -- ---------- hidden prompts (word bank) ----------
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    s := array_to_string(public.skip_prompts(la, array['greet.hello', 'food.rice', 'greet.hello'], true), ',');
    results := array_append(results, (format('%s|teacher hides prompts with no equivalent|%s', s = 'food.rice,greet.hello', s))::text);
    s := array_to_string(public.skip_prompts(la, array['greet.hello'], false), ',');
    results := array_append(results, (format('%s|teacher restores a hidden prompt|%s', s = 'food.rice', s))::text);
    failed := false;
    begin
      perform public.skip_prompts(la, array['Robert''); drop table x;--'], true);
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|only prompt ids can be stored|', failed))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', B, 'role', 'authenticated')::text, true);
    s := coalesce(array_to_string(public.skip_prompts(la, array['greet.bye'], true), ','), 'null');
    results := array_append(results, (format('%s|student cannot change the word bank|%s', s = 'null', s))::text);
    update public.languages set skipped_prompts = '{}' where id = la;
    select array_to_string(l.skipped_prompts, ',') into s from public.languages l where l.id = la;
    results := array_append(results, (format('%s|student sees the hidden prompts, unchanged|%s', s = 'food.rice', s))::text);
    update public.languages set prompt_level = 0 where id = la;
    select prompt_level::text into s from public.languages where id = la;
    results := array_append(results, (format('%s|student cannot clear the word bank|%s', s = '2', s))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    update public.languages set prompt_level = 4, prompt_categories = array['food', 'greet'] where id = la;
    select prompt_level || ':' || array_to_string(prompt_categories, ',') into s from public.languages where id = la;
    results := array_append(results, (format('%s|teacher changes the word bank size and categories|%s', s = '4:food,greet', s))::text);
    failed := false;
    begin
      update public.languages set prompt_level = 9 where id = la;
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|word bank size must be a known level|', failed))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', K, 'role', 'authenticated')::text, true);
    s := coalesce(array_to_string(public.skip_prompts(lo, array['greet.bye'], true), ','), 'null');
    results := array_append(results, (format('%s|open-project contributor cannot hide prompts|%s', s = 'null', s))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', M, 'role', 'authenticated')::text, true);
    s := coalesce(array_to_string(public.skip_prompts(lo, array['greet.bye'], true), ','), 'null');
    results := array_append(results, (format('%s|maintainer hides prompts in the open project|%s', s = 'greet.bye', s))::text);

    -- ---------- importing from a book: many drafts at once, then publishing them ----------
    perform set_config('request.jwt.claims', json_build_object('sub', K, 'role', 'authenticated')::text, true);
    insert into public.entries (language_id, prompt_id, meaning, text, notes, category, kind, status)
    values (lo, null, 'house (import)', 'घर', 'From “Primer”, p. 3.', 'home', 'word', 'draft'),
           (lo, 'nature.rain', 'rain (import)', 'पावस', 'From “Primer”, p. 4.', 'nature', 'word', 'draft');
    select count(*) into n from public.entries where language_id = lo and created_by = K and meaning like '% (import)' and status = 'draft';
    results := array_append(results, (format('%s|contributor imports several drafts at once|%s', n = 2, n))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', R, 'role', 'authenticated')::text, true);
    select count(*) into n from public.entries where language_id = lo and meaning like '% (import)';
    results := array_append(results, (format('%s|imported drafts are hidden from other contributors|%s', n = 0, n))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', K, 'role', 'authenticated')::text, true);
    update public.entries set status = 'published' where language_id = lo and status = 'draft' and meaning like '% (import)';
    select string_agg(distinct status, ',') into s from public.entries where language_id = lo and created_by = K and meaning like '% (import)';
    results := array_append(results, (format('%s|contributor publishing imported drafts sends them for review|%s', s = 'pending', s))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', M, 'role', 'authenticated')::text, true);
    insert into public.entries (language_id, meaning, text, status) values (lo, 'sun (import)', 'सूर्य', 'draft'), (lo, 'moon (import)', 'चंद्र', 'draft');
    update public.entries set status = 'published' where language_id = lo and status = 'draft' and created_by = M and meaning like '% (import)';
    select string_agg(distinct status, ',') into s from public.entries where language_id = lo and created_by = M and meaning like '% (import)';
    results := array_append(results, (format('%s|maintainer publishes imported drafts straight away|%s', s = 'published', s))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', R, 'role', 'authenticated')::text, true);
    update public.entries set status = 'published' where language_id = lo and created_by = K and meaning like '% (import)';
    get diagnostics n = row_count;
    results := array_append(results, (format('%s|others cannot publish someone else’s imports|%s', n = 0, n))::text);

    -- ---------- speaker links: a one-time link for a native speaker, no account needed ----------
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    insert into public.speaker_links (language_id, label, message, wants, items)
    values (la, 'Aaji', 'Please record these for Priya', 'both', jsonb_build_array(
      jsonb_build_object('key', 'greet.hello', 'prompt', 'Hello'),
      jsonb_build_object('key', 'e:' || e1, 'prompt', 'Hello (again)'),
      jsonb_build_object('key', 'x:goodnight', 'prompt', 'Good night', 'hint', 'to a child')))
    returning id, token into sl, tok;
    select asked_by || ':' || status into s from public.speaker_links where id = sl;
    results := array_append(results, (format('%s|teacher creates a speaker link|%s', s = 'Aaji:open' and length(tok) >= 24, s))::text);
    failed := false;
    begin
      insert into public.speaker_links (language_id, items) values (la, '[{"key":"Bad Key!","prompt":"x"}]');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|a link''s word list is checked|', failed))::text);
    failed := false;
    begin
      insert into public.speaker_answers (link_id, item_key, text) values (sl, 'greet.hello', 'fake');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|teachers cannot write a speaker''s answers|', failed))::text);

    perform set_config('request.jwt.claims', json_build_object('sub', B, 'role', 'authenticated')::text, true);
    select count(*) into n from public.speaker_links where language_id = la;
    results := array_append(results, (format('%s|students don''t see the circle''s speaker links|%s', n = 0, n))::text);
    failed := false;
    begin
      insert into public.speaker_links (language_id, items) values (la, '[{"key":"a","prompt":"b"}]');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|students cannot create speaker links|', failed))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', D, 'role', 'authenticated')::text, true);
    select count(*) into n from public.speaker_links where id = sl;
    results := array_append(results, (format('%s|another teacher cannot see the link|%s', n = 0, n))::text);

    -- the speaker, not signed in
    perform set_config('role', 'anon', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    j := public.speaker_link_open(tok);
    results := array_append(results, (format('%s|the speaker opens the link without an account|%s',
      j->>'status' = 'open' and jsonb_array_length(j->'items') = 3 and j->'language'->>'name' = 'Konkani' and j->>'asked_by' = 'Aaji', j->>'status'))::text);
    results := array_append(results, (format('%s|a wrong link opens nothing|', public.speaker_link_open('not-the-token') is null))::text);
    failed := false;
    begin
      select count(*) into n from public.speaker_links;
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|without a token, nobody can list links|', failed))::text);
    failed := false;
    begin
      select count(*) into n from public.speaker_answers;
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|or read answers|', failed))::text);
    results := array_append(results, (format('%s|the speaker writes a word|', public.speaker_link_answer(tok, 'greet.hello', ' नमस्कार ', 'namaskar', '', null, null, null)))::text);
    insert into storage.objects (bucket_id, name) values ('speaker-audio', sl || '/e-1.webm');
    results := array_append(results, ('true|the speaker uploads a recording|')::text);
    select count(*) into n from storage.objects where bucket_id = 'speaker-audio' and name like sl || '/%';
    results := array_append(results, (format('%s|and can play it back|%s', n = 1, n))::text);
    results := array_append(results, (format('%s|and saves it with the word|', public.speaker_link_answer(tok, 'e:' || e1, '', '', 'Said slowly', null, sl || '/e-1.webm', 'audio/webm')))::text);
    results := array_append(results, (format('%s|the speaker skips a word they don''t know|', public.speaker_link_answer(tok, 'x:goodnight', '', '', '', 'unknown', null, null)))::text);
    failed := false;
    begin
      perform public.speaker_link_answer(tok, 'not.on.list', 'x', '', '', null, null, null);
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|only words on the list can be answered|', failed))::text);
    failed := false;
    begin
      perform public.speaker_link_answer(tok, 'greet.hello', '', '', '', null, la || '/' || e1 || '/a.webm', 'audio/webm');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|recordings must come from this link''s folder|', failed))::text);
    failed := false;
    begin
      insert into storage.objects (bucket_id, name) values ('speaker-audio', gen_random_uuid() || '/x.webm');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|uploads need an open link|', failed))::text);
    j := public.speaker_link_open(tok);
    results := array_append(results, (format('%s|answers come back when the speaker returns|%s answered',
      jsonb_array_length(j->'answers') = 3 and (j->>'answered')::int = 2, j->>'answered'))::text);
    failed := false;
    begin
      perform public.speaker_link_submit(tok);
    exception when others then failed := sqlerrm = 'Add your name first.';
    end;
    results := array_append(results, (format('%s|submitting needs the speaker''s name|', failed))::text);
    perform public.speaker_link_about(tok, ' Shanta Naik ', 'Malvan', false);
    failed := false;
    begin
      perform public.speaker_link_submit(tok);
    exception when others then failed := sqlerrm like 'Please agree%';
    end;
    results := array_append(results, (format('%s|and their agreement|', failed))::text);
    perform public.speaker_link_about(tok, ' Shanta Naik ', 'Malvan', true);
    results := array_append(results, (format('%s|the speaker submits|', public.speaker_link_submit(tok)))::text);
    j := public.speaker_link_open(tok);
    results := array_append(results, (format('%s|after submitting, the link shows only thanks|%s',
      j->>'status' = 'submitted' and jsonb_array_length(j->'items') = 0 and jsonb_array_length(j->'answers') = 0 and j->>'message' = '', j->>'status'))::text);
    results := array_append(results, (format('%s|and accepts no more changes|', not public.speaker_link_answer(tok, 'greet.hello', 'changed', '', '', null, null, null)))::text);
    failed := false;
    begin
      insert into storage.objects (bucket_id, name) values ('speaker-audio', sl || '/late.webm');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|or uploads|', failed))::text);

    -- the teacher reviews
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    select status || ':' || speaker_name || ':' || (opened_at is not null) || ':' || (submitted_at is not null) into s from public.speaker_links where id = sl;
    results := array_append(results, (format('%s|the teacher sees it was opened and submitted, and by whom|%s', s = 'submitted:Shanta Naik:true:true', s))::text);
    select count(*) into n from public.speaker_answers where link_id = sl;
    select text into s from public.speaker_answers where link_id = sl and item_key = 'greet.hello';
    results := array_append(results, (format('%s|the teacher reads the answers|%s answers, %s', n = 3 and s = 'नमस्कार', n, s))::text);
    select count(*) into n from storage.objects where bucket_id = 'speaker-audio' and name = sl || '/e-1.webm';
    results := array_append(results, (format('%s|and hears the recording|', n = 1))::text);
    update public.speaker_answers set review = 'added' where link_id = sl and item_key = 'greet.hello';
    get diagnostics n = row_count;
    results := array_append(results, (format('%s|the teacher marks an answer as added|', n = 1))::text);
    failed := false;
    begin
      update public.speaker_answers set text = 'edited' where link_id = sl;
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|but cannot change what the speaker said|', failed))::text);
    failed := false;
    begin
      update public.speaker_links set consent = true, speaker_name = 'Someone' where id = sl;
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|or speak for the speaker|', failed))::text);
    update public.speaker_links set status = 'open' where id = sl;
    select status || ':' || (submitted_at is null) into s from public.speaker_links where id = sl;
    results := array_append(results, (format('%s|the teacher can reopen a link|%s', s = 'open:true', s))::text);
    update public.speaker_links set status = 'submitted' where id = sl;
    select status into s from public.speaker_links where id = sl;
    results := array_append(results, (format('%s|only the speaker can submit|%s', s = 'open', s))::text);
    update public.speaker_links set status = 'closed' where id = sl;
    perform set_config('role', 'anon', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    j := public.speaker_link_open(tok);
    results := array_append(results, (format('%s|a closed link stays closed|%s',
      j->>'status' = 'closed' and not public.speaker_link_answer(tok, 'greet.hello', 'x', '', '', null, null, null), j->>'status'))::text);
    select count(*) into n from storage.objects where bucket_id = 'speaker-audio' and name like sl || '/%';
    results := array_append(results, (format('%s|its recordings are private again|%s', n = 0, n))::text);

    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', B, 'role', 'authenticated')::text, true);
    select count(*) into n from public.speaker_answers where link_id = sl;
    select count(*) + n into n from storage.objects where bucket_id = 'speaker-audio' and name like sl || '/%';
    results := array_append(results, (format('%s|students cannot read or hear a speaker''s answers|%s', n = 0, n))::text);

    -- a speaker who happens to be signed in to the app
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    insert into public.speaker_links (language_id, items) values (la, '[{"key":"greet.bye","prompt":"Goodbye"}]') returning id, token into sl2, tok2;
    perform set_config('request.jwt.claims', json_build_object('sub', C, 'role', 'authenticated')::text, true);
    perform public.speaker_link_answer(tok2, 'greet.bye', 'येतां', '', '', null, null, null);
    perform public.speaker_link_about(tok2, 'Ramesh', '', true);
    perform public.speaker_link_submit(tok2);
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    select status into s from public.speaker_links where id = sl2;
    results := array_append(results, (format('%s|a speaker who is signed in can submit too|%s', s = 'submitted', s))::text);

    perform set_config('request.jwt.claims', json_build_object('sub', M, 'role', 'authenticated')::text, true);
    insert into public.speaker_links (language_id, items) values (lo, '[{"key":"nature.rain","prompt":"Rain"}]');
    results := array_append(results, ('true|maintainers create links for open projects|')::text);
    perform set_config('request.jwt.claims', json_build_object('sub', K, 'role', 'authenticated')::text, true);
    failed := false;
    begin
      insert into public.speaker_links (language_id, items) values (lo, '[{"key":"nature.rain","prompt":"Rain"}]');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|contributors cannot|', failed))::text);

    -- ---------- voices: more than one speaker per word ----------
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    insert into public.voices (entry_id, language_id, speaker_name, speaker_place, audio_path, link_id)
    values (e1, la, 'Shanta Naik', 'Malvan', la || '/' || e1 || '/voice-1.webm', sl) returning id into v1;
    select created_by::text into s from public.voices where id = v1;
    results := array_append(results, (format('%s|teacher adds another voice to a word|', s = A::text))::text);
    insert into public.voices (entry_id, language_id, speaker_name, audio_path) values (e2, la, 'Draft voice', la || '/' || e2 || '/voice-2.webm');
    failed := false;
    begin
      insert into public.voices (entry_id, language_id, speaker_name, audio_path) values (e1, la, 'X', lo || '/' || e1 || '/v.webm');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|a voice''s recording must sit with its word|', failed))::text);
    failed := false;
    begin
      insert into public.voices (entry_id, language_id, speaker_name, audio_path) values (o1, la, 'X', la || '/' || o1 || '/v.webm');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|and belong to the same language|', failed))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', B, 'role', 'authenticated')::text, true);
    select count(*) into n from public.voices where language_id = la;
    results := array_append(results, (format('%s|students hear voices of published words only|%s', n = 1, n))::text);
    failed := false;
    begin
      insert into public.voices (entry_id, language_id, speaker_name, audio_path) values (e1, la, 'Me', la || '/' || e1 || '/voice-3.webm');
    exception when others then failed := true;
    end;
    results := array_append(results, (format('%s|students cannot add voices|', failed))::text);
    delete from public.voices where id = v1;
    get diagnostics n = row_count;
    results := array_append(results, (format('%s|or remove them|%s rows', n = 0, n))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', C, 'role', 'authenticated')::text, true);
    select count(*) into n from public.voices where language_id = la;
    results := array_append(results, (format('%s|outsiders hear no voices from a private circle|%s', n = 0, n))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', M, 'role', 'authenticated')::text, true);
    insert into public.voices (entry_id, language_id, speaker_name, audio_path)
    values (o1, lo, 'Ana', lo || '/' || o1 || '/voice-a.webm'), (o4, lo, 'Ben', lo || '/' || o4 || '/voice-b.webm');
    perform set_config('role', 'anon', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    select string_agg(speaker_name, ',') into s from public.voices where language_id = lo;
    results := array_append(results, (format('%s|anyone hears an open project''s voices, for published words|%s', s = 'Ana', s))::text);
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    delete from public.voices where id = v1;
    get diagnostics n = row_count;
    results := array_append(results, (format('%s|teacher removes a voice|%s rows', n = 1, n))::text);

    -- ---------- leaving ----------
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', A, 'role', 'authenticated')::text, true);
    delete from public.members where language_id = la and user_id = A;
    get diagnostics n = row_count;
    results := array_append(results, (format('%s|the owner cannot leave their own circle|', n = 0))::text);
    perform set_config('request.jwt.claims', json_build_object('sub', B, 'role', 'authenticated')::text, true);
    delete from public.members where language_id = la and user_id = B;
    select count(*) into n from public.entries where language_id = la;
    results := array_append(results, (format('%s|after leaving, the circle is hidden again|%s', n = 0, n))::text);

    raise exception 'rls_test_rollback';
  exception
    when raise_exception then
      if sqlerrm <> 'rls_test_rollback' then
        results := array_append(results, (format('false|unexpected error|%s', sqlerrm))::text);
      end if;
    when others then
      results := array_append(results, (format('false|unexpected error|%s (%s)', sqlerrm, sqlstate))::text);
  end;
  perform set_config('role', 'postgres', true);
  for rec in select split_part(x, '|', 1) as a, split_part(x, '|', 2) as b, split_part(x, '|', 3) as c from unnest(results) as x loop
    ok := rec.a in ('true', 't'); check_name := rec.b; detail := rec.c;
    return next;
  end loop;
end;
$fn$;

select * from pg_temp.rls_test();
