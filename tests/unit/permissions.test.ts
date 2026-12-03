import { describe, expect, it } from 'vitest';
import { can, canEditEntry, effectiveStatus } from '../../src/domain/permissions';

describe('permissions', () => {
  it('students only learn; teachers do everything in a circle', () => {
    expect(can('student', 'learn')).toBe(true);
    expect(can('student', 'addEntry')).toBe(false);
    expect(can('teacher', 'manageSharedGoal')).toBe(true);
    expect(can('teacher', 'seeStudentProgress')).toBe(true);
    expect(can(null, 'learn')).toBe(false);
  });

  it('open projects: contributors propose, trusted publish, maintainers review', () => {
    expect(effectiveStatus('contributor', 'published')).toBe('pending');
    expect(effectiveStatus('contributor', 'draft')).toBe('draft');
    expect(effectiveStatus('trusted', 'published')).toBe('published');
    expect(can('trusted', 'review')).toBe(false);
    expect(can('maintainer', 'review')).toBe(true);
    expect(can('maintainer', 'manageSharedGoal')).toBe(false);
  });

  it('who can edit an entry', () => {
    const mine = { created_by: 'u1', status: 'pending' as const };
    const minePublished = { created_by: 'u1', status: 'published' as const };
    expect(canEditEntry('contributor', 'u1', mine)).toBe(true);
    expect(canEditEntry('contributor', 'u1', minePublished)).toBe(false);
    expect(canEditEntry('contributor', 'u2', mine)).toBe(false);
    expect(canEditEntry('trusted', 'u1', minePublished)).toBe(true);
    expect(canEditEntry('maintainer', 'u2', minePublished)).toBe(true);
    expect(canEditEntry('student', 'u1', mine)).toBe(false);
  });
});
