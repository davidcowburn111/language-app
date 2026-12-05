/**
 * Shared data types and the interface every backend implements: the real one (Supabase) and an
 * in-browser fake used by end-to-end tests. Field names match the database columns.
 */

/** private = a circle of people who know each other; open = an open-source project anyone can join. */
export type Visibility = 'private' | 'open';

/**
 * Roles are per space, so one account can teach in one space and learn in another.
 * Private circles: teacher | student. Open projects: maintainer | trusted | contributor.
 */
export type Role = 'teacher' | 'student' | 'maintainer' | 'trusted' | 'contributor';

export type EntryStatus = 'draft' | 'pending' | 'published' | 'rejected';
export type EntryKind = 'word' | 'phrase' | 'sentence';

export interface User {
  id: string;
  email: string;
  displayName: string;
}

export interface Space {
  id: string;
  owner_id: string;
  visibility: Visibility;
  /** e.g. "Konkani" */
  name: string;
  /** e.g. "Malvani, the way Aaji says it" */
  variant: string;
  region: string;
  /** The language prompts and meanings are written in. */
  explain_in: string;
  description: string;
  license: string;
  created_at: string;
  /** The word bank (content/wordBank.ts). Only loaded with a single space, not in lists. */
  prompt_level?: number;
  prompt_categories?: string[];
  skipped_prompts?: string[];
}

export type SpacePatch = Partial<Pick<Space, 'name' | 'variant' | 'region' | 'explain_in' | 'description' | 'prompt_level' | 'prompt_categories'>>;

export interface SpaceSummary extends Space {
  my_role: Role | null;
  entry_count: number;
  member_count: number;
}

export interface SpaceInput {
  visibility: Visibility;
  name: string;
  variant: string;
  region: string;
  explain_in: string;
  description: string;
  prompt_level?: number;
  prompt_categories?: string[];
}

export interface Member {
  user_id: string;
  role: Role;
  display_name: string;
  joined_at: string;
}

export interface Invite {
  code: string;
  language_id: string;
  role: 'teacher' | 'student';
  expires_at: string;
  revoked: boolean;
  uses: number;
  created_at: string;
}

export interface InviteInfo {
  language_id: string;
  name: string;
  variant: string;
  role: 'teacher' | 'student';
  invited_by: string;
  valid: boolean;
}

