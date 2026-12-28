import { readFileSync } from 'node:fs';
import { COACH_SIGNAL_KEYS } from '@workspace/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveTextAiProvider: vi.fn(),
  dispatchAiRequest: vi.fn(),
}));
vi.mock('../ai/resolveTextAiProvider.js', () => ({
  resolveTextAiProvider: mocks.resolveTextAiProvider,
}));
vi.mock('../ai/providerDispatch.js', () => ({
  dispatchAiRequest: mocks.dispatchAiRequest,
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import {
  askMessage,
  composeCoachMessage,
  judgeCustomCoach,
} from '../services/coachMessageService.js';

const input = {
  userId: 'u1',
  coachKey: 'recovery',
  coachName: null,
  coachInstructions: null,
  ruleId: 'protein_after_strength',
  because: [
    {
      signal: 'protein_pct_of_goal' as const,
      value: 61,
      op: 'lt' as const,
      threshold: 70,
    },
  ],
  signals: { protein_pct_of_goal: 61 },
  profile: {
    user_id: 'u1',
    diet_type: 'vegetarian' as const,
    foods_avoid: 'mushrooms',
    foods_prefer: null,
    tone: 'friendly' as const,
    notes: null,
    checkin_times: ['08:00'],
    max_messages_per_day: 3,
    paused_until: null,
    pause_reason: null,
  },
  allergens: ['peanuts'],
  language: 'en',
  topFoods: ['Greek yogurt'],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveTextAiProvider.mockResolvedValue({
    provider: { service_type: 'openai' },
    networkPolicy: {},
  });
});

describe('composeCoachMessage', () => {
  it('uses a fixed template when no AI provider is set up', async () => {
    mocks.resolveTextAiProvider.mockResolvedValue(null);
    const result = await composeCoachMessage(input);
    expect(result.source).toBe('template');
    expect(result.templateKey).toBe(
      'coaches.templates.recovery.protein_after_strength'
    );
    expect(result.templateParams).toEqual({ protein_pct_of_goal: 61 });
    expect(mocks.dispatchAiRequest).not.toHaveBeenCalled();
  });

  it('asks whether a pattern was mentioned and reports it in any language', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: true,
      text: '',
      json: {
        message: 'An Tagen mit mehr Koffein schläfst du später ein.',
        mentioned_pattern: true,
      },
    });
    const result = await composeCoachMessage({
      ...input,
      language: 'de',
      pattern: 'On days with more caffeine, bedtime is later.',
    });
    expect(result.mentionedPattern).toBe(true);
    const call = mocks.dispatchAiRequest.mock.calls[0][0];
    expect(call.jsonSchema.required).toContain('mentioned_pattern');
  });

  it('reports a pattern the AI left out, and does not ask without one', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: true,
      text: '',
      json: { message: 'Keep it steady.', mentioned_pattern: false },
    });
    const withPattern = await composeCoachMessage({
      ...input,
      pattern: 'On days with Walk, mood is better.',
    });
    expect(withPattern.mentionedPattern).toBe(false);
    mocks.dispatchAiRequest.mockClear();
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: true,
      text: '',
      json: { message: 'Keep it steady.' },
    });
    const without = await composeCoachMessage(input);
    expect(without.mentionedPattern).toBeUndefined();
    const call = mocks.dispatchAiRequest.mock.calls[0][0];
    expect(call.jsonSchema.required).toEqual(['message']);
  });

  it('writes the message with the AI and gives it the facts, diet and allergies', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: true,
      text: '',
      json: { message: '  Try lentil soup tonight.  ' },
    });
    const result = await composeCoachMessage(input);
    expect(result).toMatchObject({
      text: 'Try lentil soup tonight.',
      source: 'ai',
      templateKey: null,
    });
    const prompt = mocks.dispatchAiRequest.mock.calls[0][0].prompt as string;
    expect(prompt).toContain('protein_pct_of_goal: 61');
    expect(prompt).toContain('Diet: vegetarian');
    expect(prompt).toContain('Foods to avoid: mushrooms');
    expect(prompt).toContain('Allergies: peanuts');
    expect(prompt).toContain('Greek yogurt');
    expect(prompt).toContain('You are the Recovery coach');
  });

  it('falls back to the template when the AI call fails', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: false,
      category: 'upstream_error',
      detail: 'boom',
    });
    const result = await composeCoachMessage(input);
    expect(result.source).toBe('template_fallback');
    expect(result.templateKey).not.toBeNull();
  });

  it('falls back when the AI answers with no message', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: true,
      text: '',
      json: { message: '   ' },
    });
    expect((await composeCoachMessage(input)).source).toBe('template_fallback');
  });

  it('preserves caller deadline across resolveTextAiProvider and falls back when expired', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-23T14:00:00.000Z'));
      const controller = new AbortController();
      mocks.resolveTextAiProvider.mockImplementationOnce(async () => {
        vi.advanceTimersByTime(10_000);
        return {
          provider: { service_type: 'openai' },
          networkPolicy: {},
        };
      });
      mocks.dispatchAiRequest.mockResolvedValue({
        ok: true,
        text: '',
        json: { message: 'Keep it steady.' },
      });
      await composeCoachMessage({
        ...input,
        deadlineMs: Date.now() + 30_000,
        signal: controller.signal,
      });
      expect(mocks.resolveTextAiProvider).toHaveBeenCalledWith(
        'u1',
        undefined,
        expect.objectContaining({
          deadlineMs: expect.any(Number),
          signal: expect.any(AbortSignal),
        })
      );
      expect(mocks.dispatchAiRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          maxTimeoutMs: 20_000,
          signal: controller.signal,
        })
      );

      // When resolveTextAiProvider consumes the entire deadline, fall back without dispatching.
      mocks.dispatchAiRequest.mockClear();
      mocks.resolveTextAiProvider.mockImplementationOnce(async () => {
        vi.advanceTimersByTime(15_000);
        return {
          provider: { service_type: 'openai' },
          networkPolicy: {},
        };
      });
      const expired = await composeCoachMessage({
        ...input,
        deadlineMs: Date.now() + 10_000,
      });
      expect(expired.source).toBe('template_fallback');
      expect(mocks.dispatchAiRequest).not.toHaveBeenCalled();

      // A hung provider lookup aborts its lookup signal and does not overrun the delivery deadline.
      mocks.dispatchAiRequest.mockClear();
      let observedLookupSignal: AbortSignal | undefined;
      mocks.resolveTextAiProvider.mockImplementationOnce(
        (_userId, _actorIsAdmin, options) => {
          observedLookupSignal = options?.signal;
          return new Promise(() => undefined);
        }
      );
      const hungPromise = composeCoachMessage({
        ...input,
        deadlineMs: Date.now() + 5_000,
      });
      expect(observedLookupSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(5_000);
      const hung = await hungPromise;
      expect(observedLookupSignal?.aborted).toBe(true);
      expect(hung.source).toBe('template_fallback');
      expect(mocks.dispatchAiRequest).not.toHaveBeenCalled();

      // A PostgreSQL statement_timeout (57014) maps to template_fallback, not missing-provider template.
      mocks.dispatchAiRequest.mockClear();
      mocks.resolveTextAiProvider.mockRejectedValueOnce(
        Object.assign(
          new Error('canceling statement due to statement timeout'),
          {
            code: '57014',
          }
        )
      );
      const dbTimedOut = await composeCoachMessage({
        ...input,
        deadlineMs: Date.now() + 5_000,
      });
      expect(dbTimedOut.source).toBe('template_fallback');
      expect(mocks.dispatchAiRequest).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('caps a long answer at 400 characters', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: true,
      text: '',
      json: { message: 'x'.repeat(900) },
    });
    expect((await composeCoachMessage(input)).text).toHaveLength(400);
  });
});

