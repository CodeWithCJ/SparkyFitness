import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SYNC_RANGE_DAYS,
  validateSyncDateRange,
} from '../utils/syncDateRange.js';

describe('validateSyncDateRange', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T12:00:00'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const optional = { required: false };
  const required = { required: true };

  it('accepts exactly 365 days apart and refuses 366', () => {
    expect(validateSyncDateRange('2025-12-22', '2026-12-22', optional)).toEqual(
      { valid: true }
    );
    expect(MAX_SYNC_RANGE_DAYS).toBe(365);
    const over = validateSyncDateRange('2025-12-21', '2026-12-22', optional);
    expect(over).toEqual({
      valid: false,
      error: 'Date range cannot exceed 365 days. Sync longer periods in parts.',
    });
  });

  it('accepts 29 February in a leap year and refuses it otherwise', () => {
    expect(
      validateSyncDateRange('2024-02-29', '2024-03-01', optional).valid
    ).toBe(true);
    expect(validateSyncDateRange('2026-02-29', '2026-03-01', optional)).toEqual(
      { valid: false, error: 'Invalid date values provided.' }
    );
  });

  it('refuses an impossible date, a bad format and a non-string', () => {
    expect(
      validateSyncDateRange('2026-13-01', '2026-12-01', optional).valid
    ).toBe(false);
    expect(validateSyncDateRange('12/01/2026', '2026-12-01', optional)).toEqual(
      { valid: false, error: 'Dates must be in YYYY-MM-DD format.' }
    );
    expect(validateSyncDateRange(20261201, '2026-12-02', optional).valid).toBe(
      false
    );
  });

  it('refuses a reversed range', () => {
    expect(
      validateSyncDateRange('2026-12-10', '2026-12-01', optional).valid
    ).toBe(false);
  });

  it('allows an end date of tomorrow but not later', () => {
    expect(
      validateSyncDateRange('2026-12-20', '2026-12-23', optional).valid
    ).toBe(true);
    expect(validateSyncDateRange('2026-12-20', '2026-12-24', optional)).toEqual(
      { valid: false, error: 'endDate cannot be in the future.' }
    );
  });

  it('treats no dates as valid when optional and invalid when required', () => {
    expect(validateSyncDateRange(undefined, undefined, optional).valid).toBe(
      true
    );
    expect(validateSyncDateRange('', null, optional).valid).toBe(true);
    expect(validateSyncDateRange(undefined, undefined, required)).toEqual({
      valid: false,
      error: 'startDate and endDate are required.',
    });
    expect(validateSyncDateRange('2026-12-01', undefined, required).valid).toBe(
      false
    );
  });

  it('checks a start sent alone up to today', () => {
    expect(validateSyncDateRange('2026-12-01', undefined, optional).valid).toBe(
      true
    );
    expect(validateSyncDateRange('2024-01-01', undefined, optional).valid).toBe(
      false
    );
    expect(validateSyncDateRange('2027-01-05', undefined, optional).valid).toBe(
      false
    );
  });

  it('accepts a start of tomorrow sent alone (the person may be a day ahead)', () => {
    expect(validateSyncDateRange('2026-12-23', undefined, optional).valid).toBe(
      true
    );
  });

  it('accepts an end sent alone', () => {
    expect(validateSyncDateRange(undefined, '2026-12-01', optional).valid).toBe(
      true
    );
    expect(validateSyncDateRange(undefined, 'nope', optional).valid).toBe(
      false
    );
  });
});