export interface Entry {
  id: string;
  language_id: string;
  /** The built-in prompt this answers (see src/content/prompts.ts), or null for the teacher's own. */
  prompt_id: string | null;
  /** What it means, in the space's explain_in language. */
  meaning: string;
  /** How it's written in the language (may be empty for languages that are only spoken). */
  text: string;
  romanization: string;
  notes: string;
  category: string;
  kind: EntryKind;
  audio_path: string | null;
  audio_mime: string | null;
  status: EntryStatus;
  review_note: string;
  created_by: string;
  author_name: string;
  source_entry_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface EntryInput {
  id?: string;
  language_id: string;
  prompt_id: string | null;
  meaning: string;
  text: string;
  romanization: string;
  notes: string;
  category: string;
  kind: EntryKind;
  status: EntryStatus;
}

export type GoalStatus = 'active' | 'achieved' | 'archived';

export interface Goal {
  id: string;
  language_id: string;
  title: string;
  why: string;
  /** YYYY-MM-DD */
  target_date: string;
  template_id: string | null;
  /** Ordered goal items: built-in prompt IDs, or "entry:<id>" for the teacher's own entries. */
  items: string[];
  /** true = the whole circle's goal (set by a teacher); false = one person's own goal. */
  shared: boolean;
  status: GoalStatus;
  created_by: string;
  created_at: string;
}

export interface GoalInput {
  id?: string;
  language_id: string;
  title: string;
  why: string;
  target_date: string;
  template_id: string | null;
  items: string[];
  shared: boolean;
  status: GoalStatus;
}

export interface StudySettings {
  user_id: string;
  language_id: string;
  /** 0 = Sunday … 6 = Saturday */
  study_days: number[];
  daily_minutes: number;
}

/** A learner's memory of one entry (spaced repetition, Leitner boxes). */
export interface Review {
  user_id: string;
  entry_id: string;
  language_id: string;
  box: number;
  /** YYYY-MM-DD */
  due_on: string;
  /** YYYY-MM-DD: the day it was first practised. */
  first_seen: string;
  reps: number;
  lapses: number;
  /** When it was last practised (set by the server; teachers see when a student last practised). */
  updated_at?: string;
}

export interface ContributeResult {
  copied: number;
  status: EntryStatus;
}

// ---------------- speaker links and voices

/** What the teacher asks for: a recording and writing, only a recording, or only writing. */
export type LinkWants = 'both' | 'audio' | 'text';
export type LinkStatus = 'open' | 'submitted' | 'closed';

/** One word or phrase on a speaker link. key: p:<prompt id>, e:<entry id> or x:<typed>. */
export interface LinkItem {
  key: string;
  /** What to say, in the space's explain_in language. */
  prompt: string;
  hint?: string;
  kind?: EntryKind;
  category?: string;
}

export interface SpeakerLink {
  id: string;
  language_id: string;
  /** The secret in the link: whoever has it can answer until they submit. */
  token: string;
  created_by: string;
  /** The teacher's name, as the speaker sees it. */
  asked_by: string;
  /** Who it's for, e.g. "Aaji". */
  label: string;
  message: string;
  wants: LinkWants;
  items: LinkItem[];
  status: LinkStatus;
  speaker_name: string;
  speaker_place: string;
  consent: boolean;
  opened_at: string | null;
  submitted_at: string | null;
  created_at: string;
}

export interface SpeakerLinkInput {
  language_id: string;
  label: string;
  message: string;
  wants: LinkWants;
  items: LinkItem[];
}

/** unknown = "I don't know this one"; nosay = "we don't say this". */
export type AnswerSkip = 'unknown' | 'nosay';
export type AnswerReview = 'new' | 'added' | 'dismissed';

/** What the speaker gave for one item (as their page sees it). audio_path is in the speaker-audio bucket. */
export interface SpeakerAnswerDraft {
  item_key: string;
  text: string;
  romanization: string;
  note: string;
  skipped: AnswerSkip | null;
  audio_path: string | null;
  audio_mime: string | null;
}

export interface SpeakerAnswer extends SpeakerAnswerDraft {
  link_id: string;
  review: AnswerReview;
  updated_at: string;
}

/** What a speaker's page gets from the link's token. Items and answers are empty once it's no longer open. */
export interface OpenedLink {
  id: string;
  status: LinkStatus;
  asked_by: string;
  label: string;
  message: string;
  wants: LinkWants;
  items: LinkItem[];
  speaker_name: string;
  speaker_place: string;
  consent: boolean;
  language: { name: string; variant: string; explain_in: string; visibility: Visibility; license: string };
  answers: SpeakerAnswerDraft[];
  answered: number;
}

/** Another speaker's recording of a word (the entry's own recording is the main one). */
export interface Voice {
  id: string;
  entry_id: string;
  language_id: string;
  speaker_name: string;
  speaker_place: string;
  text: string;
  romanization: string;
  audio_path: string;
  audio_mime: string;
  link_id: string | null;
  created_by: string;
  created_at: string;
}

export interface VoiceInput {
  entry: Entry;
  speaker_name: string;
  speaker_place: string;
  text: string;
  romanization: string;
  link_id: string | null;
}

/**
 * Recordings in the speaker-audio bucket are played through audioUrl() with this prefix, so the same
 * play buttons work for both.
 */
export const SPEAKER_AUDIO = 'speaker:';

/** LINK_ERROR: an email link (confirm account, reset password) had expired or was already used. */
export type AuthEvent = 'SIGNED_IN' | 'SIGNED_OUT' | 'PASSWORD_RECOVERY' | 'INITIAL' | 'LINK_ERROR';

export interface Api {
  readonly kind: 'supabase' | 'memory';

  // Accounts
  currentUser(): Promise<User | null>;
  onAuthChange(cb: (user: User | null, event: AuthEvent) => void): void;
  signUp(email: string, password: string, displayName: string): Promise<{ needsConfirm: boolean }>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  sendPasswordReset(email: string): Promise<void>;
  setNewPassword(password: string): Promise<void>;
  setDisplayName(name: string): Promise<void>;

