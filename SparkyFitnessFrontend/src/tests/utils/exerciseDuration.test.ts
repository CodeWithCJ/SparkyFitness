import {
  entryDurationMinutes,
  shouldRederiveDurationFromSets,
} from '@/utils/exerciseDuration';

describe('entryDurationMinutes', () => {
  it('prefers positive recorded duration_minutes over rep-based set rest timers', () => {
    expect(
      entryDurationMinutes({
        duration_minutes: 5.4,
        sets: [
          { duration: null, rest_time: 75 },
          { duration: null, rest_time: 75 },
          { duration: null, rest_time: 75 },
        ],
      })
    ).toBe(5.4);
  });

  it('falls back to setsDurationMinutes when duration_minutes is zero or absent', () => {
    expect(
      entryDurationMinutes({
        duration_minutes: 0,
        sets: [
          { duration: null, rest_time: 60 },
          { duration: null, rest_time: 90 },
        ],
      })
    ).toBe(2.5);

    expect(
      entryDurationMinutes({
        duration_minutes: null,
        sets: [{ duration: 90, rest_time: 30 }],
      })
    ).toBe(2);
  });

  it('returns 0 when both duration_minutes and set timers are absent or invalid', () => {
    expect(
      entryDurationMinutes({
        duration_minutes: Number.NaN,
        sets: [],
      })
    ).toBe(0);
    expect(
      entryDurationMinutes({
        duration_minutes: -5,
        sets: [{ duration: null, rest_time: null }],
      })
    ).toBe(0);
  });
});

