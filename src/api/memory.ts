/**
 * An in-browser stand-in for the server, used by the end-to-end tests (VITE_BACKEND=memory).
 * Data lives in localStorage so the tests can sign in as different people in one browser.
 * It applies the same access rules as the database (see supabase/migrations), using
 * src/domain/permissions.ts.
 */
import { can, creatorRole, effectiveStatus } from '../domain/permissions';
import { generateCode } from '../domain/invite';
import { answerFilled, MAX_LINK_ITEMS } from '../domain/speakerLinks';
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
  LinkItem,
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

interface MemUser {
  id: string;
  email: string;
  password: string;
  displayName: string;
}
interface MemMember {
  language_id: string;
  user_id: string;
  role: Role;
  joined_at: string;
}
interface MemInvite extends Invite {
  created_by: string;
  max_uses: number;
}
interface DB {
  users: MemUser[];
  spaces: Space[];
  members: MemMember[];
  invites: MemInvite[];
  entries: Entry[];
  goals: Goal[];
  settings: StudySettings[];
  reviews: Review[];
  links: SpeakerLink[];
  answers: SpeakerAnswer[];
  voices: Voice[];
}

const KEY = 'langapp.memdb';
const SESSION = 'langapp.memsession';
const AUDIO = 'langapp.memaudio.';

const empty = (): DB => ({ users: [], spaces: [], members: [], invites: [], entries: [], goals: [], settings: [], reviews: [], links: [], answers: [], voices: [] });

/** Same rule as private.valid_link_items in the database. */
function validItems(items: LinkItem[]): boolean {
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_LINK_ITEMS) return false;
  const keys = new Set<string>();
  for (const i of items) {
    if (!/^[a-z0-9:._-]{1,80}$/.test(i.key ?? '') || keys.has(i.key)) return false;
    if (!i.prompt || i.prompt.length > 300 || (i.hint ?? '').length > 300) return false;
    keys.add(i.key);
  }
  return true;
}

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const delay = () => new Promise((r) => setTimeout(r, 15));

export class MemoryApi implements Api {
  readonly kind = 'memory' as const;
  private db: DB;
  private listeners: ((u: User | null, e: AuthEvent) => void)[] = [];

  constructor() {
    try {
      this.db = { ...empty(), ...(JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {}) };
    } catch {
      this.db = empty();
    }
  }

  private save() {
    localStorage.setItem(KEY, JSON.stringify(this.db));
  }

  private uid(): string | null {
    return localStorage.getItem(SESSION);
  }

  private me(): string {
    const id = this.uid();
    if (!id) throw new Error('Please sign in first.');
    return id;
  }

  private user(id: string | null): User | null {
    const u = this.db.users.find((x) => x.id === id);
    return u ? { id: u.id, email: u.email, displayName: u.displayName } : null;
  }

  private role(spaceId: string, userId = this.uid()): Role | null {
    return this.db.members.find((m) => m.language_id === spaceId && m.user_id === userId)?.role ?? null;
  }

  private space(id: string): Space {
    const s = this.db.spaces.find((x) => x.id === id);
    if (!s) throw new Error('That space no longer exists.');
    return s;
  }

  private visibleEntry(e: Entry, uid: string | null): boolean {
    const role = this.role(e.language_id, uid);
    const open = this.space(e.language_id).visibility === 'open';
    return (e.status === 'published' && (open || !!role)) || (!!role && e.created_by === uid) || can(role, 'review');
  }

  private summary(s: Space): SpaceSummary {
    return {
      ...clone(s),
      my_role: this.role(s.id),
      entry_count: this.db.entries.filter((e) => e.language_id === s.id && e.status === 'published').length,
      member_count: this.db.members.filter((m) => m.language_id === s.id).length,
    };
  }

  private emit(event: AuthEvent) {
    const u = this.user(this.uid());
    for (const l of this.listeners) setTimeout(() => l(u, event), 0);
  }

  // ---------------- accounts
  async currentUser() {
    return this.user(this.uid());
  }

