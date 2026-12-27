import { describe, expect, it } from 'vitest';
import { isBareSlotDecision } from '../utils/supplementNutritionAccess.js';

describe('isBareSlotDecision', () => {
  it('accepts a status-only scheduled decision', () => {
    // The status defaults to taken; all three shapes are bare.
    expect(isBareSlotDecision({})).toBe(true);
    expect(isBareSlotDecision({ status: 'taken' })).toBe(true);
    expect(isBareSlotDecision({ status: 'skipped' })).toBe(true);
  });

  it('treats null detail fields as absent', () => {
    expect(
      isBareSlotDecision({
        status: 'taken',
        notes: null,
        custom_fields: null,
        scheduled_for: null,
        med_name_snapshot: null,
        dose_amount_snapshot: null,
        dose_unit_snapshot: null,
      })
    ).toBe(true);
  });

  it('rejects a prn request', () => {
    expect(isBareSlotDecision({ status: 'prn_taken' })).toBe(false);
  });

  it('rejects a submission carrying details', () => {
    expect(isBareSlotDecision({ status: 'taken', notes: 'with food' })).toBe(
      false
    );
    expect(
      isBareSlotDecision({ status: 'taken', custom_fields: { a: 1 } })
    ).toBe(false);
    expect(
      isBareSlotDecision({
        status: 'skipped',
        scheduled_for: '2026-12-21T08:00:00Z',
      })
    ).toBe(false);
    expect(
      isBareSlotDecision({ status: 'taken', med_name_snapshot: 'X' })
    ).toBe(false);
    expect(
      isBareSlotDecision({ status: 'taken', dose_amount_snapshot: 2 })
    ).toBe(false);
    expect(
      isBareSlotDecision({ status: 'taken', dose_unit_snapshot: 'tablet' })
    ).toBe(false);
  });

  it('keeps a snoozed submission bare: the transition gate owns terminality', () => {
    // A bare shape with status snoozed still replays (and returns the
    // stored row); only taken/skipped requests transition a snooze.
    expect(isBareSlotDecision({ status: 'snoozed' })).toBe(true);
  });
});
