/** The real backend: Supabase (accounts, Postgres with row-level security, Storage for recordings). */
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_KEY, SUPABASE_URL } from '../config/backend';
import { isNative } from '../platform';
import { fileSafe } from '../domain/speakerLinks';
import { SPEAKER_AUDIO } from './types';
import type {
  AnswerReview,
  Api,
  AuthEvent,
  ContributeResult,
  Entry,
  EntryInput,
  Goal,
  GoalInput,
  Invite,
  InviteInfo,
  Member,
  OpenedLink,
  Review,
  Role,
  Space,
  SpaceInput,
  SpacePatch,
  SpaceSummary,
  SpeakerAnswer,
  SpeakerAnswerDraft,
  SpeakerLink,
  SpeakerLinkInput,
  StudySettings,
  User,
  Voice,
  VoiceInput,
} from './types';

let clientP: Promise<SupabaseClient> | null = null;
function client(): Promise<SupabaseClient> {
  return (clientP ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'langapp-auth' },
    }),
  ));
}

export function friendlyError(e: { message?: string; code?: string } | null | undefined): string {
  const m = e?.message ?? 'Something went wrong';
  const code = e?.code ?? '';
  if (code === 'email_address_not_authorized' || /not authorized/i.test(m))
    return "The account server can't send email to that address yet. The app owner needs to set up email sending in Supabase.";
  if (code === 'over_email_send_rate_limit' || /rate limit/i.test(m)) return 'Too many emails were sent in the last hour. Try again later.';
  if (code === 'invalid_credentials' || /invalid login/i.test(m)) return 'Wrong email or password.';
  if (code === 'email_not_confirmed' || /not confirmed/i.test(m)) return 'Please confirm your email first: check your inbox for the link.';
  if (code === 'user_already_exists' || /already registered/i.test(m)) return 'There is already an account with that email. Sign in instead.';
  if (/fetch|network/i.test(m)) return 'No connection to the server. Check your signal and try again.';
  return m;
}

function check<T>(r: { data: T; error: { message?: string; code?: string } | null }): T {
  if (r.error) throw new Error(friendlyError(r.error));
  return r.data;
}

/**
 * Where email links (confirm account, reset password) send people after Supabase checks them. In the
 * Android app that's the app itself (the languageapp://auth link, see AndroidManifest.xml); on the
 * website it's the website. Both must be listed under Redirect URLs in Supabase's auth settings.
 */
export const APP_AUTH_LINK = 'languageapp://auth';
const redirectTo = () => (isNative ? APP_AUTH_LINK : `${location.origin}${import.meta.env.BASE_URL}`);
const HANDLED_LINK = 'langapp.handledLink';

const toUser = (u: { id: string; email?: string; user_metadata?: Record<string, unknown> } | null | undefined, name?: string): User | null =>
  u ? { id: u.id, email: u.email ?? '', displayName: name ?? String(u.user_metadata?.display_name ?? '') } : null;

const toSummary = (r: Record<string, unknown>): SpaceSummary => ({
  ...(r as unknown as Space),
  my_role: (r.my_role as Role | null) ?? null,
  entry_count: Number(r.entry_count ?? 0),
  member_count: Number(r.member_count ?? 0),
});

const ENTRY_FIELDS = 'id, language_id, prompt_id, meaning, text, romanization, notes, category, kind, audio_path, audio_mime, status, review_note, created_by, author_name, source_entry_id, created_at, updated_at';

