import { describe, expect, it } from 'vitest';
import {
  buildCardioCard,
  buildMealCard,
  buildPhotosCard,
  buildProgressCard,
  averageSessionHeartRate,
  buildStrengthCard,
  initialShareChoices,
  isStrengthShareEntry,
  longestLoggingStreak,
  progressSamples,
  rememberableShareChoices,
  renderShareCardSvg,
  shareCardToText,
  shareRoute,
  SHARE_CARD_BACKGROUNDS,
  SHARE_CARD_SIZES,
  summarizeShareWorkouts,
  buildCycleCard,
  cycleShareValues,
  unescapeXml,
  type ExerciseSessionResponse,
  type ShareCardSize,
  type ShareCardWords,
  type ShareContext,
} from '@workspace/shared';

// Every word is its own key, so a test can see which label was drawn.
const words = new Proxy(
  {},
  {
    get: (_, key: string) =>
      [
        'weekNumber',
        'yearTitle',
        'photosTitle',
        'setsCount',
        'minutes',
      ].includes(key)
        ? (n: number) => `${key}:${n}`
        : key,
  }
) as ShareCardWords;

const context = (on: ShareContext['on']): ShareContext => ({
  on,
  words,
  units: { weight: 'lbs', distance: 'miles', energy: 'kcal', locale: 'en-US' },
});

const progressInput = {
  weights: [
    { date: '2026-09-01', weightKg: 100 },
    { date: '2026-12-01', weightKg: 90 },
  ],
  today: '2026-12-01',
  period: 'all' as const,
  formatDay: (day: string) => day,
  medication: { name: 'Zepbound', dose: '5 mg', startDate: '2026-09-01' },
  streakDays: 12,
};

