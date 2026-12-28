import {
  emptyFastOutcomeForm,
  fastOutcomeFormFrom,
  fastOutcomePayload,
  isFastOutcomeFormEmpty,
} from '@workspace/shared';

describe('fasting outcome form helpers', () => {
  it('starts empty and reports it as empty', () => {
    expect(isFastOutcomeFormEmpty(emptyFastOutcomeForm)).toBe(true);
    expect(isFastOutcomeFormEmpty(fastOutcomeFormFrom(null))).toBe(true);
  });

  it('is not empty once anything is answered, including a 0 difficulty', () => {
    expect(
      isFastOutcomeFormEmpty({ ...emptyFastOutcomeForm, difficulty: 0 })
    ).toBe(false);
    expect(
      isFastOutcomeFormEmpty({ ...emptyFastOutcomeForm, notes: ' hi ' })
    ).toBe(false);
    expect(
      isFastOutcomeFormEmpty({ ...emptyFastOutcomeForm, notes: '   ' })
    ).toBe(true);
  });

  it('reads stored values and ignores ones it does not know', () => {
    expect(
      fastOutcomeFormFrom({
        outcome: 'ended_early',
        end_reason: 'hunger',
        secondary_reasons: ['social', 'not_a_reason'],
        difficulty: 6,
        notes: 'Dinner out',
      })
    ).toEqual({
      outcome: 'ended_early',
      endReason: 'hunger',
      secondaryReasons: ['social'],
      difficulty: 6,
      notes: 'Dinner out',
    });
  });

  it('sends null for every empty answer so an edit clears it', () => {
    expect(fastOutcomePayload(emptyFastOutcomeForm)).toEqual({
      outcome: null,
      end_reason: null,
      secondary_reasons: null,
      difficulty: null,
      notes: null,
    });
  });

  it('drops the main reason from the secondary list and trims the note', () => {
    expect(
      fastOutcomePayload({
        outcome: 'completed',
        endReason: 'hunger',
        secondaryReasons: ['hunger', 'travel'],
        difficulty: 0,
        notes: '  felt fine ',
      })
    ).toEqual({
      outcome: 'completed',
      end_reason: 'hunger',
      secondary_reasons: ['travel'],
      difficulty: 0,
      notes: 'felt fine',
    });
  });
});