function extFor(mime: string): string {
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mp4') || mime.includes('aac')) return 'm4a';
  if (mime.includes('mpeg')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  return 'audio';
}

const urlCache = new Map<string, { url: string; until: number }>();

const LINK_FIELDS = 'id, language_id, token, created_by, asked_by, label, message, wants, items, status, speaker_name, speaker_place, consent, opened_at, submitted_at, created_at';
const VOICE_FIELDS = 'id, entry_id, language_id, speaker_name, speaker_place, text, romanization, audio_path, audio_mime, link_id, created_by, created_at';
const randomPart = () => Math.random().toString(36).slice(2, 8);

/**
 * Copy a speaker's recording into the audio bucket, next to its word ({language}/{entry}/…), so it
 * follows the word's access rules and outlives the link. Falls back to download + upload.
 */
async function copySpeakerAudio(sb: SupabaseClient, from: string, entry: Entry, prefix: string, mime: string): Promise<string> {
  const ext = from.includes('.') ? from.split('.').pop()! : extFor(mime);
  const dest = `${entry.language_id}/${entry.id}/${prefix}-${Date.now().toString(36)}${randomPart()}.${ext}`;
  const copied = await sb.storage.from('speaker-audio').copy(from, dest, { destinationBucket: 'audio' });
  if (copied.error) {
    const blob = check(await sb.storage.from('speaker-audio').download(from)) as Blob;
    check(await sb.storage.from('audio').upload(dest, blob, { contentType: mime.split(';')[0]!.trim() || 'audio/webm', upsert: false }));
  }
  return dest;
}

/** Remove everything in a link's folder of speaker recordings. */
async function removeLinkFolder(sb: SupabaseClient, linkId: string) {
  const files = await sb.storage.from('speaker-audio').list(linkId, { limit: 1000 });
  const names = (files.data ?? []).map((f) => `${linkId}/${f.name}`);
  for (let i = 0; i < names.length; i += 100) await sb.storage.from('speaker-audio').remove(names.slice(i, i + 100));
}

export class SupabaseApi implements Api {
  readonly kind = 'supabase' as const;
  private profileName: string | null = null;

  async currentUser(): Promise<User | null> {
    const sb = await client();
    const { data } = await sb.auth.getSession();
    const u = data.session?.user;
    if (!u) return null;
    if (this.profileName === null) {
      const { data: p } = await sb.from('profiles').select('display_name').eq('id', u.id).maybeSingle();
      this.profileName = (p?.display_name as string | undefined) ?? '';
    }
    return toUser(u, this.profileName || String(u.user_metadata?.display_name ?? ''));
  }

  onAuthChange(cb: (user: User | null, event: AuthEvent) => void): void {
    void client().then((sb) =>
      sb.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT') this.profileName = null;
        const ev: AuthEvent | null = event === 'INITIAL_SESSION' ? 'INITIAL' : event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'PASSWORD_RECOVERY' ? event : null;
        if (!ev) return;
        // Don't call Supabase inside this callback (it would deadlock); look the profile up afterwards.
        setTimeout(() => void this.currentUser().then((u) => cb(u ?? toUser(session?.user), ev)), 0);
      }),
    );
    if (isNative) void client().then((sb) => this.listenForAuthLinks(sb, cb));
  }

  /** Android app: an email link opened the app (languageapp://auth#access_token=…): sign in with it. */
  private async listenForAuthLinks(sb: SupabaseClient, cb: (user: User | null, event: AuthEvent) => void) {
    const { App } = await import('@capacitor/app');
    const handle = async (url: string | undefined) => {
      if (!url?.startsWith(APP_AUTH_LINK) || sessionStorage.getItem(HANDLED_LINK) === url) return;
      sessionStorage.setItem(HANDLED_LINK, url);
      // Supabase puts the result after # (sometimes ?): tokens, or an error such as an expired link.
      const params = new URLSearchParams(url.slice(APP_AUTH_LINK.length).replace(/^[/?#]+/, '').replace('#', '&'));
      const access_token = params.get('access_token');
      const refresh_token = params.get('refresh_token');
      const failed = params.has('error') || params.has('error_code') || !access_token || !refresh_token || !!(await sb.auth.setSession({ access_token, refresh_token })).error;
      if (failed) cb(await this.currentUser(), 'LINK_ERROR');
      else if (params.get('type') === 'recovery') cb(await this.currentUser(), 'PASSWORD_RECOVERY');
    };
    await App.addListener('appUrlOpen', (e) => void handle(e.url));
    await handle((await App.getLaunchUrl())?.url);
  }

  async signUp(email: string, password: string, displayName: string) {
    const sb = await client();
    const r = await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo(), data: { display_name: displayName } } });
    if (r.error) throw new Error(friendlyError(r.error));
    return { needsConfirm: !r.data.session };
  }

  async signIn(email: string, password: string) {
    const sb = await client();
    const r = await sb.auth.signInWithPassword({ email, password });
    if (r.error) throw new Error(friendlyError(r.error));
  }

  async signOut() {
    const sb = await client();
    await sb.auth.signOut({ scope: 'local' }).catch(() => undefined);
    this.profileName = null;
  }

  async sendPasswordReset(email: string) {
    const sb = await client();
    const r = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectTo() });
    if (r.error) throw new Error(friendlyError(r.error));
  }

  async setNewPassword(password: string) {
    const sb = await client();
    const r = await sb.auth.updateUser({ password });
    if (r.error) throw new Error(friendlyError(r.error));
  }

  async setDisplayName(name: string) {
    const sb = await client();
    const { data } = await sb.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw new Error('Not signed in');
    check(await sb.from('profiles').update({ display_name: name }).eq('id', id));
    await sb.auth.updateUser({ data: { display_name: name } });
    this.profileName = name;
  }

  // ---------------- spaces
  async mySpaces() {
    const sb = await client();
    return (check(await sb.rpc('list_spaces', { mode: 'mine', q: '' })) as Record<string, unknown>[]).map(toSummary);
  }

  async exploreOpen(query: string) {
    const sb = await client();
    return (check(await sb.rpc('list_spaces', { mode: 'explore', q: query.trim() })) as Record<string, unknown>[]).map(toSummary);
  }

  async getSpace(id: string) {
    const sb = await client();
    const [summary, bank] = await Promise.all([
      sb.rpc('get_space', { space_id: id }),
      sb.from('languages').select('prompt_level, prompt_categories, skipped_prompts').eq('id', id).maybeSingle(),
    ]);
    const rows = check(summary) as Record<string, unknown>[];
    return rows[0] ? { ...toSummary(rows[0]), ...((check(bank) as Partial<Space> | null) ?? {}) } : null;
  }

  async createSpace(input: SpaceInput): Promise<Space> {
    const sb = await client();
    return check(await sb.from('languages').insert(input).select().single()) as Space;
  }

  async updateSpace(id: string, patch: SpacePatch) {
    const sb = await client();
    const rows = check(await sb.from('languages').update(patch).eq('id', id).select('id')) as unknown[];
    if (!rows.length) throw new Error('Only teachers and maintainers can change this.');
  }

  async skipPrompts(spaceId: string, promptIds: string[], skip: boolean) {
    const sb = await client();
    const list = check(await sb.rpc('skip_prompts', { space_id: spaceId, prompt_ids: promptIds, skip })) as string[] | null;
    if (!list) throw new Error('Only teachers and maintainers can change the word bank.');
    return list;
  }

  async deleteSpace(id: string) {
    const sb = await client();
    // Recordings aren't removed by the database cascade: delete them first.
    const paths = (check(await sb.from('entries').select('audio_path').eq('language_id', id).not('audio_path', 'is', null)) as { audio_path: string }[]).map((r) => r.audio_path);
    paths.push(...(check(await sb.from('voices').select('audio_path').eq('language_id', id)) as { audio_path: string }[]).map((r) => r.audio_path));
    for (let i = 0; i < paths.length; i += 100) await sb.storage.from('audio').remove(paths.slice(i, i + 100));
    for (const l of check(await sb.from('speaker_links').select('id').eq('language_id', id)) as { id: string }[]) await removeLinkFolder(sb, l.id);
    check(await sb.from('languages').delete().eq('id', id));
  }

  async joinOpen(id: string) {
    const sb = await client();
    check(await sb.rpc('join_open', { space_id: id }));
  }

  async leaveSpace(id: string) {
    const user = await this.currentUser();
    if (!user) return;
    const sb = await client();
    check(await sb.rpc('remove_member', { space_id: id, member_id: user.id }));
  }

  async members(spaceId: string): Promise<Member[]> {
    const sb = await client();
    return check(await sb.rpc('space_members', { space_id: spaceId })) as Member[];
  }

  async setMemberRole(spaceId: string, userId: string, role: Role) {
    const sb = await client();
    check(await sb.rpc('set_member_role', { space_id: spaceId, member_id: userId, new_role: role }));
  }

  async removeMember(spaceId: string, userId: string) {
    const sb = await client();
    check(await sb.rpc('remove_member', { space_id: spaceId, member_id: userId }));
  }

  // ---------------- invites
  async createInvite(spaceId: string, role: 'teacher' | 'student'): Promise<Invite> {
    const sb = await client();
    return check(await sb.rpc('create_invite', { space_id: spaceId, invite_role: role })) as Invite;
  }

  async listInvites(spaceId: string): Promise<Invite[]> {
    const sb = await client();
    return check(await sb.from('invites').select('code, language_id, role, expires_at, revoked, uses, created_at').eq('language_id', spaceId).order('created_at', { ascending: false })) as Invite[];
  }

  async revokeInvite(code: string) {
    const sb = await client();
    check(await sb.from('invites').update({ revoked: true }).eq('code', code));
  }

  async inviteInfo(code: string): Promise<InviteInfo | null> {
    const sb = await client();
    const rows = check(await sb.rpc('invite_info', { invite_code: code })) as InviteInfo[];
    return rows[0] ?? null;
  }

  async redeemInvite(code: string): Promise<string> {
    const sb = await client();
    return check(await sb.rpc('redeem_invite', { invite_code: code })) as string;
  }

  // ---------------- entries
  async entries(spaceId: string): Promise<Entry[]> {
    const sb = await client();
    const out: Entry[] = [];
    for (let from = 0; ; from += 1000) {
      const page = check(await sb.from('entries').select(ENTRY_FIELDS).eq('language_id', spaceId).order('created_at').range(from, from + 999)) as Entry[];
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }

  async saveEntry(input: EntryInput): Promise<Entry> {
    const sb = await client();
    const { id, language_id, ...fields } = input;
    if (id) return check(await sb.from('entries').update(fields).eq('id', id).select(ENTRY_FIELDS).single()) as Entry;
    return check(await sb.from('entries').insert({ language_id, ...fields }).select(ENTRY_FIELDS).single()) as Entry;
  }

  async importEntries(spaceId: string, inputs: EntryInput[]): Promise<Entry[]> {
    const sb = await client();
    const out: Entry[] = [];
    for (let i = 0; i < inputs.length; i += 200) {
      const rows = inputs.slice(i, i + 200).map(({ id: _id, ...fields }) => ({ ...fields, language_id: spaceId, status: 'draft' }));
      out.push(...(check(await sb.from('entries').insert(rows).select(ENTRY_FIELDS)) as Entry[]));
    }
    return out;
  }

  async publishDrafts(spaceId: string, entryIds: string[]): Promise<Entry[]> {
    const sb = await client();
    const out: Entry[] = [];
    // The database turns this into "pending" for people whose additions need review.
    for (let i = 0; i < entryIds.length; i += 100) {
      const ids = entryIds.slice(i, i + 100);
      out.push(...(check(await sb.from('entries').update({ status: 'published' }).eq('language_id', spaceId).eq('status', 'draft').in('id', ids).select(ENTRY_FIELDS)) as Entry[]));
    }
    return out;
  }

  async deleteEntry(id: string) {
    const sb = await client();
    const row = check(await sb.from('entries').select('audio_path').eq('id', id).maybeSingle()) as { audio_path: string | null } | null;
    const voices = check(await sb.from('voices').select('audio_path').eq('entry_id', id)) as { audio_path: string }[];
    check(await sb.from('entries').delete().eq('id', id));
    const files = [row?.audio_path, ...voices.map((v) => v.audio_path)].filter(Boolean) as string[];
    if (files.length) await sb.storage.from('audio').remove(files);
  }

  async reviewEntry(id: string, approve: boolean, note: string) {
    const sb = await client();
    check(await sb.from('entries').update({ status: approve ? 'published' : 'rejected', review_note: note }).eq('id', id));
  }

  async uploadAudio(entry: Entry, blob: Blob, mime: string): Promise<Entry> {
    const sb = await client();
    const base = mime.split(';')[0]!.trim() || 'audio/webm';
    const path = `${entry.language_id}/${entry.id}/${Date.now().toString(36)}.${extFor(base)}`;
    check(await sb.storage.from('audio').upload(path, blob, { contentType: base, upsert: false }));
    const updated = check(await sb.from('entries').update({ audio_path: path, audio_mime: base }).eq('id', entry.id).select(ENTRY_FIELDS).single()) as Entry;
    if (entry.audio_path && entry.audio_path !== path) await sb.storage.from('audio').remove([entry.audio_path]);
    return updated;
  }

  async removeAudio(entry: Entry): Promise<Entry> {
    const sb = await client();
    const updated = check(await sb.from('entries').update({ audio_path: null, audio_mime: null }).eq('id', entry.id).select(ENTRY_FIELDS).single()) as Entry;
    if (entry.audio_path) await sb.storage.from('audio').remove([entry.audio_path]);
    return updated;
  }

  async audioUrl(path: string): Promise<string> {
    const hit = urlCache.get(path);
    if (hit && hit.until > Date.now()) return hit.url;
    const sb = await client();
    const speaker = path.startsWith(SPEAKER_AUDIO);
    const r = await sb.storage.from(speaker ? 'speaker-audio' : 'audio').createSignedUrl(speaker ? path.slice(SPEAKER_AUDIO.length) : path, 3600);
    if (r.error || !r.data) throw new Error(friendlyError(r.error));
    urlCache.set(path, { url: r.data.signedUrl, until: Date.now() + 50 * 60_000 });
    return r.data.signedUrl;
  }

  async contributeEntries(entryIds: string[], targetSpaceId: string): Promise<ContributeResult> {
    const sb = await client();
    const rows = check(await sb.rpc('contribute_entries', { entry_ids: entryIds, target: targetSpaceId })) as {
      source_id: string;
      new_id: string;
      source_audio_path: string | null;
      audio_mime: string | null;
      status: Entry['status'];
    }[];
    // Copy each recording next to its new entry.
    for (const r of rows) {
      if (!r.source_audio_path) continue;
      const file = r.source_audio_path.split('/').pop()!;
      const dest = `${targetSpaceId}/${r.new_id}/${file}`;
      const copied = await sb.storage.from('audio').copy(r.source_audio_path, dest);
      if (!copied.error) await sb.from('entries').update({ audio_path: dest, audio_mime: r.audio_mime }).eq('id', r.new_id);
    }
    return { copied: rows.length, status: rows[0]?.status ?? 'pending' };
  }

  // ---------------- goals, settings, progress
  async goals(spaceId: string): Promise<Goal[]> {
    const sb = await client();
    return check(await sb.from('goals').select('id, language_id, title, why, target_date, template_id, items, shared, status, created_by, created_at').eq('language_id', spaceId).order('created_at', { ascending: false })) as Goal[];
  }

  async saveGoal(input: GoalInput): Promise<Goal> {
    const sb = await client();
    const { id, language_id, shared, ...fields } = input;
    if (id) return check(await sb.from('goals').update(fields).eq('id', id).select().single()) as Goal;
    return check(await sb.from('goals').insert({ language_id, shared, ...fields }).select().single()) as Goal;
  }

  async deleteGoal(id: string) {
    const sb = await client();
    check(await sb.from('goals').delete().eq('id', id));
  }

  async studySettings(spaceId: string): Promise<StudySettings[]> {
    const sb = await client();
    return check(await sb.from('study_settings').select('user_id, language_id, study_days, daily_minutes').eq('language_id', spaceId)) as StudySettings[];
  }

  async saveStudySettings(spaceId: string, days: number[], minutes: number) {
    const user = await this.currentUser();
    if (!user) throw new Error('Not signed in');
    const sb = await client();
    check(await sb.from('study_settings').upsert({ user_id: user.id, language_id: spaceId, study_days: days, daily_minutes: minutes, updated_at: new Date().toISOString() }));
  }

  async reviews(spaceId: string): Promise<Review[]> {
    const sb = await client();
    const out: Review[] = [];
    for (let from = 0; ; from += 1000) {
      const page = check(await sb.from('reviews').select('user_id, entry_id, language_id, box, due_on, first_seen, reps, lapses, updated_at').eq('language_id', spaceId).range(from, from + 999)) as Review[];
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }

  async saveReview(review: Review) {
    const sb = await client();
    check(await sb.from('reviews').upsert({ ...review, updated_at: new Date().toISOString() }));
  }

  // ---------------- speaker links: the teacher's side
  async speakerLinks(spaceId: string) {
    const sb = await client();
    return check(await sb.from('speaker_links').select(LINK_FIELDS).eq('language_id', spaceId).order('created_at', { ascending: false })) as SpeakerLink[];
  }

  async createSpeakerLink(input: SpeakerLinkInput) {
    const sb = await client();
    return check(await sb.from('speaker_links').insert(input).select(LINK_FIELDS).single()) as SpeakerLink;
  }

  async setSpeakerLinkStatus(linkId: string, status: 'open' | 'closed') {
    const sb = await client();
    return check(await sb.from('speaker_links').update({ status }).eq('id', linkId).select(LINK_FIELDS).single()) as SpeakerLink;
  }

  async deleteSpeakerLink(linkId: string) {
    const sb = await client();
    await removeLinkFolder(sb, linkId);
    check(await sb.from('speaker_links').delete().eq('id', linkId));
  }

  async speakerAnswers(linkIds: string[]) {
    const sb = await client();
    const out: SpeakerAnswer[] = [];
    for (let i = 0; i < linkIds.length; i += 100) {
      out.push(...(check(await sb.from('speaker_answers').select('*').in('link_id', linkIds.slice(i, i + 100))) as SpeakerAnswer[]));
    }
    return out;
  }

  async markSpeakerAnswer(linkId: string, itemKey: string, review: AnswerReview) {
    const sb = await client();
    check(await sb.from('speaker_answers').update({ review }).eq('link_id', linkId).eq('item_key', itemKey));
  }

  async useSpeakerAudio(entry: Entry, speakerAudioPath: string, mime: string): Promise<Entry> {
    const sb = await client();
    const base = mime.split(';')[0]!.trim() || 'audio/webm';
    const path = await copySpeakerAudio(sb, speakerAudioPath, entry, 'speaker', base);
    const updated = check(await sb.from('entries').update({ audio_path: path, audio_mime: base }).eq('id', entry.id).select(ENTRY_FIELDS).single()) as Entry;
    if (entry.audio_path && entry.audio_path !== path) await sb.storage.from('audio').remove([entry.audio_path]);
    return updated;
  }

  // ---------------- voices
  async voices(spaceId: string) {
    const sb = await client();
    return check(await sb.from('voices').select(VOICE_FIELDS).eq('language_id', spaceId).order('created_at')) as Voice[];
  }

  async addVoice(input: VoiceInput, speakerAudioPath: string, mime: string): Promise<Voice> {
    const sb = await client();
    const base = mime.split(';')[0]!.trim() || 'audio/webm';
    const path = await copySpeakerAudio(sb, speakerAudioPath, input.entry, 'voice', base);
    const row = {
      entry_id: input.entry.id,
      language_id: input.entry.language_id,
      speaker_name: input.speaker_name.slice(0, 80),
      speaker_place: input.speaker_place.slice(0, 120),
      text: input.text.slice(0, 1000),
      romanization: input.romanization.slice(0, 1000),
      audio_path: path,
      audio_mime: base,
      link_id: input.link_id,
    };
    const r = await sb.from('voices').insert(row).select(VOICE_FIELDS).single();
    if (r.error) await sb.storage.from('audio').remove([path]);
    return check(r) as Voice;
  }

  async deleteVoice(voice: Voice) {
    const sb = await client();
    check(await sb.from('voices').delete().eq('id', voice.id));
    await sb.storage.from('audio').remove([voice.audio_path]);
  }

  // ---------------- speaker links: the speaker's side (no account)
  async openSpeakerLink(token: string) {
    const sb = await client();
    return (check(await sb.rpc('speaker_link_open', { link_token: token })) as OpenedLink | null) ?? null;
  }

  async saveSpeakerAbout(token: string, name: string, place: string, consent: boolean) {
    const sb = await client();
    return check(await sb.rpc('speaker_link_about', { link_token: token, speaker: name, place, agree: consent })) as boolean;
  }

  async saveSpeakerAnswer(token: string, a: SpeakerAnswerDraft) {
    const sb = await client();
    return check(
      await sb.rpc('speaker_link_answer', {
        link_token: token,
        answer_key: a.item_key,
        answer_text: a.text,
        answer_roman: a.romanization,
        answer_note: a.note,
        answer_skip: a.skipped,
        audio_file: a.audio_path,
        audio_type: a.audio_mime,
      }),
    ) as boolean;
  }

  async uploadSpeakerAudio(linkId: string, itemKey: string, blob: Blob, mime: string) {
    const sb = await client();
    const base = mime.split(';')[0]!.trim() || 'audio/webm';
    const path = `${linkId}/${fileSafe(itemKey)}-${Date.now().toString(36)}${randomPart()}.${extFor(base)}`;
    check(await sb.storage.from('speaker-audio').upload(path, blob, { contentType: base, upsert: false }));
    return path;
  }

  async submitSpeakerLink(token: string) {
    const sb = await client();
    return check(await sb.rpc('speaker_link_submit', { link_token: token })) as boolean;
  }
}