describe('share cards', () => {
  it('counts body weight, assistance and carries on a strength card', () => {
    const card = buildStrengthCard(
      {
        name: 'Session',
        date: 'today',
        bodyWeightKg: 80,
        exercises: [
          {
            name: 'Assisted pull-up',
            modality: 'bodyweight_reps',
            sets: [{ weight: -30, reps: 5 }],
          },
          {
            name: 'Carry',
            modality: 'weight_distance',
            sets: [{ weight: 40, distance: 0.02 }],
          },
        ],
      },
      context({ sets: true, volume: true })
    );
    // 50 kg moved 5 times is 250 kg, 551 lb.
    expect(shareCardToText(card)).toContain('551');
    expect(card.rows?.[0]?.value).toContain('-66');
    expect(card.rows?.[1]?.value).toContain('20 m');
    expect(
      isStrengthShareEntry({
        modality: 'weight_distance',
        distance: 0.02,
        sets: [{ weight: 40, distance: 0.02 }],
      })
    ).toBe(true);
    expect(
      isStrengthShareEntry({
        modality: 'duration_distance',
        distance: 5,
        sets: [{ reps: 1 }],
      })
    ).toBe(false);
  });

  it('keeps a 30 day window to 30 days', () => {
    const samples = progressSamples(
      [
        { date: '2026-11-01', weightKg: 100 },
        { date: '2026-11-02', weightKg: 99 },
        { date: '2026-12-01', weightKg: 90 },
      ],
      '2026-12-01',
      '30'
    );
    expect(samples.map((s) => s.date)).toEqual(['2026-11-02', '2026-12-01']);
  });

  it('writes photo captions into the text', () => {
    const card = buildPhotosCard(
      {
        before: { date: '2026-09-01', href: 'data:,a' },
        after: { date: '2026-12-01', href: 'data:,b' },
        formatDay: (day) => day,
      },
      context({ dates: true })
    );
    expect(shareCardToText(card)).toContain('2026-09-01');
  });

  it('leaves private details off the progress card and its text by default', () => {
    const card = buildProgressCard(
      progressInput,
      context(initialShareChoices('progress'))
    );
    const everything =
      renderShareCardSvg(card, { size: 'post', background: 'dark' }) +
      shareCardToText(card);
    expect(everything).not.toContain('Zepbound');
    expect(everything).not.toContain('5 mg');
    // 90 kg, the current weight, in pounds.
    expect(everything).not.toContain('198');
    // The change is what is shown: 10 kg is 22 lb.
    expect(card.hero?.value).toBe('-22 lb');
    expect(shareCardToText(card)).toContain('-22 lb');
    expect(
      renderShareCardSvg(card, { size: 'post', background: 'dark' })
    ).toContain('-22 lb');
  });

  it('shows private details once they are turned on', () => {
    const card = buildProgressCard(
      progressInput,
      context({
        ...initialShareChoices('progress'),
        weight: true,
        medication: true,
        dose: true,
      })
    );
    const text = shareCardToText(card);
    expect(text).toContain('Zepbound');
    expect(text).toContain('5 mg');
    expect(text).toContain('198');
  });

  it('never remembers a private switch', () => {
    const remembered = rememberableShareChoices('progress', {
      trend: false,
      weight: true,
      medication: true,
    });
    expect(remembered).toEqual({ trend: false });
    expect(
      initialShareChoices('progress', { trend: false, weight: true })
    ).toMatchObject({ trend: false, weight: false });
  });

  it('hides missing data instead of showing zero', () => {
    const card = buildCardioCard(
      { name: 'Walk', date: '1 Dec', distanceKm: null, durationMinutes: null },
      context(initialShareChoices('cardio'))
    );
    expect(card.hero).toBeUndefined();
    expect(card.stats ?? []).toEqual([]);
  });

  it('cuts both ends off a route unless asked not to', () => {
    // About 1.1 km due north, one point every 11 m.
    const points = Array.from({ length: 101 }, (_, i) => ({
      lat: 51 + i * 0.0001,
      lon: 0,
    }));
    const trimmed = shareRoute(points, true);
    expect(trimmed[0]!.lat).toBeGreaterThan(51.0017);
    expect(trimmed.at(-1)!.lat).toBeLessThan(51.0083);
    expect(shareRoute(points, false)).toHaveLength(101);
  });

  it('escapes names that come from other people', () => {
    const card = buildMealCard(
      {
        name: '<script>&"Soup"',
        subtitle: 'Lunch',
        calories: 100,
        items: [{ name: '</text><image href="x">', amount: '1 g' }],
      },
      context(initialShareChoices('meal'))
    );
    const svg = renderShareCardSvg(card, {
      size: 'square',
      background: 'light',
    });
    expect(svg).not.toContain('<script>');
    expect(svg).not.toContain('<image href="x">');
  });

  it('draws every size and background at its own dimensions', () => {
    const card = buildStrengthCard(
      {
        name: 'A very long workout name '.repeat(10),
        date: '1 Dec',
        exercises: Array.from({ length: 20 }, (_, i) => ({
          name: `Exercise ${i}`,
          sets: [{ weight: 100, reps: 5 }],
        })),
      },
      context(initialShareChoices('strength'))
    );
    for (const size of Object.keys(SHARE_CARD_SIZES) as ShareCardSize[]) {
      for (const background of SHARE_CARD_BACKGROUNDS) {
        const svg = renderShareCardSvg(card, { size, background });
        expect(svg).toContain(`width="${SHARE_CARD_SIZES[size].width}"`);
        expect(svg).not.toContain('NaN');
      }
    }
  });

  it('keeps every shown number on a short card', () => {
    const card = buildProgressCard(
      progressInput,
      context({
        trend: true,
        streak: true,
        weight: true,
        medication: true,
        dose: true,
      })
    );
    for (const size of ['wide', 'square'] as const) {
      const svg = renderShareCardSvg(card, { size, background: 'dark' });
      expect(svg).toContain('Zepbound');
      expect(svg).toContain('5 mg');
      expect(svg).toContain('scale(');
    }
  });

  it('uses the chosen color with text that can be read on it', () => {
    const card = buildProgressCard(progressInput, context({}));
    const draw = (color: string) =>
      renderShareCardSvg(card, { size: 'post', background: 'color', color });
    expect(draw('#FFCC00')).toContain('fill="#FFCC00"');
    expect(draw('#FFCC00')).toContain('fill="#111a2e"');
    expect(draw('#111111')).toContain('fill="#ffffff"');
    // Anything that is not a color never reaches the SVG.
    expect(draw('"/><script>')).not.toContain('script');
  });

  it('counts the longest run of logged days', () => {
    expect(
      longestLoggingStreak(
        ['2026-12-10', '2026-12-05', '2026-12-04', '2026-12-03'],
        '2026-12-10'
      )
    ).toBe(3);
    expect(longestLoggingStreak([], '2026-12-10')).toBe(0);
  });
});

