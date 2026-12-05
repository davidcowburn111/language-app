-- Supabase gives anon and authenticated every privilege on new tables in `public` by default, so the
-- column lists in the earlier migrations' grants had no effect: row-level security decided which rows
-- someone could change, but not which columns. This takes the defaults away and grants only the
-- columns the app writes, so, for example, a teacher can mark a speaker's answer as added but can't
-- change what the speaker said, and can't tick the speaker's consent for them.
--
-- Signed-out visitors keep read access to the older tables (row-level security shows them nothing
-- they shouldn't see), so screens that ask for, say, goals still get an empty list rather than an error.
revoke all on public.profiles, public.languages, public.members, public.invites, public.entries, public.goals,
  public.study_settings, public.reviews, public.speaker_links, public.speaker_answers, public.voices
  from anon, authenticated;

grant select on public.profiles, public.languages, public.members, public.invites, public.entries, public.goals,
  public.study_settings, public.reviews, public.voices to anon, authenticated;
grant select on public.speaker_links, public.speaker_answers to authenticated;

grant update (display_name) on public.profiles to authenticated;
grant insert (visibility, name, variant, region, explain_in, description, prompt_level, prompt_categories),
  update (name, variant, region, explain_in, description, prompt_level, prompt_categories, skipped_prompts),
  delete on public.languages to authenticated;
grant delete on public.members to authenticated;
grant update (revoked) on public.invites to authenticated;
grant insert (id, language_id, prompt_id, meaning, text, romanization, notes, category, kind, audio_path, audio_mime, status),
  update (prompt_id, meaning, text, romanization, notes, category, kind, audio_path, audio_mime, status, review_note),
  delete on public.entries to authenticated;
grant insert (id, language_id, title, why, target_date, template_id, items, shared, status),
  update (title, why, target_date, template_id, items, status),
  delete on public.goals to authenticated;
-- Saved with upsert: the insert and the update both name every column sent.
grant insert (user_id, language_id, study_days, daily_minutes, updated_at),
  update (user_id, language_id, study_days, daily_minutes, updated_at) on public.study_settings to authenticated;
grant insert (user_id, entry_id, language_id, box, due_on, first_seen, reps, lapses, updated_at),
  update (user_id, entry_id, language_id, box, due_on, first_seen, reps, lapses, updated_at),
  delete on public.reviews to authenticated;
grant insert (language_id, label, message, wants, items), update (label, status), delete on public.speaker_links to authenticated;
grant update (review) on public.speaker_answers to authenticated;
grant insert (entry_id, language_id, speaker_name, speaker_place, text, romanization, audio_path, audio_mime, link_id),
  delete on public.voices to authenticated;