describe('cycle awareness', () => {
  it('tells the AI the phase only when there is one', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: true,
      text: '',
      json: { message: 'Hi.' },
    });
    await composeCoachMessage({ ...input, signals: { cycle_phase: 'luteal' } });
    expect(mocks.dispatchAiRequest.mock.calls[0][0].prompt).toContain(
      'Cycle phase today: luteal'
    );
    await composeCoachMessage({
      ...input,
      signals: { protein_pct_of_goal: 61 },
    });
    expect(mocks.dispatchAiRequest.mock.calls[1][0].prompt).not.toContain(
      'Cycle phase'
    );
  });
});

describe('askMessage', () => {
  it('gives fixed, translatable question text', () => {
    expect(askMessage('energy')).toEqual({
      text: expect.stringContaining('energy'),
      key: 'coaches.questions.energy.ask',
    });
    expect(askMessage('habit_done').key).toBe(
      'coaches.questions.habit_done.ask'
    );
  });
});

describe('composeCoachMessage extras', () => {
  it('quotes the extra facts and what it proposes, and picks the sub-template', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: true,
      text: '',
      json: { message: 'Easy day.' },
    });
    await composeCoachMessage({
      ...input,
      coachKey: 'daily_outlook',
      ruleId: 'outlook',
      extraFacts: { verdict: 'easy' },
      templateSubkey: 'easy',
      proposes: 'a protein goal of 165 g for today only',
    });
    const prompt = mocks.dispatchAiRequest.mock.calls[0][0].prompt as string;
    expect(prompt).toContain('verdict: easy');
    expect(prompt).toContain('165 g for today only');
    mocks.resolveTextAiProvider.mockResolvedValue(null);
    const fixed = await composeCoachMessage({
      ...input,
      coachKey: 'daily_outlook',
      ruleId: 'outlook',
      extraFacts: { verdict: 'easy' },
      templateSubkey: 'easy',
    });
    expect(fixed.templateKey).toBe(
      'coaches.templates.daily_outlook.outlook.easy'
    );
    expect(fixed.templateParams).toMatchObject({ verdict: 'easy' });
  });

  it('explains the weekly intake percentage in the AI prompt', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({ ok: false, category: 'x' });
    await composeCoachMessage({
      ...input,
      coachKey: 'weekly_review',
      ruleId: 'weekly',
      because: [],
      extraFacts: { days_logged: 6, average_intake_percent_of_target: 109 },
    });
    const prompt = mocks.dispatchAiRequest.mock.calls[0][0].prompt as string;
    expect(prompt).toContain(
      'average_intake_percent_of_target (average daily intake as a percent of the calorie target, not adherence): 109'
    );
    expect(prompt).not.toContain('followed_target_percent');
  });

  it('saves the weekly review with no calorie target under the text that needs no share of it', async () => {
    const weekly = {
      ...input,
      coachKey: 'weekly_review',
      ruleId: 'weekly',
      because: [],
    };
    mocks.resolveTextAiProvider.mockResolvedValue(null);
    const noTarget = await composeCoachMessage({
      ...weekly,
      extraFacts: { days_logged: 6 },
    });
    expect(noTarget.templateKey).toBe(
      'coaches.templates.weekly_review.weekly_no_target'
    );
    expect(noTarget.templateParams).toEqual({ days_logged: 6 });
    expect(noTarget.text).toBe('Coach note (weekly review). Days logged: 6.');

    const withTarget = await composeCoachMessage({
      ...weekly,
      extraFacts: { days_logged: 6, followed_target_percent: 92 },
    });
    expect(withTarget.templateKey).toBe(
      'coaches.templates.weekly_review.weekly'
    );

    expect(withTarget.templateParams).toMatchObject({
      average_intake_percent_of_target: 92,
    });

    const current = await composeCoachMessage({
      ...weekly,
      extraFacts: { days_logged: 6, average_intake_percent_of_target: 109 },
    });
    expect(current.templateParams).toMatchObject({
      average_intake_percent_of_target: 109,
      followed_target_percent: 109,
    });
    expect(current.text).not.toContain('followed_target_percent');

    mocks.resolveTextAiProvider.mockResolvedValue({
      provider: { service_type: 'openai' },
      networkPolicy: {},
    });
    mocks.dispatchAiRequest.mockResolvedValue({ ok: false, category: 'x' });
    const fallback = await composeCoachMessage({
      ...weekly,
      extraFacts: { days_logged: 6 },
    });
    expect(fallback).toMatchObject({
      source: 'template_fallback',
      templateKey: 'coaches.templates.weekly_review.weekly_no_target',
    });
    const prompt = mocks.dispatchAiRequest.mock.calls[0][0].prompt as string;
    expect(prompt).toMatch(/Facts:\ndays_logged: 6$/);
  });
});