describe('summarizeShareWorkouts', () => {
  const single = (over: Record<string, unknown>) =>
    ({
      type: 'individual',
      id: String(over['name'] ?? 'x'),
      entry_date: '2026-12-28',
      duration_minutes: 10,
      source: 'manual',
      sets: [],
      exercise_snapshot: {
        name: 'Run',
        modality: 'duration_distance',
        category: 'cardio',
      },
      ...over,
    }) as unknown as ExerciseSessionResponse;
  const lift = (name: string) =>
    single({
      name,
      exercise_snapshot: {
        name,
        modality: 'weight_reps',
        category: 'strength',
      },
    });

  it('counts lifts logged one by one as one workout', () => {
    expect(
      summarizeShareWorkouts([lift('Squat'), lift('Bench'), single({})])
    ).toEqual({ workouts: 2, minutes: 30 });
  });

  it('leaves out untouched plan rows and Active Calories', () => {
    const planned = single({ source: 'Workout Plan' });
    const tracker = single({
      exercise_snapshot: { name: 'Active Calories' },
    });
    const plannedSession = {
      type: 'preset',
      id: 'p',
      entry_date: '2026-12-28',
      status: 'planned',
      total_duration_minutes: 45,
      exercises: [],
    } as unknown as ExerciseSessionResponse;
    expect(summarizeShareWorkouts([planned, tracker, plannedSession])).toEqual({
      workouts: 0,
      minutes: 0,
    });
  });

  it('keeps plan rows that were edited or started', () => {
    const edited = single({ source: 'Workout Plan', edited: true });
    const started = {
      type: 'preset',
      id: 'p',
      entry_date: '2026-12-28',
      status: 'planned',
      total_duration_minutes: 20,
      exercises: [{ sets: [{ started_at: '2026-12-28T10:00:00.000Z' }] }],
    } as unknown as ExerciseSessionResponse;
    expect(summarizeShareWorkouts([edited, started])).toEqual({
      workouts: 2,
      minutes: 30,
    });
  });

  it('keeps a plan workout whose own details were edited', () => {
    const preset = {
      type: 'preset',
      id: 'p',
      entry_date: '2026-12-28',
      status: 'planned',
      edited: true,
      total_duration_minutes: 20,
      exercises: [],
    } as unknown as ExerciseSessionResponse;
    expect(summarizeShareWorkouts([preset])).toEqual({
      workouts: 1,
      minutes: 20,
    });
  });
});

describe('strength card timed holds', () => {
  it('reads the seconds an older hold stored in reps', () => {
    const words = new Proxy(
      { setsCount: (n: number) => `${n} sets` } as Record<string, unknown>,
      { get: (t, k: string) => t[k] ?? k }
    ) as never;
    const card = buildStrengthCard(
      {
        name: 'Core',
        date: 'Jan 2',
        exercises: [
          {
            name: 'Plank',
            modality: 'duration',
            sets: [{ reps: 60, duration: null }],
          },
        ],
      },
      { on: { sets: true }, units: { locale: 'en' } as never, words }
    );
    expect(card.rows).toEqual([{ label: 'Plank', value: '1 sets · 1:00' }]);
  });
});

