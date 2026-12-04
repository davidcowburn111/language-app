-- Access-rule tests against the real database. Everything runs inside one function whose changes
-- are rolled back at the end, so no test users or data are left behind.
-- Run in the Supabase SQL editor (or via the Management API); it returns one row per check.
--
-- People: A = teacher of a private Malvani Konkani circle, B = A's student, C = signed-in outsider,
-- D = teacher of a *different* private Konkani circle, M = maintainer of an open project,
-- K = contributor there, R = trusted contributor there, anon = not signed in.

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
