/**
 * An in-browser stand-in for the server, used by the end-to-end tests (VITE_BACKEND=memory).
 * Data lives in localStorage so the tests can sign in as different people in one browser.
 * It applies the same access rules as the database (see supabase/migrations), using
 * src/domain/permissions.ts.
 */
import { can, creatorRole, effectiveStatus } from '../domain/permissions';
import { generateCode } from '../domain/invite';
import type { Api, AuthEvent, ContributeResult, Entry, EntryInput, Goal, GoalInput, Invite, InviteInfo, Member, Review, Role, Space, SpaceInput, SpacePatch, SpaceSummary, StudySettings, User } from './types';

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
}

const KEY = 'langapp.memdb';
const SESSION = 'langapp.memsession';
const AUDIO = 'langapp.memaudio.';

const empty = (): DB => ({ users: [], spaces: [], members: [], invites: [], entries: [], goals: [], settings: [], reviews: [] });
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
    this.db.reviews.push(clone(review));
    this.save();
  }
}

const memoryAudio = new Map<string, string>();