  // Spaces
  mySpaces(): Promise<SpaceSummary[]>;
  exploreOpen(query: string): Promise<SpaceSummary[]>;
  getSpace(id: string): Promise<SpaceSummary | null>;
  createSpace(input: SpaceInput): Promise<Space>;
  updateSpace(id: string, patch: SpacePatch): Promise<void>;
  /** Hide (skip = true) or restore prompts in a space's word bank. Returns the new hidden list. */
  skipPrompts(spaceId: string, promptIds: string[], skip: boolean): Promise<string[]>;
  deleteSpace(id: string): Promise<void>;
  joinOpen(id: string): Promise<void>;
  leaveSpace(id: string): Promise<void>;
  members(spaceId: string): Promise<Member[]>;
  setMemberRole(spaceId: string, userId: string, role: Role): Promise<void>;
  removeMember(spaceId: string, userId: string): Promise<void>;

  // Invites (private circles)
  createInvite(spaceId: string, role: 'teacher' | 'student'): Promise<Invite>;
  listInvites(spaceId: string): Promise<Invite[]>;
  revokeInvite(code: string): Promise<void>;
  inviteInfo(code: string): Promise<InviteInfo | null>;
  redeemInvite(code: string): Promise<string>;

  // Entries and recordings
  entries(spaceId: string): Promise<Entry[]>;
  saveEntry(input: EntryInput): Promise<Entry>;
  /** Add many entries at once (an imported book): always saved as drafts. */
  importEntries(spaceId: string, inputs: EntryInput[]): Promise<Entry[]>;
  /** Publish (or send for review) several of your drafts at once. Returns them as saved. */
  publishDrafts(spaceId: string, entryIds: string[]): Promise<Entry[]>;
  deleteEntry(id: string): Promise<void>;
  reviewEntry(id: string, approve: boolean, note: string): Promise<void>;
  uploadAudio(entry: Entry, blob: Blob, mime: string): Promise<Entry>;
  removeAudio(entry: Entry): Promise<Entry>;
  audioUrl(path: string): Promise<string>;
  contributeEntries(entryIds: string[], targetSpaceId: string): Promise<ContributeResult>;

  // Goals, study settings and progress
  goals(spaceId: string): Promise<Goal[]>;
  saveGoal(input: GoalInput): Promise<Goal>;
  deleteGoal(id: string): Promise<void>;
  studySettings(spaceId: string): Promise<StudySettings[]>;
  saveStudySettings(spaceId: string, days: number[], minutes: number): Promise<void>;
  reviews(spaceId: string): Promise<Review[]>;
  saveReview(review: Review): Promise<void>;

  // Speaker links: the teacher's side (teachers and maintainers)
  speakerLinks(spaceId: string): Promise<SpeakerLink[]>;
  createSpeakerLink(input: SpeakerLinkInput): Promise<SpeakerLink>;
  /** Close a link, or reopen it so the speaker can change their answers. */
  setSpeakerLinkStatus(linkId: string, status: 'open' | 'closed'): Promise<SpeakerLink>;
  /** Delete a link, its answers and its recordings (recordings already added to words are kept). */
  deleteSpeakerLink(linkId: string): Promise<void>;
  speakerAnswers(linkIds: string[]): Promise<SpeakerAnswer[]>;
  markSpeakerAnswer(linkId: string, itemKey: string, review: AnswerReview): Promise<void>;
  /** Make a speaker's recording a word's own recording. */
  useSpeakerAudio(entry: Entry, speakerAudioPath: string, mime: string): Promise<Entry>;

  // Voices: more than one speaker per word
  voices(spaceId: string): Promise<Voice[]>;
  /** Keep a speaker's recording as another voice for a word. */
  addVoice(input: VoiceInput, speakerAudioPath: string, mime: string): Promise<Voice>;
  deleteVoice(voice: Voice): Promise<void>;

  // Speaker links: the speaker's side (no account, only the link's token)
  openSpeakerLink(token: string): Promise<OpenedLink | null>;
  saveSpeakerAbout(token: string, name: string, place: string, consent: boolean): Promise<boolean>;
  saveSpeakerAnswer(token: string, answer: SpeakerAnswerDraft): Promise<boolean>;
  /** Upload a recording for one item; returns its path in the speaker-audio bucket. */
  uploadSpeakerAudio(linkId: string, itemKey: string, blob: Blob, mime: string): Promise<string>;
  submitSpeakerLink(token: string): Promise<boolean>;
}