describe('shouldRederiveDurationFromSets', () => {
  it('preserves independently recorded duration when editing weights/reps on rest-only sets', () => {
    const sets = [
      { duration: null, rest_time: 75 },
      { duration: null, rest_time: 75 },
      { duration: null, rest_time: 75 },
    ];
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 5.4,
        initialSets: sets,
        nextSets: sets,
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(false);
  });

  it('preserves independently recorded duration when adding a rep-based set with rest_time', () => {
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 5.4,
        initialSets: [
          { duration: null, rest_time: 30 },
          { duration: null, rest_time: 30 },
        ],
        nextSets: [
          { duration: null, rest_time: 30 },
          { duration: null, rest_time: 30 },
          { duration: null, rest_time: 30 },
        ],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(false);
  });

  it('preserves diverged live-session duration when adding a set or editing rest timers', () => {
    // Live session: 2.4 min elapsed vs 4.5 min rest-timer sum
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 2.4,
        initialSets: [
          { duration: null, rest_time: 90 },
          { duration: null, rest_time: 90 },
          { duration: null, rest_time: 90 },
        ],
        nextSets: [
          { duration: null, rest_time: 90 },
          { duration: null, rest_time: 90 },
          { duration: null, rest_time: 90 },
          { duration: null, rest_time: 90 },
        ],
        setsChanged: true,
        durationEdited: false,
        source: 'Workout Preset',
      })
    ).toBe(false);

    // Live session: 5.4 min elapsed vs 3.75 min rest-timer sum, rest timer edited
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 5.4,
        initialSets: [
          { duration: null, rest_time: 75 },
          { duration: null, rest_time: 75 },
          { duration: null, rest_time: 75 },
        ],
        nextSets: [
          { duration: null, rest_time: 90 },
          { duration: null, rest_time: 75 },
          { duration: null, rest_time: 75 },
        ],
        setsChanged: true,
        durationEdited: false,
        source: 'Sparky',
      })
    ).toBe(false);
  });

  it('re-derives for all user-originated sources (case-insensitive) and absent/blank sources when duration came from sets', () => {
    const userSources: Array<string | null | undefined> = [
      'manual',
      'Manual',
      ' MANUAL ',
      'sparky',
      'Sparky',
      'workout preset',
      'Workout Preset',
      'workout plan',
      'Workout Plan',
      null,
      undefined,
      '',
      '   ',
    ];

    for (const source of userSources) {
      // Adding a set
      expect(
        shouldRederiveDurationFromSets({
          initialDurationMinutes: 2,
          initialSets: [{ duration: null, rest_time: 120 }],
          nextSets: [
            { duration: null, rest_time: 120 },
            { duration: null, rest_time: 60 },
          ],
          setsChanged: true,
          durationEdited: false,
          source,
        })
      ).toBe(true);

      // Editing a rest timer
      expect(
        shouldRederiveDurationFromSets({
          initialDurationMinutes: 5.4,
          initialSets: [
            { duration: null, rest_time: 108 },
            { duration: null, rest_time: 108 },
            { duration: null, rest_time: 108 },
          ],
          nextSets: [
            { duration: null, rest_time: 120 },
            { duration: null, rest_time: 108 },
            { duration: null, rest_time: 108 },
          ],
          setsChanged: true,
          durationEdited: false,
          source,
        })
      ).toBe(true);
    }
  });

  it('preserves recorded duration for external synced sources even when rest total equals duration', () => {
    const externalSources = [
      'Health Connect',
      'Garmin',
      'garmin',
      'healthkit',
      'Strava',
    ];

    for (const source of externalSources) {
      expect(
        shouldRederiveDurationFromSets({
          initialDurationMinutes: 2,
          initialSets: [{ duration: null, rest_time: 120 }],
          nextSets: [
            { duration: null, rest_time: 120 },
            { duration: null, rest_time: 60 },
          ],
          setsChanged: true,
          durationEdited: false,
          source,
        })
      ).toBe(false);
    }
  });

  it('re-derives when initial duration matched rest-only sets and a set is added', () => {
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 2,
        initialSets: [{ duration: null, rest_time: 120 }],
        nextSets: [
          { duration: null, rest_time: 120 },
          { duration: null, rest_time: 60 },
        ],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(true);
  });

  it('re-derives when timed sets change duration', () => {
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 30,
        initialSets: [
          { duration: 1800, rest_time: 0 },
          { duration: 600, rest_time: 0 },
        ],
        nextSets: [{ duration: 1800, rest_time: 0 }],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(true);

    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 1,
        initialSets: [{ duration: 60, rest_time: 0 }],
        nextSets: [{ duration: 120, rest_time: 0 }],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(true);

    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 10,
        initialSets: [{ duration: 60, rest_time: 90 }],
        nextSets: [{ duration: 120, rest_time: 90 }],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(true);

    // Timed duration changed while combined duration + rest total stayed 2.5 min
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 10,
        initialSets: [{ duration: 60, rest_time: 90 }],
        nextSets: [{ duration: 120, rest_time: 30 }],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(true);

    // Individual set durations changed ([60, 120] -> [90, 90]) even with equal timed sum
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 10,
        initialSets: [
          { duration: 60, rest_time: 90 },
          { duration: 120, rest_time: 90 },
        ],
        nextSets: [
          { duration: 90, rest_time: 120 },
          { duration: 90, rest_time: 120 },
        ],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(true);
  });

  it('preserves independent or external-source duration when only rest_time changes or timed sets are reordered', () => {
    // Independent manual duration (10 min vs 2.5 min derived): rest-only edit preserves 10
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 10,
        initialSets: [{ duration: 60, rest_time: 90 }],
        nextSets: [{ duration: 60, rest_time: 120 }],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(false);

    // Reordering unchanged timed sets (with or without rest-only edits) preserves independent duration
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 10,
        initialSets: [
          { duration: 60, rest_time: 90 },
          { duration: 120, rest_time: 90 },
        ],
        nextSets: [
          { duration: 120, rest_time: 90 },
          { duration: 60, rest_time: 90 },
        ],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(false);

    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 10,
        initialSets: [
          { duration: 60, rest_time: 90 },
          { duration: 120, rest_time: 90 },
        ],
        nextSets: [
          { duration: 120, rest_time: 120 },
          { duration: 60, rest_time: 120 },
        ],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(false);

    // Adding an untimed set with rest_time alongside a timed set leaves timed duration unchanged
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 10,
        initialSets: [{ duration: 60, rest_time: 90 }],
        nextSets: [
          { duration: 60, rest_time: 90 },
          { duration: null, rest_time: 90 },
        ],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(false);

    // External synced source with matching initial duration (2.5 min): rest-only edit preserves 2.5
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 2.5,
        initialSets: [{ duration: 60, rest_time: 90 }],
        nextSets: [{ duration: 60, rest_time: 120 }],
        setsChanged: true,
        durationEdited: false,
        source: 'Garmin',
      })
    ).toBe(false);

    // Genuinely set-derived manual entry (2.5 min === 60s + 90s): rest-only edit re-derives
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 2.5,
        initialSets: [{ duration: 60, rest_time: 90 }],
        nextSets: [{ duration: 60, rest_time: 120 }],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(true);

    // Genuinely set-derived manual entry (6 min === 60+90+120+90): reorder + rest edit re-derives
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 6,
        initialSets: [
          { duration: 60, rest_time: 90 },
          { duration: 120, rest_time: 90 },
        ],
        nextSets: [
          { duration: 120, rest_time: 120 },
          { duration: 60, rest_time: 120 },
        ],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(true);
  });

  it('always resets to 0 when every set is removed', () => {
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 5.4,
        initialSets: [{ duration: null, rest_time: 75 }],
        nextSets: [],
        setsChanged: true,
        durationEdited: false,
      })
    ).toBe(true);
  });

  it('does not re-derive when the user explicitly edited duration', () => {
    expect(
      shouldRederiveDurationFromSets({
        initialDurationMinutes: 2,
        initialSets: [{ duration: null, rest_time: 120 }],
        nextSets: [
          { duration: null, rest_time: 120 },
          { duration: null, rest_time: 60 },
        ],
        setsChanged: true,
        durationEdited: true,
      })
    ).toBe(false);
  });
});
