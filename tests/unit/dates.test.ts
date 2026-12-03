import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, formatDate, isValidISODate, relativeDay, weekday } from '../../src/domain/dates';

describe('dates', () => {
  it('adds days across months and years', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('counts days and weekdays', () => {
    expect(daysBetween('2026-03-01', '2026-03-31')).toBe(30);
    expect(weekday('2026-12-03')).toBe(4); // Thursday
  });
  it('validates and formats', () => {
    expect(isValidISODate('2026-02-30')).toBe(false);
    expect(isValidISODate('2026-02-28')).toBe(true);
    expect(formatDate('2026-12-03', '2026-01-01')).toBe('Thu 3 Dec');
    expect(formatDate('2027-01-05', '2026-01-01')).toBe('Tue 5 Jan 2027');
    expect(relativeDay('2026-12-04', '2026-12-03')).toBe('tomorrow');
    expect(relativeDay('2026-12-10', '2026-12-03')).toBe('in 7 days');
  });
});