describe('fixed text', () => {
  const custom = {
    ...input,
    coachKey: null,
    coachName: 'Race prep',
    ruleId: 'r1',
  };
  beforeEach(() => mocks.resolveTextAiProvider.mockResolvedValue(null));

  it('names the numbers of a custom coach in words, with their units', async () => {
    const { text } = await composeCoachMessage({
      ...custom,
      because: [
        { signal: 'steps_pct_of_goal', value: 30, op: 'lt', threshold: 50 },
        { signal: 'symptom_days_last_7', value: 3, op: 'gte', threshold: 3 },
        {
          signal: 'weight_trend_direction',
          value: 'away',
          op: 'eq',
          threshold: 'away',
        },
      ],
    });
    expect(text).toBe(
      'Race prep. Steps (% of goal): 30%, Symptom days (last 7 days): 3 days, Weight trend: away from your goal.'
    );
  });

  it('says the length of a workout once', async () => {
    const { text } = await composeCoachMessage({
      ...custom,
      because: [
        { signal: 'workout_duration_min', value: 45, op: 'gte', threshold: 30 },
      ],
      extraFacts: { workout: 'Bench Press', workout_minutes: 45 },
    });
    expect(text).toBe(
      'Race prep. Workout: Bench Press, Workout length: 45 min.'
    );
  });

  it('is only the name when there are no numbers', async () => {
    const { text } = await composeCoachMessage({ ...custom, because: [] });
    expect(text).toBe('Race prep.');
  });

  it.each<Record<string, number | string>>([
    { verdict: 'easy' },
    { protein_goal_from: 150, protein_goal_to: 165 },
    {
      days_logged: 6,
      observed_kg_per_week: -0.4,
      expected_kg_per_week: -0.5,
      average_intake_percent_of_target: 109,
    },
    { observed_lbs_per_week: -0.9, expected_lbs_per_week: -1.1 },
    { plan_step_up: 2, plan_lighter: 1 },
    { a_new_fact: 1 },
  ])('shows no raw fact name for %j', async (extraFacts) => {
    const { text } = await composeCoachMessage({
      ...custom,
      because: [],
      extraFacts,
    });
    expect(text).not.toContain('_');
  });

  it.each([
    '../SparkyFitnessFrontend/public/locales/en/translation.json',
    '../SparkyFitnessMobile/src/localization/locales/en/translation.json',
  ])('names every signal as the app does (%s)', async (path) => {
    const { coaches } = JSON.parse(
      readFileSync(new URL(path, new URL('../', import.meta.url)), 'utf8')
    ) as { coaches: { signals: Record<string, string> } };
    for (const signal of COACH_SIGNAL_KEYS) {
      const { text } = await composeCoachMessage({
        ...custom,
        because: [{ signal, value: 1, op: 'eq', threshold: 1 }],
      });
      expect(text).toContain(`${coaches.signals[signal]}: 1`);
    }
  });
});