  onAuthChange(cb: (user: User | null, event: AuthEvent) => void) {
    this.listeners.push(cb);
    setTimeout(() => cb(this.user(this.uid()), 'INITIAL'), 0);
  }

  async signUp(email: string, password: string, displayName: string) {
    await delay();
    const e = email.trim().toLowerCase();
    if (this.db.users.some((u) => u.email === e)) throw new Error('There is already an account with that email. Sign in instead.');
    if (password.length < 6) throw new Error('Password should be at least 6 characters.');
    const u: MemUser = { id: uuid(), email: e, password, displayName: displayName.trim() || e.split('@')[0]! };
    this.db.users.push(u);
    this.save();
    localStorage.setItem(SESSION, u.id);
    this.emit('SIGNED_IN');
    return { needsConfirm: false };
  }

  async signIn(email: string, password: string) {
    await delay();
    const u = this.db.users.find((x) => x.email === email.trim().toLowerCase() && x.password === password);
    if (!u) throw new Error('Wrong email or password.');
    localStorage.setItem(SESSION, u.id);
    this.emit('SIGNED_IN');
  }

  async signOut() {
    localStorage.removeItem(SESSION);
    this.emit('SIGNED_OUT');
  }

  async sendPasswordReset() {
    await delay();
  }

  async setNewPassword(password: string) {
    const u = this.db.users.find((x) => x.id === this.me())!;
    u.password = password;
    this.save();
  }

  async setDisplayName(name: string) {
    const u = this.db.users.find((x) => x.id === this.me())!;
    u.displayName = name;
    this.save();
  }

