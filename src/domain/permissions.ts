/**
 * Who may do what in a space. The database enforces the same rules (supabase/migrations); this copy
 * drives the screens and the in-browser test server.
 */
import type { EntryStatus, Role, Visibility } from '../api/types';

export type Action =
  | 'learn' // practise, quizzes, personal goals
  | 'addEntry' // add words (contributors' additions wait for review)
  | 'publish' // additions go live without review
  | 'review' // approve or reject others' additions, edit anything
  | 'invite' // create invite codes (private circles)
  | 'manageMembers'
  | 'manageSharedGoal' // set the circle's shared goal
  | 'seeStudentProgress'
  | 'contributeOut'; // copy entries from a private circle to an open project

const RULES: Record<Role, Action[]> = {
  teacher: ['learn', 'addEntry', 'publish', 'review', 'invite', 'manageMembers', 'manageSharedGoal', 'seeStudentProgress', 'contributeOut'],
  student: ['learn'],
  maintainer: ['learn', 'addEntry', 'publish', 'review', 'manageMembers'],
  trusted: ['learn', 'addEntry', 'publish'],
  contributor: ['learn', 'addEntry'],
};

export function can(role: Role | null | undefined, action: Action): boolean {
  return !!role && RULES[role].includes(action);
}

export const ROLES_FOR: Record<Visibility, Role[]> = {
  private: ['teacher', 'student'],
  open: ['maintainer', 'trusted', 'contributor'],
};

/** The role the creator of a space gets. */
export const creatorRole = (v: Visibility): Role => (v === 'private' ? 'teacher' : 'maintainer');

export const ROLE_LABEL: Record<Role, string> = {
  teacher: 'Teacher',
  student: 'Student',
  maintainer: 'Maintainer',
  trusted: 'Trusted contributor',
  contributor: 'Contributor',
};

export const ROLE_HELP: Record<Role, string> = {
  teacher: 'Adds words and recordings, sets the shared goal and invites people.',
  student: 'Learns, follows the study plan and practises.',
  maintainer: 'Reviews additions, edits anything and promotes contributors.',
  trusted: 'Additions go live straight away.',
  contributor: 'Learns, and can add words. Additions wait for a maintainer to approve them.',
};

/**
 * The status an addition really gets: people who can't publish only make drafts or send for review.
 * (A database trigger applies the same rule.)
 */
export function effectiveStatus(role: Role | null, wanted: EntryStatus): EntryStatus {
  if (wanted === 'draft') return 'draft';
  if (can(role, 'publish')) return wanted === 'rejected' ? 'pending' : wanted;
  return 'pending';
}

/** May this person edit or delete this entry? */
export function canEditEntry(role: Role | null, userId: string | null, entry: { created_by: string; status: EntryStatus }): boolean {
  if (!role || !userId) return false;
  if (can(role, 'review')) return true;
  if (!can(role, 'addEntry') || entry.created_by !== userId) return false;
  return can(role, 'publish') || entry.status !== 'published';
}