describe('judgeCustomCoach', () => {
  const judge = {
    userId: 'u1',
    coachName: 'Race prep',
    coachInstructions: 'Short and direct.',
    aiRule: 'Tell me if anything looks off for my half marathon.',
    signals: { water_pct_of_goal: 20, sleep_minutes_vs_avg: null },
    profile: null,
    allergens: ['peanuts'],
    language: 'en',
  };

  it('returns the message when the AI decides to speak', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: true,
      text: '',
      json: { speak: true, message: ' Drink more today. ' },
    });
    expect(await judgeCustomCoach(judge)).toBe('Drink more today.');
    const prompt = mocks.dispatchAiRequest.mock.calls[0][0].prompt as string;
    expect(prompt).toContain('water_pct_of_goal: 20');
    expect(prompt).not.toContain('sleep_minutes_vs_avg');
    expect(prompt).toContain('half marathon');
  });

  it.each([
    ['says no', { ok: true, text: '', json: { speak: false, message: 'x' } }],
    [
      'gives no message',
      { ok: true, text: '', json: { speak: true, message: '  ' } },
    ],
    ['answers with something else', { ok: true, text: '', json: null }],
    ['fails', { ok: false, category: 'timeout', detail: 'slow' }],
  ])('stays quiet when the AI %s', async (_name, result) => {
    mocks.dispatchAiRequest.mockResolvedValue(result);
    expect(await judgeCustomCoach(judge)).toBeNull();
  });

  it('keeps steps, mood against usual and symptom days out of the prompt', async () => {
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: true,
      text: '',
      json: null,
    });
    await judgeCustomCoach({
      ...judge,
      signals: {
        water_pct_of_goal: 20,
        steps_pct_of_goal: 30,
        mood_pct_of_avg: 60,
        symptom_days_last_7: 4,
      },
      toolCategories: ['food', 'exercise', 'checkin', 'goals', 'medications'],
    });
    const prompt = mocks.dispatchAiRequest.mock.calls[0][0].prompt as string;
    expect(prompt).toContain('water_pct_of_goal: 20');
    expect(prompt).not.toMatch(/steps_pct|mood_pct|symptom_days/);
  });

  it('preserves caller deadline across resolveTextAiProvider when judging a custom coach', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-23T14:00:00.000Z'));
      const controller = new AbortController();
      mocks.resolveTextAiProvider.mockImplementationOnce(async () => {
        vi.advanceTimersByTime(5_000);
        return {
          provider: { service_type: 'openai' },
          networkPolicy: {},
        };
      });
      mocks.dispatchAiRequest.mockResolvedValue({
        ok: true,
        text: '',
        json: { speak: true, message: 'Drink more.' },
      });
      await judgeCustomCoach({
        ...judge,
        deadlineMs: Date.now() + 25_000,
        signal: controller.signal,
      });
      expect(mocks.dispatchAiRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          maxTimeoutMs: 20_000,
          signal: controller.signal,
        })
      );

      mocks.dispatchAiRequest.mockClear();
      mocks.resolveTextAiProvider.mockImplementationOnce(async () => {
        vi.advanceTimersByTime(15_000);
        return {
          provider: { service_type: 'openai' },
          networkPolicy: {},
        };
      });
      expect(
        await judgeCustomCoach({
          ...judge,
          deadlineMs: Date.now() + 10_000,
        })
      ).toBeNull();
      expect(mocks.dispatchAiRequest).not.toHaveBeenCalled();

      // A hung lookup aborts its lookup signal and returns null at the deadline.
      mocks.dispatchAiRequest.mockClear();
      let judgeLookupSignal: AbortSignal | undefined;
      mocks.resolveTextAiProvider.mockImplementationOnce(
        (_userId, _actorIsAdmin, options) => {
          judgeLookupSignal = options?.signal;
          return new Promise(() => undefined);
        }
      );
      const hungJudgePromise = judgeCustomCoach({
        ...judge,
        deadlineMs: Date.now() + 5_000,
      });
      expect(judgeLookupSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await hungJudgePromise).toBeNull();
      expect(judgeLookupSignal?.aborted).toBe(true);
      expect(mocks.dispatchAiRequest).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays quiet with no AI provider, without calling anything', async () => {
    mocks.resolveTextAiProvider.mockResolvedValue(null);
    expect(await judgeCustomCoach(judge)).toBeNull();
    expect(mocks.dispatchAiRequest).not.toHaveBeenCalled();
  });
});