  // ---------------- spaces
  async mySpaces() {
    await delay();
    const uid = this.uid();
    return this.db.spaces
      .filter((s) => this.db.members.some((m) => m.language_id === s.id && m.user_id === uid))
      .map((s) => this.summary(s))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async exploreOpen(query: string) {
    await delay();
    const q = query.trim().toLowerCase();
    return this.db.spaces
      .filter((s) => s.visibility === 'open' && (!q || [s.name, s.variant, s.region].some((t) => t.toLowerCase().includes(q))))
      .map((s) => this.summary(s));
  }

  async getSpace(id: string) {
    await delay();
    const s = this.db.spaces.find((x) => x.id === id);
    if (!s || (s.visibility === 'private' && !this.role(id))) return null;
    return this.summary(s);
  }

  async createSpace(input: SpaceInput) {
    await delay();
    const uid = this.me();
    const s: Space = { id: uuid(), owner_id: uid, license: 'CC BY-SA 4.0', created_at: now(), prompt_level: 2, prompt_categories: [], skipped_prompts: [], ...input, name: input.name.trim() };
    if (!s.name) throw new Error('Give the language a name.');
    this.db.spaces.push(s);
    this.db.members.push({ language_id: s.id, user_id: uid, role: creatorRole(s.visibility), joined_at: now() });
    this.save();
    return clone(s);
  }

  async skipPrompts(spaceId: string, promptIds: string[], skip: boolean) {
    await delay();
    if (!can(this.role(spaceId), 'review')) throw new Error('Only teachers and maintainers can change the word bank.');
    const s = this.space(spaceId);
    const now = new Set(s.skipped_prompts ?? []);
    for (const id of promptIds) {
      if (skip) now.add(id);
      else now.delete(id);
    }
    s.skipped_prompts = [...now].sort();
    this.save();
    return [...s.skipped_prompts];
  }

  async updateSpace(id: string, patch: SpacePatch) {
    if (!can(this.role(id), 'review')) throw new Error('Only teachers and maintainers can change this.');
    Object.assign(this.space(id), patch);
    this.save();
  }

  async deleteSpace(id: string) {
    if (this.space(id).owner_id !== this.me()) throw new Error('Only the owner can delete this.');
    const db = this.db;
    db.spaces = db.spaces.filter((s) => s.id !== id);
    db.members = db.members.filter((m) => m.language_id !== id);
    db.invites = db.invites.filter((i) => i.language_id !== id);
    db.entries = db.entries.filter((e) => e.language_id !== id);
    db.goals = db.goals.filter((g) => g.language_id !== id);
    db.reviews = db.reviews.filter((r) => r.language_id !== id);
    db.settings = db.settings.filter((s) => s.language_id !== id);
    const links = new Set(db.links.filter((l) => l.language_id === id).map((l) => l.id));
    db.links = db.links.filter((l) => !links.has(l.id));
    db.answers = db.answers.filter((a) => !links.has(a.link_id));
    db.voices = db.voices.filter((v) => v.language_id !== id);
    this.save();
  }

  async joinOpen(id: string) {
    const uid = this.me();
    if (this.space(id).visibility !== 'open') throw new Error('not an open project');
    if (!this.role(id)) this.db.members.push({ language_id: id, user_id: uid, role: 'contributor', joined_at: now() });
    this.save();
  }

  async leaveSpace(id: string) {
    await this.removeMember(id, this.me());
  }

  async members(spaceId: string): Promise<Member[]> {
    if (!this.role(spaceId)) return [];
    const rank = (r: Role) => (r === 'teacher' || r === 'maintainer' ? 0 : r === 'trusted' ? 1 : 2);
    return this.db.members
      .filter((m) => m.language_id === spaceId)
      .map((m) => ({ user_id: m.user_id, role: m.role, joined_at: m.joined_at, display_name: this.user(m.user_id)?.displayName ?? '' }))
      .sort((a, b) => rank(a.role) - rank(b.role) || a.joined_at.localeCompare(b.joined_at));
  }

  async setMemberRole(spaceId: string, userId: string, role: Role) {
    const me = this.me();
    const s = this.space(spaceId);
    const m = this.db.members.find((x) => x.language_id === spaceId && x.user_id === userId);
    if (!m) throw new Error('no such member');
    if (!can(this.role(spaceId), 'manageMembers')) throw new Error('not allowed');
    if (userId === s.owner_id) throw new Error('the owner’s role cannot change');
    const high = (r: Role) => r === 'teacher' || r === 'maintainer';
    if ((high(m.role) || high(role)) && me !== s.owner_id) throw new Error('only the owner can appoint or change teachers and maintainers');
    const fits = s.visibility === 'private' ? ['teacher', 'student'] : ['maintainer', 'trusted', 'contributor'];
    if (!fits.includes(role)) throw new Error(`role ${role} does not fit this space`);
    m.role = role;
    this.save();
  }

  async removeMember(spaceId: string, userId: string) {
    const me = this.me();
    const s = this.space(spaceId);
    const m = this.db.members.find((x) => x.language_id === spaceId && x.user_id === userId);
    if (!m) throw new Error('no such member');
    if (userId === s.owner_id) throw new Error('The owner can’t leave or be removed.');
    if (userId !== me) {
      if (!can(this.role(spaceId), 'manageMembers')) throw new Error('not allowed');
      if ((m.role === 'teacher' || m.role === 'maintainer') && me !== s.owner_id) throw new Error('only the owner can remove teachers and maintainers');
    }
    this.db.members = this.db.members.filter((x) => x !== m);
    this.save();
  }

  // ---------------- invites
  async createInvite(spaceId: string, role: 'teacher' | 'student') {
    const me = this.me();
    const s = this.space(spaceId);
    if (s.visibility !== 'private') throw new Error('invites are for private circles');
    if (!can(this.role(spaceId), 'invite')) throw new Error('only teachers can invite');
    if (role === 'teacher' && s.owner_id !== me) throw new Error('only the owner can invite teachers');
    const inv: MemInvite = { code: generateCode(), language_id: spaceId, role, created_by: me, expires_at: new Date(Date.now() + 14 * 86400_000).toISOString(), revoked: false, uses: 0, max_uses: 20, created_at: now() };
    this.db.invites.push(inv);
    this.save();
    return clone(inv);
  }

  async listInvites(spaceId: string) {
    if (!can(this.role(spaceId), 'invite')) return [];
    return clone(this.db.invites.filter((i) => i.language_id === spaceId)).reverse();
  }

  async revokeInvite(code: string) {
    const inv = this.db.invites.find((i) => i.code === code);
    if (inv && can(this.role(inv.language_id), 'invite')) inv.revoked = true;
    this.save();
  }

  async inviteInfo(code: string): Promise<InviteInfo | null> {
    await delay();
    const inv = this.db.invites.find((i) => i.code === code.toUpperCase());
    if (!inv) return null;
    const s = this.space(inv.language_id);
    return {
      language_id: s.id,
      name: s.name,
      variant: s.variant,
      role: inv.role,
      invited_by: this.user(inv.created_by)?.displayName ?? '',
      valid: !inv.revoked && inv.expires_at > now() && inv.uses < inv.max_uses,
    };
  }

  async redeemInvite(code: string) {
    await delay();
    const me = this.me();
    const inv = this.db.invites.find((i) => i.code === code.toUpperCase());
    if (!inv) throw new Error('That code doesn’t exist. Check it with the person who invited you.');
    if (inv.revoked || inv.expires_at <= now() || inv.uses >= inv.max_uses) throw new Error('That invite has expired. Ask for a new one.');
    if (!this.role(inv.language_id, me)) {
      this.db.members.push({ language_id: inv.language_id, user_id: me, role: inv.role, joined_at: now() });
      inv.uses++;
      this.save();
    }
    return inv.language_id;
  }

  // ---------------- entries
  async entries(spaceId: string) {
    await delay();
    const uid = this.uid();
    return clone(this.db.entries.filter((e) => e.language_id === spaceId && this.visibleEntry(e, uid)));
  }

  async saveEntry(input: EntryInput) {
    await delay();
    const me = this.me();
    const role = this.role(input.language_id);
    if (input.id) {
      const e = this.db.entries.find((x) => x.id === input.id);
      if (!e) throw new Error('That entry no longer exists.');
      const mayEdit = can(role, 'review') || (e.created_by === me && can(role, 'addEntry') && (can(role, 'publish') || e.status !== 'published'));
      if (!mayEdit) throw new Error('You can’t change this entry.');
      const { id: _id, language_id: _l, ...fields } = input;
      void _id;
      void _l;
      Object.assign(e, fields, { status: can(role, 'review') ? input.status : effectiveStatus(role, input.status), updated_at: now() });
      this.save();
      return clone(e);
    }
    if (!can(role, 'addEntry')) throw new Error('Only teachers and contributors can add words.');
    const e: Entry = {
      ...input,
      id: uuid(),
      audio_path: null,
      audio_mime: null,
      status: effectiveStatus(role, input.status),
      review_note: '',
      created_by: me,
      author_name: this.user(me)?.displayName ?? '',
      source_entry_id: null,
      created_at: now(),
      updated_at: now(),
    };
    this.db.entries.push(e);
    this.save();
    return clone(e);
  }

  async importEntries(spaceId: string, inputs: EntryInput[]) {
    await delay();
    const me = this.me();
    if (!can(this.role(spaceId), 'addEntry')) throw new Error('Only teachers and contributors can add words.');
    const added = inputs.map(
      (input): Entry => ({
        ...input,
        id: uuid(),
        language_id: spaceId,
        status: 'draft',
        audio_path: null,
        audio_mime: null,
        review_note: '',
        created_by: me,
        author_name: this.user(me)?.displayName ?? '',
        source_entry_id: null,
        created_at: now(),
        updated_at: now(),
      }),
    );
    this.db.entries.push(...added);
    this.save();
    return clone(added);
  }

  async publishDrafts(spaceId: string, entryIds: string[]) {
    await delay();
    const me = this.me();
    const role = this.role(spaceId);
    const ids = new Set(entryIds);
    const out: Entry[] = [];
    for (const e of this.db.entries) {
      if (!ids.has(e.id) || e.language_id !== spaceId || e.status !== 'draft') continue;
      if (!(can(role, 'review') || (e.created_by === me && can(role, 'addEntry')))) continue;
      e.status = effectiveStatus(role, 'published');
      e.updated_at = now();
      out.push(clone(e));
    }
    this.save();
    return out;
  }

  async deleteEntry(id: string) {
    const me = this.me();
    const e = this.db.entries.find((x) => x.id === id);
    if (!e) return;
    const role = this.role(e.language_id);
    if (!(can(role, 'review') || (e.created_by === me && (can(role, 'publish') || e.status !== 'published')))) throw new Error('You can’t delete this entry.');
    this.db.entries = this.db.entries.filter((x) => x !== e);
    this.db.reviews = this.db.reviews.filter((r) => r.entry_id !== id);
    for (const v of this.db.voices.filter((x) => x.entry_id === id)) localStorage.removeItem(AUDIO + v.audio_path);
    this.db.voices = this.db.voices.filter((v) => v.entry_id !== id);
    if (e.audio_path) localStorage.removeItem(AUDIO + e.audio_path);
    this.save();
  }

  async reviewEntry(id: string, approve: boolean, note: string) {
    const e = this.db.entries.find((x) => x.id === id);
    if (!e || !can(this.role(e.language_id), 'review')) throw new Error('Only maintainers can review.');
    e.status = approve ? 'published' : 'rejected';
    e.review_note = note;
    this.save();
  }

  async uploadAudio(entry: Entry, blob: Blob, mime: string) {
    const e = this.db.entries.find((x) => x.id === entry.id);
    if (!e) throw new Error('That entry no longer exists.');
    const dataUrl = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error);
      r.readAsDataURL(blob);
    });
    const path = `${e.language_id}/${e.id}/${Date.now().toString(36)}`;
    try {
      localStorage.setItem(AUDIO + path, dataUrl);
    } catch {
      memoryAudio.set(path, dataUrl);
    }
    if (e.audio_path) localStorage.removeItem(AUDIO + e.audio_path);
    e.audio_path = path;
    e.audio_mime = mime.split(';')[0]!;
    this.save();
    return clone(e);
  }

  async removeAudio(entry: Entry) {
    const e = this.db.entries.find((x) => x.id === entry.id)!;
    if (e.audio_path) localStorage.removeItem(AUDIO + e.audio_path);
    e.audio_path = null;
    e.audio_mime = null;
    this.save();
    return clone(e);
  }

  async audioUrl(path: string) {
    return localStorage.getItem(AUDIO + path) ?? memoryAudio.get(path) ?? '';
  }

  async contributeEntries(entryIds: string[], targetSpaceId: string): Promise<ContributeResult> {
    const me = this.me();
    const target = this.space(targetSpaceId);
    if (target.visibility !== 'open') throw new Error('you can only contribute to an open project');
    const targetRole = this.role(targetSpaceId);
    if (!can(targetRole, 'addEntry')) throw new Error('join the open project first');
    const status = can(targetRole, 'publish') ? 'published' : 'pending';
    let copied = 0;
    for (const id of entryIds) {
      const src = this.db.entries.find((x) => x.id === id);
      if (!src || src.language_id === targetSpaceId) continue;
      if (!can(this.role(src.language_id), 'contributeOut')) throw new Error('only teachers of the circle can contribute its words');
      if (src.status !== 'published') continue;
      const copy: Entry = { ...clone(src), id: uuid(), language_id: targetSpaceId, status, review_note: '', created_by: me, author_name: this.user(me)?.displayName ?? '', source_entry_id: src.id, created_at: now(), updated_at: now() };
      if (src.audio_path) {
        const data = localStorage.getItem(AUDIO + src.audio_path) ?? memoryAudio.get(src.audio_path);
        const path = `${targetSpaceId}/${copy.id}/${Date.now().toString(36)}`;
        if (data) {
          try {
            localStorage.setItem(AUDIO + path, data);
          } catch {
            memoryAudio.set(path, data);
          }
          copy.audio_path = path;
        } else copy.audio_path = null;
      }
      this.db.entries.push(copy);
      copied++;
    }
    this.save();
    return { copied, status };
  }

  // ---------------- goals, settings, progress
  async goals(spaceId: string) {
    const uid = this.uid();
    if (!this.role(spaceId)) return [];
    return clone(this.db.goals.filter((g) => g.language_id === spaceId && (g.shared || g.created_by === uid))).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async saveGoal(input: GoalInput) {
    const me = this.me();
    const role = this.role(input.language_id);
    if (!role) throw new Error('Join this space first.');
    if (input.shared && (!can(role, 'manageSharedGoal') || this.space(input.language_id).visibility === 'open')) throw new Error('Only teachers can set the shared goal.');
    if (input.id) {
      const g = this.db.goals.find((x) => x.id === input.id);
      if (!g) throw new Error('That goal no longer exists.');
      if (g.shared ? !can(role, 'manageSharedGoal') : g.created_by !== me) throw new Error('You can’t change this goal.');
      Object.assign(g, { title: input.title, why: input.why, target_date: input.target_date, template_id: input.template_id, items: input.items, status: input.status });
      this.save();
      return clone(g);
    }
    const g: Goal = { ...input, id: uuid(), created_by: me, created_at: now() };
    this.db.goals.push(g);
    this.save();
    return clone(g);
  }

  async deleteGoal(id: string) {
    const me = this.me();
    const g = this.db.goals.find((x) => x.id === id);
    if (!g) return;
    if (g.shared ? !can(this.role(g.language_id), 'manageSharedGoal') : g.created_by !== me) throw new Error('You can’t delete this goal.');
    this.db.goals = this.db.goals.filter((x) => x !== g);
    this.save();
  }

  async studySettings(spaceId: string) {
    const uid = this.uid();
    const teacher = can(this.role(spaceId), 'seeStudentProgress') && this.space(spaceId).visibility === 'private';
    return clone(this.db.settings.filter((s) => s.language_id === spaceId && (s.user_id === uid || teacher)));
  }

  async saveStudySettings(spaceId: string, days: number[], minutes: number) {
    const me = this.me();
    if (!this.role(spaceId)) throw new Error('Join this space first.');
    this.db.settings = this.db.settings.filter((s) => !(s.language_id === spaceId && s.user_id === me));
    this.db.settings.push({ user_id: me, language_id: spaceId, study_days: days, daily_minutes: minutes });
    this.save();
  }

  async reviews(spaceId: string) {
    const uid = this.uid();
    const teacher = can(this.role(spaceId), 'seeStudentProgress') && this.space(spaceId).visibility === 'private';
    return clone(this.db.reviews.filter((r) => r.language_id === spaceId && (r.user_id === uid || teacher)));
  }

  async saveReview(review: Review) {
    const me = this.me();
    if (review.user_id !== me || !this.role(review.language_id)) throw new Error('Join this space first.');
    this.db.reviews = this.db.reviews.filter((r) => !(r.user_id === me && r.entry_id === review.entry_id));
    this.db.reviews.push({ ...clone(review), updated_at: now() });
    this.save();
  }

  // ---------------- speaker links: the teacher's side
  private manages(spaceId: string) {
    return can(this.role(spaceId), 'review');
  }

  private link(id: string): SpeakerLink {
    const l = this.db.links.find((x) => x.id === id);
    if (!l || !this.manages(l.language_id)) throw new Error('That link no longer exists.');
    return l;
  }

  private putAudio(key: string, dataUrl: string) {
    try {
      localStorage.setItem(AUDIO + key, dataUrl);
    } catch {
      memoryAudio.set(key, dataUrl);
    }
  }

  private getAudio(key: string) {
    return localStorage.getItem(AUDIO + key) ?? memoryAudio.get(key) ?? null;
  }

  /** Copy a speaker's recording next to its word, like the real backend does. */
  private copySpeakerAudio(from: string, entry: Entry, prefix: string): string {
    const data = this.getAudio(SPEAKER_AUDIO + from);
    if (!data) throw new Error('That recording is no longer available.');
    const path = `${entry.language_id}/${entry.id}/${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.putAudio(path, data);
    return path;
  }

  async speakerLinks(spaceId: string) {
    await delay();
    if (!this.manages(spaceId)) return [];
    return clone(this.db.links.filter((l) => l.language_id === spaceId)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async createSpeakerLink(input: SpeakerLinkInput) {
    await delay();
    const me = this.me();
    if (!this.manages(input.language_id)) throw new Error('Only teachers and maintainers can ask speakers.');
    if (!validItems(input.items)) throw new Error('Choose between 1 and 100 words.');
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
    const l: SpeakerLink = {
      id: uuid(),
      language_id: input.language_id,
      token,
      created_by: me,
      asked_by: this.user(me)?.displayName ?? '',
      label: input.label.slice(0, 80),
      message: input.message.slice(0, 1000),
      wants: input.wants,
      items: clone(input.items),
      status: 'open',
      speaker_name: '',
      speaker_place: '',
      consent: false,
      opened_at: null,
      submitted_at: null,
      created_at: now(),
    };
    this.db.links.push(l);
    this.save();
    return clone(l);
  }

  async setSpeakerLinkStatus(linkId: string, status: 'open' | 'closed') {
    await delay();
    const l = this.link(linkId);
    if (status === 'open' && l.status !== 'open') l.submitted_at = null;
    l.status = status;
    this.save();
    return clone(l);
  }

  async deleteSpeakerLink(linkId: string) {
    const l = this.link(linkId);
    for (const a of this.db.answers.filter((x) => x.link_id === l.id)) if (a.audio_path) localStorage.removeItem(AUDIO + SPEAKER_AUDIO + a.audio_path);
    this.db.answers = this.db.answers.filter((a) => a.link_id !== l.id);
    this.db.links = this.db.links.filter((x) => x !== l);
    for (const v of this.db.voices) if (v.link_id === l.id) v.link_id = null;
    this.save();
  }

  async speakerAnswers(linkIds: string[]) {
    const ids = new Set(linkIds.filter((id) => this.db.links.some((l) => l.id === id && this.manages(l.language_id))));
    return clone(this.db.answers.filter((a) => ids.has(a.link_id)));
  }

  async markSpeakerAnswer(linkId: string, itemKey: string, review: AnswerReview) {
    this.link(linkId);
    const a = this.db.answers.find((x) => x.link_id === linkId && x.item_key === itemKey);
    if (a) a.review = review;
    this.save();
  }

  async useSpeakerAudio(entry: Entry, speakerAudioPath: string, mime: string) {
    const e = this.db.entries.find((x) => x.id === entry.id);
    if (!e || !this.manages(e.language_id)) throw new Error('Only teachers and maintainers can do this.');
    const path = this.copySpeakerAudio(speakerAudioPath, e, 'speaker');
    if (e.audio_path) localStorage.removeItem(AUDIO + e.audio_path);
    e.audio_path = path;
    e.audio_mime = mime.split(';')[0]!;
    e.updated_at = now();
    this.save();
    return clone(e);
  }

  // ---------------- voices
  async voices(spaceId: string) {
    const uid = this.uid();
    const visible = new Set(this.db.entries.filter((e) => e.language_id === spaceId && this.visibleEntry(e, uid)).map((e) => e.id));
    return clone(this.db.voices.filter((v) => visible.has(v.entry_id)));
  }

  async addVoice(input: VoiceInput, speakerAudioPath: string, mime: string) {
    const me = this.me();
    const e = this.db.entries.find((x) => x.id === input.entry.id);
    if (!e || !this.manages(e.language_id)) throw new Error('Only teachers and maintainers can add voices.');
    const v: Voice = {
      id: uuid(),
      entry_id: e.id,
      language_id: e.language_id,
      speaker_name: input.speaker_name.slice(0, 80),
      speaker_place: input.speaker_place.slice(0, 120),
      text: input.text.slice(0, 1000),
      romanization: input.romanization.slice(0, 1000),
      audio_path: this.copySpeakerAudio(speakerAudioPath, e, 'voice'),
      audio_mime: mime.split(';')[0]!,
      link_id: input.link_id,
      created_by: me,
      created_at: now(),
    };
    this.db.voices.push(v);
    this.save();
    return clone(v);
  }

  async deleteVoice(voice: Voice) {
    if (!this.manages(voice.language_id)) throw new Error('Only teachers and maintainers can remove voices.');
    this.db.voices = this.db.voices.filter((v) => v.id !== voice.id);
    localStorage.removeItem(AUDIO + voice.audio_path);
    this.save();
  }

  // ---------------- speaker links: the speaker's side (only the token)
  private byToken(token: string, open = true): SpeakerLink | null {
    const l = this.db.links.find((x) => x.token === token) ?? null;
    return l && (!open || l.status === 'open') ? l : null;
  }

  async openSpeakerLink(token: string): Promise<OpenedLink | null> {
    await delay();
    const l = this.byToken(token, false);
    if (!l) return null;
    const s = this.space(l.language_id);
    const isOpen = l.status === 'open';
    if (isOpen && !l.opened_at) {
      l.opened_at = now();
      this.save();
    }
    const answers = this.db.answers.filter((a) => a.link_id === l.id);
    return clone({
      id: l.id,
      status: l.status,
      asked_by: l.asked_by,
      label: l.label,
      message: isOpen ? l.message : '',
      wants: l.wants,
      items: isOpen ? l.items : [],
      speaker_name: l.speaker_name,
      speaker_place: l.speaker_place,
      consent: l.consent,
      language: { name: s.name, variant: s.variant, explain_in: s.explain_in, visibility: s.visibility, license: s.license },
      answers: isOpen ? answers.map(({ item_key, text, romanization, note, skipped, audio_path, audio_mime }) => ({ item_key, text, romanization, note, skipped, audio_path, audio_mime })) : [],
      answered: answers.filter(answerFilled).length,
    });
  }

  async saveSpeakerAbout(token: string, name: string, place: string, consent: boolean) {
    await delay();
    const l = this.byToken(token);
    if (!l) return false;
    l.speaker_name = name.trim().slice(0, 80);
    l.speaker_place = place.trim().slice(0, 120);
    l.consent = consent;
    this.save();
    return true;
  }

  async saveSpeakerAnswer(token: string, a: SpeakerAnswerDraft) {
    await delay();
    const l = this.byToken(token);
    if (!l) return false;
    if (!l.items.some((i) => i.key === a.item_key)) throw new Error('That word isn’t on this list.');
    if (a.audio_path && a.audio_path.split('/')[0] !== l.id) throw new Error('That recording doesn’t belong to this link.');
    const row: SpeakerAnswer = {
      link_id: l.id,
      item_key: a.item_key,
      text: a.text.trim().slice(0, 1000),
      romanization: a.romanization.trim().slice(0, 1000),
      note: a.note.trim().slice(0, 1000),
      skipped: a.skipped,
      audio_path: a.audio_path,
      audio_mime: a.audio_path ? (a.audio_mime ?? 'audio/webm').slice(0, 100) : null,
      review: this.db.answers.find((x) => x.link_id === l.id && x.item_key === a.item_key)?.review ?? 'new',
      updated_at: now(),
    };
    this.db.answers = [...this.db.answers.filter((x) => !(x.link_id === l.id && x.item_key === a.item_key)), row];
    this.save();
    return true;
  }

  async uploadSpeakerAudio(linkId: string, itemKey: string, blob: Blob, mime: string) {
    const l = this.db.links.find((x) => x.id === linkId && x.status === 'open');
    if (!l) throw new Error('This link has been closed.');
    const path = `${linkId}/${itemKey.replace(/[^a-z0-9._-]/gi, '_')}-${Date.now().toString(36)}`;
    this.putAudio(SPEAKER_AUDIO + path, await blobToDataUrl(blob));
    void mime;
    return path;
  }

  async submitSpeakerLink(token: string) {
    await delay();
    const l = this.byToken(token);
    if (!l) return false;
    if (!l.speaker_name.trim()) throw new Error('Add your name first.');
    if (!l.consent) throw new Error('Please agree to how your recordings will be used first.');
    if (!this.db.answers.some((a) => a.link_id === l.id && (answerFilled(a) || a.skipped))) throw new Error('Answer at least one word first.');
    l.status = 'submitted';
    l.submitted_at = now();
    this.save();
    return true;
  }
}

const memoryAudio = new Map<string, string>();