describe('cycle card', () => {
  const overview = {
    settings: { mode: 'standard', discreet_mode: false },
    phase: 'fertile',
    cycleDay: 12,
    stats: { avgCycleLength: 29, avgPeriodLength: 5, sampleSize: 3 },
    prediction: { cycles: [{ periodStart: '2027-01-14' }] },
    late: { isLate: false },
  };

  it('starts with every detail off and never remembers one', () => {
    const choices = initialShareChoices('cycle', { cycleDay: true });
    expect(Object.values(choices).some(Boolean)).toBe(false);
  });

  it('leaves out values it does not know', () => {
    const values = cycleShareValues({
      ...overview,
      stats: { ...overview.stats, sampleSize: 0 },
      late: { isLate: true },
    });
    expect(values.cycleLength).toBeNull();
    expect(values.periodLength).toBeNull();
    expect(values.nextPeriodStart).toBeNull();
  });

  it('names no fertile window where the screen shows none', () => {
    expect(cycleShareValues(overview).phase).toBe('fertile');
    expect(
      cycleShareValues({
        ...overview,
        settings: { show_fertile_window: false },
      }).phase
    ).toBe('follicular');
  });

  it('names no cycle or period in discreet mode, and the day only once', () => {
    const words = new Proxy(
      { days: (d: number) => `${d}` } as Record<string, unknown>,
      { get: (t, k: string) => t[k] ?? k }
    ) as never;
    const on = {
      ring: true,
      phase: true,
      cycleLength: true,
      periodLength: true,
      cycleDay: true,
      nextPeriod: true,
    };
    const card = buildCycleCard(
      {
        cycleLength: 29,
        periodLength: 5,
        cycleDay: 9,
        phase: 'follicular',
        nextPeriod: 'Jan 14',
        discreet: true,
      },
      { on, units: { locale: 'en' } as never, words }
    );
    expect(card.ring?.today?.label).toBe('discreetCycleDay');
    expect([card.title, ...card.stats!.map((s) => s.label)]).toEqual([
      'discreetTitle',
      'discreetAvgCycle',
      'discreetAvgPeriod',
      'discreetNextPeriod',
    ]);
  });

  it('draws no period arc with that switch off, and keeps the day in text', () => {
    const words = new Proxy(
      { days: (d: number) => `${d}` } as Record<string, unknown>,
      { get: (t, k: string) => t[k] ?? k }
    ) as never;
    const card = buildCycleCard(
      { cycleLength: 29, periodLength: 5, cycleDay: 9 },
      {
        on: {
          ring: true,
          cycleLength: true,
          cycleDay: true,
          periodLength: false,
        },
        units: { locale: 'en' } as never,
        words,
      }
    );
    expect(card.ring?.periodDays).toBeNull();
    expect(shareCardToText(card)).toContain('cycleDay: 9');
  });

  it('exports no day with that switch off, and localizes it with it on', () => {
    const words = new Proxy(
      { days: (d: number) => `${d}` } as Record<string, unknown>,
      { get: (t, k: string) => t[k] ?? k }
    ) as never;
    const input = { cycleLength: 29, periodLength: 5, cycleDay: 9 };
    const units = { locale: 'ar-EG' } as never;
    const hidden = buildCycleCard(input, {
      on: { ring: true, cycleLength: true, cycleDay: false },
      units,
      words,
    });
    expect(hidden.ring?.today).toBeUndefined();
    expect(shareCardToText(hidden)).not.toContain('cycleDay');

    const shown = buildCycleCard(input, {
      on: { ring: true, cycleLength: true, cycleDay: true },
      units,
      words,
    });
    expect(shown.ring?.today?.text).toBe(
      new Intl.NumberFormat('ar-EG').format(9)
    );
    expect(shown.ring?.today?.text).not.toBe('9');
  });

  it('draws no ring with the cycle length switch off', () => {
    const words = new Proxy(
      { days: (d: number) => `${d}` } as Record<string, unknown>,
      { get: (t, k: string) => t[k] ?? k }
    ) as never;
    const card = buildCycleCard(
      { cycleLength: 29, periodLength: 5, cycleDay: 9 },
      {
        on: { ring: true, periodLength: true, cycleDay: true },
        units: { locale: 'en' } as never,
        words,
      }
    );
    expect(card.ring).toBeUndefined();
    expect(card.stats!.map((s) => s.label)).toEqual(['avgPeriod', 'cycleDay']);
  });

  it('gives no day or next date in pregnancy mode', () => {
    const values = cycleShareValues({
      ...overview,
      settings: { mode: 'pregnant' },
    });
    expect(values.cycleDay).toBeNull();
    expect(values.nextPeriodStart).toBeNull();
  });
});

describe('unescapeXml', () => {
  it('gives back the name that was typed', () => {
    expect(unescapeXml('Mac &amp; &quot;Cheese&quot; &lt;3')).toBe(
      'Mac & "Cheese" <3'
    );
    expect(unescapeXml('&amp;lt;')).toBe('&lt;');
  });
});

describe('averageSessionHeartRate', () => {
  it('weights each exercise by its length', () => {
    expect(
      averageSessionHeartRate([
        { avg_heart_rate: 100, duration_minutes: 10 },
        { avg_heart_rate: 160, duration_minutes: 50 },
      ])
    ).toBe(150);
  });

  it('is null with no heart rate', () => {
    expect(averageSessionHeartRate([{ duration_minutes: 10 }])).toBeNull();
  });
});
