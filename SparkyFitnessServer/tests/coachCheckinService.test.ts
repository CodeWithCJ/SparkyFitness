import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  repo: {
    listCheckinCandidates: vi.fn(),
    claimCheckin: vi.fn(),
    listCoaches: vi.fn(),
    countNudgesForDay: vi.fn(),
    getNudgeKeysForDay: vi.fn(),
    findNudgedExerciseEntryIds: vi.fn(),
    getProfile: vi.fn(),
    insertNudgeWithChatMessage: vi.fn(),
    countWinsForDay: vi.fn(),
    claimEventScan: vi.fn(),
    unclaimEventScan: vi.fn(),
    getLastDayWithSignal: vi.fn(),
    listMentionedInsights: vi.fn(),
  },
  getInsights: vi.fn(),
  isShuttingDown: vi.fn(() => false),
  shutdownController: new AbortController(),
  getCoachSignals: vi.fn(),
  composeCoachMessage: vi.fn(),
  judgeCustomCoach: vi.fn(),
  buildSuggestion: vi.fn(),
  findCoachCompareLink: vi.fn(),
  getEntriesCreatedSince: vi.fn(),
  describeWorkout: vi.fn(),
  getPersonalRecordMatrix: vi.fn(),
  loadUserTimezone: vi.fn(),
  getUserPreferences: vi.fn(),
}));

vi.mock('../models/aiCoachRepository.js', () => ({ default: mocks.repo }));
vi.mock('../services/trainingBreakService.js', () => ({
  getTimeOffStateOrNone: vi.fn(async () => ({ quiet: false, pauses: [] })),
}));
vi.mock('../services/coachSignalService.js', () => ({
  getCoachSignals: mocks.getCoachSignals,
  describeWorkout: mocks.describeWorkout,
}));
vi.mock('../services/coachMessageService.js', () => ({
  composeCoachMessage: mocks.composeCoachMessage,
  judgeCustomCoach: mocks.judgeCustomCoach,
  askMessage: (question: string) => ({
    text: `ask ${question}`,
    key: `coaches.questions.${question}.ask`,
  }),
}));
vi.mock('../services/insightsService.js', () => ({
  getInsights: mocks.getInsights,
}));
vi.mock('../services/coachCompareService.js', () => ({
  findCoachCompareLink: mocks.findCoachCompareLink,
  compareLinkFacts: () => ({ finding: 'Steps and sleep', days_compared: 62 }),
}));
vi.mock('../services/coachSuggestionService.js', () => ({
  buildSuggestion: mocks.buildSuggestion,
}));
vi.mock('../models/coachSignalRepository.js', () => ({
  default: { getEntriesCreatedSince: mocks.getEntriesCreatedSince },
}));
vi.mock('../models/cycleRepository.js', () => ({
  default: { getSettings: vi.fn().mockResolvedValue(null) },
}));
vi.mock('../services/exerciseStatsService.js', () => ({
  default: { getPersonalRecordMatrix: mocks.getPersonalRecordMatrix },
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: {
    resolveZonesForUser: vi
      .fn()
      .mockResolvedValue({ floors: [100, 120, 140, 160, 180] }),
  },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: mocks.loadUserTimezone,
}));
vi.mock('../models/foodMisc.js', () => ({
  default: { getTopFoods: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../models/preferenceRepository.js', () => ({
  default: {
    getUserPreferences: mocks.getUserPreferences,
  },
}));
vi.mock('../services/allergenPreferenceService.js', () => ({
  default: { getAllergenPreferences: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/shutdownHooks.js', () => ({
  isShuttingDown: () => mocks.isShuttingDown(),
  get shutdownSignal() {
    return mocks.shutdownController.signal;
  },
}));

import { getTimeOffStateOrNone } from '../services/trainingBreakService.js';
import {
  CHECKIN_GRACE_MINUTES,
  dueCheckinSlot,
  isFirstCheckinOfDay,
  personalRecordSinceDay,
  runCheckinNow,
  runCoachCheckins,
} from '../services/coachCheckinService.js';

// 2026-11-25 19:05 in Berlin (UTC+1) is 18:05 UTC.
const NOW = new Date('2026-11-25T18:05:00Z');
const choicesOn = { web: { aiCoaches: true } };

const candidate = (over: Record<string, unknown> = {}) => ({
  user_id: 'u1',
  checkin_times: ['08:00', '13:00', '19:00'],
  max_messages_per_day: 3,
  paused_until: null,
  last_checkin_at: null,
  feature_choices: choicesOn,
  ...over,
});

const recoveryRow = {
  id: 'coach-1',
  builtin_key: 'recovery',
  name: null,
  instructions: null,
  rules: { version: 1, rules: [] },
  enabled: true,
  sort_order: 10,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getTimeOffStateOrNone).mockResolvedValue({
    quiet: false,
    pauses: [],
  } as unknown as Awaited<ReturnType<typeof getTimeOffStateOrNone>>);
  mocks.getUserPreferences.mockResolvedValue({
    language: 'en',
    feature_choices: choicesOn,
  });
  mocks.loadUserTimezone.mockResolvedValue('Europe/Berlin');
  mocks.repo.listCheckinCandidates.mockResolvedValue([candidate()]);
  mocks.repo.claimCheckin.mockResolvedValue(true);
  mocks.repo.listCoaches.mockResolvedValue([recoveryRow]);
  mocks.repo.countNudgesForDay.mockResolvedValue(0);
  mocks.repo.getNudgeKeysForDay.mockResolvedValue(new Set());
  mocks.repo.getProfile.mockResolvedValue(null);
  mocks.repo.countWinsForDay.mockResolvedValue(0);
  mocks.repo.claimEventScan.mockResolvedValue(null);
  mocks.repo.unclaimEventScan.mockResolvedValue(true);
  mocks.repo.getLastDayWithSignal.mockResolvedValue(null);
  mocks.repo.listMentionedInsights.mockResolvedValue(new Set());
  mocks.getInsights.mockResolvedValue({
    through: '2026-11-24',
    tested: 0,
    findings: [],
    needed: [],
  });
  mocks.isShuttingDown.mockReturnValue(false);
  mocks.shutdownController = new AbortController();
  mocks.buildSuggestion.mockResolvedValue({ suggestion: null, facts: {} });
  mocks.judgeCustomCoach.mockResolvedValue(null);
  mocks.findCoachCompareLink.mockResolvedValue(null);
  mocks.getEntriesCreatedSince.mockResolvedValue([]);
  mocks.getPersonalRecordMatrix.mockResolvedValue({
    cardioPRs: [],
    strength1RMs: [],
  });
  mocks.repo.insertNudgeWithChatMessage.mockResolvedValue({
    chatMessageId: 'm1',
  });
  mocks.getCoachSignals.mockResolvedValue({
    hours_since_strength: 20,
    protein_pct_of_goal: 61,
  });
  mocks.composeCoachMessage.mockResolvedValue({
    text: 'You are 58 g short.',
    source: 'ai',
    templateKey: null,
    templateParams: null,
  });
});

describe('dueCheckinSlot', () => {
  it('finds the check-in that has just passed, in the person’s zone', () => {
    const due = dueCheckinSlot(['08:00', '19:00'], 'Europe/Berlin', NOW);
    expect(due?.time).toBe('19:00');
    expect(due?.day).toBe('2026-11-25');
    expect(due?.slot.toISOString()).toBe('2026-11-25T18:00:00.000Z');
  });

  it('ignores a check-in that has not come yet', () => {
    expect(dueCheckinSlot(['19:30'], 'Europe/Berlin', NOW)).toBeNull();
  });

  it('skips one older than the grace window', () => {
    const late = new Date(
      new Date('2026-11-25T18:00:00Z').getTime() +
        (CHECKIN_GRACE_MINUTES + 1) * 60_000
    );
    expect(dueCheckinSlot(['19:00'], 'Europe/Berlin', late)).toBeNull();
  });

  it('uses the local day, not the UTC day', () => {
    // 00:10 Tokyo on the 26th is still the 25th in UTC.
    const now = new Date('2026-11-25T15:10:00Z');
    const due = dueCheckinSlot(['00:00'], 'Asia/Tokyo', now);
    expect(due?.day).toBe('2026-11-26');
  });
});

describe('runCoachCheckins', () => {
  it('saves one message when a rule matches', async () => {
    await runCoachCheckins(NOW);
    expect(mocks.repo.claimCheckin).toHaveBeenCalledOnce();
    expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
    const [userId, nudge, chat] =
      mocks.repo.insertNudgeWithChatMessage.mock.calls[0];
    expect(userId).toBe('u1');
    expect(nudge).toMatchObject({
      coachId: 'coach-1',
      localDay: '2026-11-25',
      checkinSlot: '19:00',
      ruleKey: 'protein_after_strength',
      source: 'ai',
    });
    expect(chat.metadata).toMatchObject({
      coach_id: 'coach-1',
      custom: { coach: { coachId: 'coach-1', builtinKey: 'recovery' } },
    });
    expect(chat.metadata.account_user_id).toBeUndefined();
  });

  it('does not fire evening deficit rules during the 13:00 afternoon check-in', async () => {
    // 2026-11-25 13:05 in Berlin (UTC+1) is 12:05 UTC.
    const afternoonNow = new Date('2026-11-25T12:05:00Z');
    mocks.repo.listCoaches.mockResolvedValue([
      recoveryRow,
      {
        ...recoveryRow,
        id: 'coach-2',
        builtin_key: 'nutrition',
        sort_order: 30,
      },
    ]);
    mocks.getCoachSignals.mockResolvedValue({
      hours_since_strength: 28,
      protein_pct_of_goal: 19,
    });
    await runCoachCheckins(afternoonNow);
    expect(mocks.repo.claimCheckin).toHaveBeenCalledOnce();
    expect(mocks.composeCoachMessage).not.toHaveBeenCalled();
    expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
  });

  it('stays quiet when nothing matches, and makes no AI call', async () => {
    mocks.getCoachSignals.mockResolvedValue({ protein_pct_of_goal: 95 });
    await runCoachCheckins(NOW);
    expect(mocks.composeCoachMessage).not.toHaveBeenCalled();
    expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
  });

  it('does nothing when the feature is off for the person', async () => {
    mocks.repo.listCheckinCandidates.mockResolvedValue([
      candidate({ feature_choices: null }),
    ]);
    await runCoachCheckins(NOW);
    expect(mocks.repo.claimCheckin).not.toHaveBeenCalled();
  });

  it('does nothing while paused', async () => {
    mocks.repo.listCheckinCandidates.mockResolvedValue([
      candidate({ paused_until: '2026-11-26' }),
    ]);
    await runCoachCheckins(NOW);
    expect(mocks.repo.claimCheckin).not.toHaveBeenCalled();
    mocks.repo.listCheckinCandidates.mockResolvedValue([
      candidate({ paused_until: '2026-11-24' }),
    ]);
    await runCoachCheckins(NOW);
    expect(mocks.repo.claimCheckin).toHaveBeenCalledOnce();
  });

  it('skips a person whose check-in time is not due', async () => {
    mocks.repo.listCheckinCandidates.mockResolvedValue([
      candidate({ checkin_times: ['07:00'] }),
    ]);
    await runCoachCheckins(NOW);
    expect(mocks.repo.claimCheckin).not.toHaveBeenCalled();
  });

  it('does not run when another instance already claimed the slot', async () => {
    mocks.repo.claimCheckin.mockResolvedValue(false);
    await runCoachCheckins(NOW);
    expect(mocks.getCoachSignals).not.toHaveBeenCalled();
    expect(mocks.composeCoachMessage).not.toHaveBeenCalled();
  });

  it('respects the daily limit', async () => {
    mocks.repo.countNudgesForDay.mockResolvedValue(3);
    await runCoachCheckins(NOW);
    expect(mocks.composeCoachMessage).not.toHaveBeenCalled();
  });

  it('skips a rule that already spoke today, before any AI call', async () => {
    mocks.repo.getNudgeKeysForDay.mockResolvedValue(
      new Set(['coach-1:protein_after_strength'])
    );
    await runCoachCheckins(NOW);
    expect(mocks.composeCoachMessage).not.toHaveBeenCalled();
  });

  it('sends at most one message per coach per check-in', async () => {
    mocks.getCoachSignals.mockResolvedValue({
      hours_since_strength: 20,
      protein_pct_of_goal: 61,
      hours_since_hard_cardio: 5,
      carbs_pct_of_goal: 20,
    });
    await runCoachCheckins(NOW);
    expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
  });

  it('stops at the budget across coaches', async () => {
    mocks.repo.countNudgesForDay.mockResolvedValue(2);
    mocks.repo.listCoaches.mockResolvedValue([
      recoveryRow,
      {
        ...recoveryRow,
        id: 'coach-2',
        builtin_key: 'nutrition',
        sort_order: 30,
      },
    ]);
    mocks.getCoachSignals.mockResolvedValue({
      hours_since_strength: 20,
      protein_pct_of_goal: 40,
      fiber_pct_of_goal: 10,
    });
    await runCoachCheckins(NOW);
    expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
  });

  it('ignores a coach that is switched off', async () => {
    mocks.repo.listCoaches.mockResolvedValue([
      { ...recoveryRow, enabled: false },
      {
        ...recoveryRow,
        id: 'c3',
        builtin_key: null,
        name: 'Mine',
        enabled: false,
      },
    ]);
    await runCoachCheckins(NOW);
    expect(mocks.getCoachSignals).not.toHaveBeenCalled();
  });

  it('keeps going when one person fails', async () => {
    mocks.repo.listCheckinCandidates.mockResolvedValue([
      candidate({ user_id: 'bad' }),
      candidate({ user_id: 'good' }),
    ]);
    mocks.repo.listCoaches.mockImplementation(async (userId: string) => {
      if (userId === 'bad') throw new Error('db down');
      return [recoveryRow];
    });
    await runCoachCheckins(NOW);
    expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
    expect(mocks.repo.insertNudgeWithChatMessage.mock.calls[0][0]).toBe('good');
  });

  it('applies the person’s changed threshold', async () => {
    mocks.repo.listCoaches.mockResolvedValue([
      {
        ...recoveryRow,
        rules: {
          version: 1,
          rules: [
            {
              id: 'protein_after_strength',
              conditions: [
                { signal: 'hours_since_strength', op: 'lte', value: 48 },
                { signal: 'protein_pct_of_goal', op: 'lt', value: 50 },
              ],
            },
          ],
        },
      },
    ]);
    await runCoachCheckins(NOW);
    // 61% is above the person's own 50% threshold.
    expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
  });

  describe('kinds of message', () => {
    const coach = (key: string, id: string, extra: object = {}) => ({
      ...recoveryRow,
      id,
      builtin_key: key,
      sort_order: 10,
      settings: {},
      ...extra,
    });

    it('sends at most one win a day', async () => {
      mocks.repo.listCoaches.mockResolvedValue([
        coach('consistency', 'c-consistency'),
        coach('nutrition', 'c-nutrition'),
      ]);
      mocks.getCoachSignals.mockResolvedValue({
        logging_streak_days: 10,
        protein_goal_hit_streak_days: 6,
        calories_pct_of_goal: 90,
        days_since_last_log: 0,
      });
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
      expect(mocks.repo.insertNudgeWithChatMessage.mock.calls[0][1].kind).toBe(
        'win'
      );
    });

    it('sends no win when one already went today', async () => {
      mocks.repo.countWinsForDay.mockResolvedValue(1);
      mocks.repo.listCoaches.mockResolvedValue([
        coach('consistency', 'c-consistency'),
      ]);
      mocks.getCoachSignals.mockResolvedValue({
        logging_streak_days: 10,
        days_since_last_log: 0,
        calories_pct_of_goal: 90,
      });
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
    });

    it('puts a problem before a win when the budget is tight', async () => {
      mocks.repo.countNudgesForDay.mockResolvedValue(2);
      mocks.repo.listCoaches.mockResolvedValue([
        coach('consistency', 'c-consistency'),
        coach('recovery', 'c-recovery'),
      ]);
      mocks.getCoachSignals.mockResolvedValue({
        logging_streak_days: 10,
        days_since_last_log: 0,
        calories_pct_of_goal: 90,
        hours_since_strength: 10,
        protein_pct_of_goal: 40,
      });
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
      expect(
        mocks.repo.insertNudgeWithChatMessage.mock.calls[0][1].ruleKey
      ).toBe('protein_after_strength');
    });

    it('gives the morning outlook first, with a verdict worked out in code', async () => {
      const morning = new Date('2026-11-25T07:05:00Z'); // 08:05 in Berlin
      mocks.repo.listCoaches.mockResolvedValue([
        coach('daily_outlook', 'c-outlook', { sort_order: 5 }),
      ]);
      mocks.getCoachSignals.mockResolvedValue({
        sleep_minutes_vs_avg: -120,
        training_load_ratio: 1.0,
      });
      await runCoachCheckins(morning);
      const [, nudge] = mocks.repo.insertNudgeWithChatMessage.mock.calls[0];
      expect(nudge.kind).toBe('outlook');
      const input = mocks.composeCoachMessage.mock.calls[0][0];
      expect(input.extraFacts).toEqual({ verdict: 'easy' });
      expect(input.templateSubkey).toBe('easy');
    });

    it('stays quiet in the evening and without sleep or load data', async () => {
      mocks.repo.listCoaches.mockResolvedValue([
        coach('daily_outlook', 'c-outlook'),
      ]);
      mocks.getCoachSignals.mockResolvedValue({});
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
    });

    it('asks a quick question with a fixed text and no AI', async () => {
      mocks.repo.listCoaches.mockResolvedValue([
        coach('habits', 'c-habits', {
          settings: { focus_habit_id: 'habit-1' },
        }),
      ]);
      mocks.getCoachSignals.mockResolvedValue({ focus_habit_done_today: 0 });
      await runCoachCheckins(NOW);
      expect(mocks.composeCoachMessage).not.toHaveBeenCalled();
      const [, nudge] = mocks.repo.insertNudgeWithChatMessage.mock.calls[0];
      expect(nudge).toMatchObject({
        question: 'habit_done',
        questionRef: 'habit-1',
        source: 'template',
      });
    });

    it('attaches a suggestion to the message it belongs to', async () => {
      mocks.buildSuggestion.mockResolvedValue({
        suggestion: {
          kind: 'goal_day_protein',
          day: '2026-11-25',
          from: 150,
          to: 165,
        },
        facts: { protein_goal_from: 150, protein_goal_to: 165 },
      });
      await runCoachCheckins(NOW);
      const [, nudge] = mocks.repo.insertNudgeWithChatMessage.mock.calls[0];
      expect(nudge.suggestion).toMatchObject({ to: 165 });
      expect(mocks.composeCoachMessage.mock.calls[0][0].proposes).toContain(
        '165'
      );
    });

    it('sends nothing for a training note with no plan changes to offer', async () => {
      mocks.repo.listCoaches.mockResolvedValue([
        coach('training', 'c-training'),
      ]);
      mocks.getCoachSignals.mockResolvedValue({ stalled_lifts: 2 });
      const morning = new Date('2026-11-25T07:05:00Z');
      await runCoachCheckins(morning);
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
    });

    it('rests the training coach, and only it, during time off', async () => {
      mocks.repo.listCoaches.mockResolvedValue([
        coach('training', 'c-training'),
        recoveryRow,
      ]);
      mocks.getCoachSignals.mockResolvedValue({
        stalled_lifts: 2,
        hours_since_strength: 20,
        protein_pct_of_goal: 61,
      });
      mocks.buildSuggestion.mockResolvedValue({
        suggestion: { kind: 'plan', changes: [] },
        facts: {},
      });
      const morning = new Date('2026-11-25T07:05:00Z');
      const coachesHeard = () =>
        mocks.repo.insertNudgeWithChatMessage.mock.calls.map(
          ([, nudge]) => nudge.coachId
        );
      await runCoachCheckins(morning);
      expect(coachesHeard()).toContain('c-training');

      mocks.repo.insertNudgeWithChatMessage.mockClear();
      vi.mocked(getTimeOffStateOrNone).mockResolvedValue({
        quiet: true,
        pauses: [],
      } as unknown as Awaited<ReturnType<typeof getTimeOffStateOrNone>>);
      await runCoachCheckins(morning);
      expect(coachesHeard()).toEqual([]);
      await runCoachCheckins(NOW);
      expect(coachesHeard()).toEqual(['coach-1']);
    });

    it('runs the weekly review only at the first check-in of its weekday', async () => {
      const morning = new Date('2026-11-25T07:05:00Z'); // a Wednesday
      mocks.repo.listCoaches.mockResolvedValue([
        coach('weekly_review', 'c-weekly', { settings: { weekday: 1 } }),
      ]);
      mocks.buildSuggestion.mockResolvedValue({
        suggestion: null,
        facts: { days_logged: 6 },
      });
      await runCoachCheckins(morning);
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();

      mocks.repo.listCoaches.mockResolvedValue([
        coach('weekly_review', 'c-weekly', { settings: { weekday: 3 } }),
      ]);
      await runCoachCheckins(morning);
      expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
      // Not at the later check-ins of the same day.
      mocks.repo.insertNudgeWithChatMessage.mockClear();
      mocks.repo.listCheckinCandidates.mockResolvedValue([
        candidate({ last_checkin_at: new Date('2026-11-25T07:00:00Z') }),
      ]);
      await runCoachCheckins(new Date('2026-11-25T12:05:00Z'));
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
    });

    it('runs the weekly review at the next check-in when the first was missed', async () => {
      // 13:05 Berlin; the 08:00 check-in never ran (the last was yesterday).
      mocks.repo.listCheckinCandidates.mockResolvedValue([
        candidate({ last_checkin_at: new Date('2026-11-24T18:00:00Z') }),
      ]);
      mocks.repo.listCoaches.mockResolvedValue([
        coach('weekly_review', 'c-weekly', { settings: { weekday: 3 } }),
      ]);
      mocks.buildSuggestion.mockResolvedValue({
        suggestion: null,
        facts: { days_logged: 6 },
      });
      await runCoachCheckins(new Date('2026-11-25T12:05:00Z'));
      expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
    });

    describe('the new pattern in the weekly review', () => {
      const finding = (id: string, name: string) => ({
        thing: { kind: 'routine', id, name },
        outcome: 'mood',
        timing: 0,
        split: 'yesNo',
        with: { count: 12, mean: 80 },
        without: { count: 14, mean: 70 },
        difference: 10,
      });
      const run = async (
        source: 'ai' | 'template',
        text = 'Your week. Walk goes with a better mood.',
        mentionedPattern?: boolean
      ) => {
        mocks.repo.listCoaches.mockResolvedValue([
          coach('weekly_review', 'c-weekly', { settings: { weekday: 3 } }),
        ]);
        mocks.buildSuggestion.mockResolvedValue({
          suggestion: null,
          facts: { days_logged: 6 },
        });
        mocks.composeCoachMessage.mockResolvedValue({
          text,
          source,
          templateKey: null,
          templateParams: null,
          ...(mentionedPattern === undefined ? {} : { mentionedPattern }),
        });
        await runCoachCheckins(new Date('2026-11-25T07:05:00Z'));
        return {
          asked: mocks.composeCoachMessage.mock.calls[0]?.[0],
          saved: mocks.repo.insertNudgeWithChatMessage.mock.calls[0]?.[1],
        };
      };

      beforeEach(() => {
        mocks.getInsights.mockResolvedValue({
          through: '2026-11-24',
          tested: 4,
          findings: [finding('r1', 'Stretch'), finding('r2', 'Walk')],
          needed: [],
        });
      });

      it('offers the first one not mentioned before and remembers it', async () => {
        mocks.repo.listMentionedInsights.mockResolvedValue(
          new Set(['r1:mood'])
        );

        const { asked, saved } = await run('ai', undefined, true);

        expect(asked.pattern).toContain('On days with Walk');
        expect(saved.templateParams).toEqual({ insight: 'r2:mood' });
      });

      it('remembers a metric finding in a non-English message', async () => {
        mocks.getInsights.mockResolvedValue({
          through: '2026-11-24',
          tested: 4,
          findings: [
            {
              ...finding('', ''),
              thing: { kind: 'metric', key: 'caffeine' },
            },
          ],
          needed: [],
        });

        const { saved } = await run(
          'ai',
          'An Tagen mit mehr Koffein schläfst du später ein.',
          true
        );

        expect(saved.templateParams).toEqual({ insight: 'caffeine:mood' });
      });

      it('keeps a finding eligible when the composer says it was left out, even if its name appears', async () => {
        const { saved } = await run('ai', 'Your week. Walk is great.', false);

        expect(saved.templateParams).toBeNull();
      });

      it('keeps a finding eligible when the saved text leaves it out', async () => {
        const { saved } = await run('ai', 'Your week.');

        expect(saved.templateParams).toBeNull();
      });

      it('does not use a finding up on a fixed text', async () => {
        const { saved } = await run('template', undefined, true);

        expect(saved.templateParams).toBeNull();
      });

      it('still sends the review when the patterns cannot be read', async () => {
        mocks.getInsights.mockRejectedValue(new Error('boom'));

        const { asked, saved } = await run('ai');

        expect(asked.pattern).toBeUndefined();
        expect(saved).toBeDefined();
      });
    });

    describe('patterns', () => {
      const morning = new Date('2026-11-25T07:05:00Z'); // a Wednesday
      const patterns = (extra: object = {}) =>
        coach('patterns', 'c-patterns', {
          settings: { weekday: 3 },
          ...extra,
        });
      const link = {
        questionId: 'steps_sleep',
        sign: 'positive',
        days: 62,
        p: 0.001,
      };

      it('tells one link and keeps its direction, whoever worded it', async () => {
        mocks.repo.listCoaches.mockResolvedValue([patterns()]);
        mocks.findCoachCompareLink.mockResolvedValue(link);
        await runCoachCheckins(morning);
        expect(mocks.composeCoachMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            coachKey: 'patterns',
            ruleId: 'steps_sleep',
            templateSubkey: 'positive',
            extraFacts: { finding: 'Steps and sleep', days_compared: 62 },
          })
        );
        expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
        const [, nudge, chat] =
          mocks.repo.insertNudgeWithChatMessage.mock.calls[0];
        expect(nudge).toMatchObject({
          ruleKey: 'steps_sleep',
          because: [],
          templateKey: null,
          templateParams: { sign: 'positive' },
        });
        expect(chat.metadata.custom.coach.templateKey).toBeUndefined();
      });

      it('stays quiet, with no AI call, when Compare has no clear answer', async () => {
        mocks.repo.listCoaches.mockResolvedValue([patterns()]);
        await runCoachCheckins(morning);
        expect(mocks.findCoachCompareLink).toHaveBeenCalledOnce();
        expect(mocks.composeCoachMessage).not.toHaveBeenCalled();
        expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
      });

      it('asks Compare only on its weekday, and only what is switched on', async () => {
        mocks.repo.listCoaches.mockResolvedValue([
          patterns({ settings: { weekday: 1 } }),
        ]);
        await runCoachCheckins(morning);
        expect(mocks.findCoachCompareLink).not.toHaveBeenCalled();

        mocks.repo.listCoaches.mockResolvedValue([
          patterns({
            rules: {
              version: 1,
              rules: [{ id: 'steps_sleep', enabled: false }],
            },
          }),
        ]);
        await runCoachCheckins(morning);
        const ruleIds = mocks.findCoachCompareLink.mock.calls[0][2];
        expect(ruleIds).toHaveLength(6);
        expect(ruleIds).not.toContain('steps_sleep');
      });

      it('respects features switched off, on a check-in asked for too', async () => {
        const off = { aiCoaches: true, mindfulness: false };
        mocks.getUserPreferences.mockResolvedValue({
          language: 'en',
          feature_choices: { web: off, mobile: off },
        });
        mocks.repo.listCoaches.mockResolvedValue([patterns()]);
        await runCheckinNow('u1', morning);
        const isShown = mocks.findCoachCompareLink.mock.calls[0][4];
        expect(isShown('mindfulness')).toBe(false);
      });
    });

    it('works out goal streaks for a custom rule that reads them', async () => {
      mocks.repo.listCoaches.mockResolvedValue([
        {
          ...recoveryRow,
          id: 'mine',
          builtin_key: null,
          name: 'Streaks',
          mode: 'rules',
          ai_rule: null,
          settings: {},
          rules: {
            version: 1,
            rules: [
              {
                id: 'cal',
                enabled: true,
                when: 'any',
                conditions: [
                  {
                    signal: 'calorie_goal_hit_streak_days',
                    op: 'gte',
                    value: 3,
                  },
                ],
              },
            ],
          },
        },
      ]);
      await runCoachCheckins(NOW);
      expect(mocks.getCoachSignals.mock.calls[0][3]).toMatchObject({
        includeGoalStreaks: true,
      });
    });

    it('counts records from the day of the previous check-in', async () => {
      mocks.repo.listCheckinCandidates.mockResolvedValue([
        candidate({ last_checkin_at: new Date('2026-11-24T18:00:00Z') }),
      ]);
      await runCoachCheckins(new Date('2026-11-25T07:05:00Z'));
      expect(mocks.getCoachSignals.mock.calls[0][3]).toMatchObject({
        prSinceDay: '2026-11-24',
      });
    });
  });

  describe('custom coaches', () => {
    const custom = (over: object) => ({
      ...recoveryRow,
      id: 'mine',
      builtin_key: null,
      name: 'Race prep',
      mode: 'rules',
      ai_rule: null,
      settings: {},
      rules: {
        version: 1,
        rules: [
          {
            id: 'water',
            enabled: true,
            when: 'evening',
            conditions: [{ signal: 'water_pct_of_goal', op: 'lt', value: 60 }],
          },
        ],
      },
      ...over,
    });

    it('speaks from its own rules', async () => {
      mocks.repo.listCoaches.mockResolvedValue([custom({})]);
      mocks.getCoachSignals.mockResolvedValue({ water_pct_of_goal: 20 });
      await runCoachCheckins(NOW);
      const [, nudge, chat] =
        mocks.repo.insertNudgeWithChatMessage.mock.calls[0];
      expect(nudge.ruleKey).toBe('water');
      expect(chat.metadata.custom.coach.name).toBe('Race prep');
    });

    it('requests goal streak signals for custom rules that reference them', async () => {
      mocks.repo.listCoaches.mockResolvedValue([
        custom({
          rules: {
            version: 1,
            rules: [
              {
                id: 'protein_run',
                enabled: true,
                when: 'any',
                conditions: [
                  {
                    signal: 'protein_goal_hit_streak_days',
                    op: 'gte',
                    value: 10,
                  },
                ],
              },
            ],
          },
        }),
      ]);
      mocks.getCoachSignals.mockResolvedValue({
        protein_goal_hit_streak_days: 15,
      });
      await runCoachCheckins(NOW);
      expect(mocks.getCoachSignals).toHaveBeenCalledWith(
        'u1',
        'Europe/Berlin',
        NOW,
        expect.objectContaining({ includeGoalStreaks: true })
      );
      expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
    });

    it.each([
      ['steps_pct_of_goal', 'includeSteps'],
      ['mood_pct_of_avg', 'includeMoodTrend'],
      ['symptom_days_last_7', 'includeSymptoms'],
    ] as const)(
      'works out %s only for a rule that is on',
      async (signal, option) => {
        const includes = async (enabled: boolean) => {
          mocks.getCoachSignals.mockClear();
          mocks.repo.listCoaches.mockResolvedValue([
            custom({
              rules: {
                version: 1,
                rules: [
                  {
                    id: 'watch',
                    enabled,
                    when: 'any',
                    conditions: [{ signal, op: 'gte', value: 3 }],
                  },
                ],
              },
            }),
          ]);
          await runCoachCheckins(NOW);
          const { includeSteps, includeMoodTrend, includeSymptoms } =
            mocks.getCoachSignals.mock.calls[0][3];
          return { includeSteps, includeMoodTrend, includeSymptoms };
        };
        const none = {
          includeSteps: false,
          includeMoodTrend: false,
          includeSymptoms: false,
        };
        expect(await includes(true)).toEqual({ ...none, [option]: true });
        expect(await includes(false)).toEqual(none);
      }
    );

    it('lets the AI decide, once a day, and stays quiet when it says no', async () => {
      mocks.repo.listCoaches.mockResolvedValue([
        custom({ mode: 'ai_judge', ai_rule: 'tell me if off track' }),
      ]);
      await runCoachCheckins(NOW);
      expect(mocks.judgeCustomCoach).toHaveBeenCalledOnce();
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();

      mocks.judgeCustomCoach.mockResolvedValue('Eat a little more carbs.');
      await runCoachCheckins(NOW);
      const [, nudge] = mocks.repo.insertNudgeWithChatMessage.mock.calls[0];
      expect(nudge).toMatchObject({ ruleKey: 'ai_judge', source: 'ai' });
    });

    it('does not ask the AI again when it already spoke today', async () => {
      mocks.repo.getNudgeKeysForDay.mockResolvedValue(
        new Set(['mine:ai_judge'])
      );
      mocks.repo.listCoaches.mockResolvedValue([
        custom({ mode: 'ai_judge', ai_rule: 'tell me if off track' }),
      ]);
      await runCoachCheckins(NOW);
      expect(mocks.judgeCustomCoach).not.toHaveBeenCalled();
    });
  });

  describe('after a workout', () => {
    const entry = (over: object = {}) => ({
      id: 'e1',
      exercise_name: 'Squats',
      entry_date: '2026-11-25',
      duration_minutes: 45,
      exercise_preset_entry_id: 'session-1',
      ...over,
    });
    const workout = (over: object = {}) => ({
      sport: 'strength',
      isStrength: true,
      hard: true,
      start: new Date('2026-11-25T17:40:00Z'),
      ...over,
    });

    beforeEach(() => {
      mocks.repo.claimCheckin.mockResolvedValue(false);
      mocks.repo.claimEventScan.mockResolvedValue({
        since: new Date('2026-11-25T17:00:00Z'),
      });
      mocks.repo.listCoaches.mockResolvedValue([recoveryRow]);
      mocks.repo.findNudgedExerciseEntryIds.mockResolvedValue(new Set());
      mocks.getEntriesCreatedSince.mockResolvedValue([entry()]);
      mocks.describeWorkout.mockReturnValue(workout());
    });

    it('sends one short message for a new hard strength session', async () => {
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
      const [, nudge] = mocks.repo.insertNudgeWithChatMessage.mock.calls[0];
      expect(nudge).toMatchObject({
        ruleKey: 'after_strength_session',
        exerciseEntryId: 'session-1',
      });
    });

    it('groups the entries of one session into one message', async () => {
      mocks.getEntriesCreatedSince.mockResolvedValue([
        entry(),
        entry({ id: 'e2', exercise_name: 'Lunges' }),
      ]);
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
    });

    it.each([
      ['Upper Body A', 'Upper Body A'],
      [null, 'Squats'],
    ])(
      'names the workout after its session (%s), else the exercise',
      async (sessionName, expected) => {
        mocks.getEntriesCreatedSince.mockResolvedValue([
          entry({ exercise_preset_entry_name: sessionName }),
        ]);
        await runCoachCheckins(NOW);
        const input = mocks.composeCoachMessage.mock.calls[0][0];
        expect(input.extraFacts).toMatchObject({ workout: expected });
      }
    );

    it('stays quiet about a synced workout from days ago', async () => {
      mocks.describeWorkout.mockReturnValue(
        workout({ start: new Date('2026-11-21T10:00:00Z') })
      );
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
    });

    it('ignores passive device rows', async () => {
      mocks.getEntriesCreatedSince.mockResolvedValue([
        entry({ exercise_name: 'Active Calories' }),
      ]);
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
    });

    it('does nothing when another instance took this scan', async () => {
      mocks.repo.claimEventScan.mockResolvedValue(null);
      await runCoachCheckins(NOW);
      expect(mocks.getEntriesCreatedSince).not.toHaveBeenCalled();
    });

    it('respects the daily limit', async () => {
      mocks.repo.countNudgesForDay.mockResolvedValue(3);
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
    });

    it('skips sessions that already have a stored nudge before composing an AI message', async () => {
      mocks.repo.findNudgedExerciseEntryIds.mockResolvedValue(
        new Set(['session-1'])
      );
      await runCoachCheckins(NOW);
      expect(mocks.composeCoachMessage).not.toHaveBeenCalled();
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
    });

    it('restores the scan cursor when shutdown interrupts remaining workouts in the claimed window', async () => {
      const previousSince = new Date('2026-11-25T17:00:00Z');
      mocks.repo.claimEventScan.mockResolvedValue({ since: previousSince });
      mocks.getEntriesCreatedSince.mockResolvedValue([
        entry({ id: 'e1', exercise_preset_entry_id: 'session-1' }),
        entry({ id: 'e2', exercise_preset_entry_id: 'session-2' }),
      ]);
      mocks.composeCoachMessage.mockImplementationOnce(async () => {
        mocks.isShuttingDown.mockReturnValue(true);
        mocks.shutdownController.abort();
        return {
          text: 'Coach note (recovery).',
          source: 'template_fallback',
          templateKey: 'coaches.templates.recovery.after_strength_session',
          templateParams: { workout_minutes: 45 },
        };
      });

      await runCoachCheckins(NOW);

      expect(mocks.composeCoachMessage).toHaveBeenCalledTimes(1);
      expect(mocks.composeCoachMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          deadlineMs: expect.any(Number),
          signal: mocks.shutdownController.signal,
        })
      );
      expect(mocks.repo.unclaimEventScan).toHaveBeenCalledWith(
        'u1',
        previousSince
      );
    });

    it('restores the effective first-scan lookback lower bound when claimed.since is null', async () => {
      mocks.repo.claimEventScan.mockResolvedValue({ since: null });
      mocks.getEntriesCreatedSince.mockImplementationOnce(async () => {
        mocks.isShuttingDown.mockReturnValue(true);
        return [entry({ id: 'e1', exercise_preset_entry_id: 'session-1' })];
      });

      await runCoachCheckins(NOW);

      expect(mocks.repo.unclaimEventScan).toHaveBeenCalledWith(
        'u1',
        new Date(NOW.getTime() - 30 * 60_000)
      );
    });

    it('keeps the scan cursor advanced when all matching workouts finish', async () => {
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
      expect(mocks.repo.unclaimEventScan).not.toHaveBeenCalled();
    });

    it('continues to later workouts when only one workout allowance expires and still restores the cursor', async () => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(NOW);
        const previousSince = new Date('2026-11-25T17:00:00Z');
        mocks.repo.claimEventScan.mockResolvedValue({ since: previousSince });
        mocks.repo.countNudgesForDay.mockResolvedValue(2); // 1 daily slot remaining
        mocks.repo.listCoaches.mockResolvedValue([
          {
            ...recoveryRow,
            id: 'c-slow-suggest',
            builtin_key: null,
            name: 'Plan watcher',
            mode: 'rules',
            ai_rule: null,
            settings: {},
            rules: {
              version: 1,
              rules: [
                {
                  id: 'slow_suggest_rule',
                  when: 'after_workout',
                  enabled: true,
                  suggest: 'plan_changes',
                  conditions: [
                    { signal: 'workout_is_strength', op: 'eq', value: 1 },
                  ],
                },
              ],
            },
          },
          recoveryRow,
        ]);
        mocks.getEntriesCreatedSince.mockResolvedValue([
          entry({ id: 'e1', exercise_preset_entry_id: 'session-1' }),
          entry({ id: 'e2', exercise_preset_entry_id: 'session-2' }),
        ]);
        // Workout 1 gets 60s of the 120s scan budget; its first coach spends 61s
        // in buildSuggestion and returns no suggestion, expiring only workout 1's share.
        mocks.buildSuggestion
          .mockImplementationOnce(async () => {
            vi.advanceTimersByTime(61_000);
            return { suggestion: null, facts: {} };
          })
          .mockResolvedValue({ suggestion: null, facts: {} });

        await runCoachCheckins(NOW);

        // Workout 2 must still run and deliver with the remaining ~59s and 1 daily slot.
        expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
        const [, nudge] = mocks.repo.insertNudgeWithChatMessage.mock.calls[0];
        expect(nudge).toMatchObject({ exerciseEntryId: 'session-2' });
        // Workout 1 had an unattempted second coach, so the scan cursor is restored.
        expect(mocks.repo.unclaimEventScan).toHaveBeenCalledWith(
          'u1',
          previousSince
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('restores the scan cursor and propagates the error when workout delivery throws', async () => {
      const previousSince = new Date('2026-11-25T17:00:00Z');
      mocks.repo.claimEventScan.mockResolvedValue({ since: previousSince });
      mocks.repo.getProfile.mockResolvedValue({
        max_messages_per_day: 3,
        paused_until: null,
        last_checkin_at: NOW,
      });
      mocks.getCoachSignals.mockResolvedValue({});
      mocks.composeCoachMessage.mockRejectedValueOnce(
        new Error('delivery boom')
      );

      await expect(runCheckinNow('u1', NOW)).rejects.toThrow('delivery boom');

      expect(mocks.repo.unclaimEventScan).toHaveBeenCalledWith(
        'u1',
        previousSince
      );
    });

    it('evaluates standalone planned rows once edited or started, while skipping untouched ones', async () => {
      mocks.getEntriesCreatedSince.mockResolvedValue([
        entry({
          id: 'plan-untouched',
          exercise_preset_entry_id: null,
          source: 'Workout Plan',
          edited: false,
          sets: [],
          session: null,
        }),
        entry({
          id: 'plan-logged',
          exercise_preset_entry_id: null,
          source: 'Workout Plan',
          edited: true,
          sets: [{ started_at: '2026-11-25T17:40:00Z', completed_at: null }],
          session: null,
        }),
      ]);
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
      const [, nudge] = mocks.repo.insertNudgeWithChatMessage.mock.calls[0];
      expect(nudge).toMatchObject({ exerciseEntryId: 'plan-logged' });
    });

    it('skips in-progress, edited-planned, and resumed preset sessions until finished', async () => {
      mocks.getEntriesCreatedSince.mockResolvedValue([
        entry({
          id: 'e-plan-edited',
          exercise_preset_entry_id: 'session-plan-edited',
          source: 'Workout Plan',
          edited: true,
          session: {
            source: 'Workout Plan',
            finished_at: null,
            edited: true,
            has_plan_assignment: true,
            sets: [],
          },
        }),
        entry({
          id: 'e-live-in-progress',
          exercise_preset_entry_id: 'session-live',
          source: 'sparky',
          edited: true,
          session: {
            source: 'sparky',
            finished_at: null,
            edited: true,
            has_plan_assignment: false,
            sets: [{ started_at: '1', completed_at: '1' }],
          },
        }),
        entry({
          id: 'e-resumed',
          exercise_preset_entry_id: 'session-resumed',
          source: 'Manual',
          edited: true,
          session: {
            source: 'Manual',
            finished_at: null,
            edited: true,
            has_plan_assignment: false,
            sets: [{ started_at: '1', completed_at: null }],
          },
        }),
      ]);
      await runCoachCheckins(NOW);
      expect(mocks.composeCoachMessage).not.toHaveBeenCalled();
      expect(mocks.repo.insertNudgeWithChatMessage).not.toHaveBeenCalled();
    });

    it('evaluates finished preset sessions and completed non-live preset sessions', async () => {
      mocks.getEntriesCreatedSince.mockResolvedValue([
        entry({
          id: 'e-finished',
          exercise_preset_entry_id: 'session-finished',
          source: 'Workout Plan',
          edited: true,
          session: {
            source: 'Workout Plan',
            finished_at: '2026-11-25T17:55:00Z',
            edited: true,
            has_plan_assignment: true,
            sets: [{ started_at: '1', completed_at: '1' }],
          },
        }),
        entry({
          id: 'e-manual-preset',
          exercise_preset_entry_id: 'session-manual-preset',
          source: 'Workout Preset',
          edited: false,
          session: {
            source: 'Workout Preset',
            finished_at: null,
            edited: false,
            has_plan_assignment: false,
            sets: [],
          },
        }),
      ]);
      await runCoachCheckins(NOW);
      expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledTimes(2);
      expect(
        mocks.repo.insertNudgeWithChatMessage.mock.calls.map(
          ([, nudge]) => nudge.exerciseEntryId
        )
      ).toEqual(['session-finished', 'session-manual-preset']);
    });
  });
});

describe('isFirstCheckinOfDay', () => {
  it('is the first when nothing ran yet, or the last one was another day', () => {
    expect(isFirstCheckinOfDay(null, 'Europe/Berlin', '2026-11-25')).toBe(true);
    // 23:30 Berlin on the 24th.
    expect(
      isFirstCheckinOfDay(
        new Date('2026-11-24T22:30:00Z'),
        'Europe/Berlin',
        '2026-11-25'
      )
    ).toBe(true);
    // 00:30 Berlin on the 25th.
    expect(
      isFirstCheckinOfDay(
        new Date('2026-11-24T23:30:00Z'),
        'Europe/Berlin',
        '2026-11-25'
      )
    ).toBe(false);
  });
});

describe('personalRecordSinceDay', () => {
  const tz = 'Europe/Berlin';
  const yesterdayEvening = new Date('2026-11-24T18:00:00Z');
  it('starts at the previous check-in’s day', () => {
    expect(
      personalRecordSinceDay(yesterdayEvening, tz, '2026-11-25', null)
    ).toBe('2026-11-24');
    expect(personalRecordSinceDay(null, tz, '2026-11-25', null)).toBe(
      '2026-11-25'
    );
  });
  it('skips a day whose record was already celebrated', () => {
    expect(
      personalRecordSinceDay(yesterdayEvening, tz, '2026-11-25', '2026-11-24')
    ).toBe('2026-11-25');
    expect(
      personalRecordSinceDay(yesterdayEvening, tz, '2026-11-25', '2026-11-20')
    ).toBe('2026-11-24');
  });
});

describe('runCheckinNow', () => {
  const profile = (over: object = {}) => ({
    user_id: 'u1',
    checkin_times: ['08:00', '19:00'],
    max_messages_per_day: 3,
    paused_until: null,
    ...over,
  });
  beforeEach(() => {
    mocks.repo.getProfile.mockResolvedValue(profile());
  });

  it('runs without waiting for a check-in time, and counts what was sent', async () => {
    mocks.repo.countNudgesForDay.mockResolvedValueOnce(0).mockResolvedValue(1);
    const result = await runCheckinNow('u1', NOW);
    expect(result).toEqual({ sent: 1, reason: null });
    // It records itself as the last check-in.
    expect(mocks.repo.claimCheckin).toHaveBeenCalledWith('u1', NOW);
    expect(mocks.repo.insertNudgeWithChatMessage).toHaveBeenCalledOnce();
  });

  it('says why nothing was sent', async () => {
    mocks.getCoachSignals.mockResolvedValue({ protein_pct_of_goal: 95 });
    expect(await runCheckinNow('u1', NOW)).toEqual({
      sent: 0,
      reason: 'nothing_to_say',
    });
    mocks.repo.getProfile.mockResolvedValue(
      profile({ paused_until: '2026-11-30' })
    );
    expect((await runCheckinNow('u1', NOW)).reason).toBe('paused');
    mocks.repo.getProfile.mockResolvedValue(profile());
    mocks.repo.listCoaches.mockResolvedValue([
      { ...recoveryRow, enabled: false },
    ]);
    expect((await runCheckinNow('u1', NOW)).reason).toBe('no_coaches');
    mocks.repo.listCoaches.mockResolvedValue([recoveryRow]);
    mocks.repo.countNudgesForDay.mockResolvedValue(3);
    expect((await runCheckinNow('u1', NOW)).reason).toBe('limit_reached');
    mocks.getUserPreferences.mockResolvedValueOnce({
      language: 'en',
      feature_choices: {
        web: { aiCoaches: false },
        mobile: { aiCoaches: false },
      },
    });
    expect((await runCheckinNow('u1', NOW)).reason).toBe('no_coaches');
  });

  it('runs the first-check-in rules while nothing was said today', async () => {
    // 09:05 Berlin on a Wednesday; the 08:00 check-in ran and said nothing.
    const morning = new Date('2026-11-25T08:05:00Z');
    mocks.repo.getProfile.mockResolvedValue(
      profile({ last_checkin_at: new Date('2026-11-25T07:00:00Z') })
    );
    mocks.repo.listCoaches.mockResolvedValue([
      {
        ...recoveryRow,
        id: 'c-weekly',
        builtin_key: 'weekly_review',
        settings: { weekday: 3 },
        rules: { version: 1, rules: [] },
      },
    ]);
    mocks.buildSuggestion.mockResolvedValue({
      suggestion: null,
      facts: { days_logged: 6 },
    });
    mocks.repo.countNudgesForDay.mockResolvedValueOnce(0).mockResolvedValue(1);
    expect((await runCheckinNow('u1', morning)).sent).toBe(1);
    // Records still count from the previous check-in's day.
    expect(mocks.getCoachSignals.mock.calls[0][3]).toMatchObject({
      prSinceDay: '2026-11-25',
    });
  });

  it('still never repeats what was already said today', async () => {
    mocks.repo.getNudgeKeysForDay.mockResolvedValue(
      new Set(['coach-1:protein_after_strength'])
    );
    expect((await runCheckinNow('u1', NOW)).sent).toBe(0);
    expect(mocks.composeCoachMessage).not.toHaveBeenCalled();
  });

  it('splits the check-in AI budget across planned coaches and passes shutdownSignal', async () => {
    mocks.repo.listCoaches.mockResolvedValue([
      recoveryRow,
      {
        ...recoveryRow,
        id: 'coach-2',
        builtin_key: 'nutrition',
        sort_order: 2,
        rules: { version: 1, rules: [] },
      },
    ]);
    mocks.getCoachSignals.mockResolvedValue({
      hours_since_strength: 20,
      protein_pct_of_goal: 40,
      fiber_pct_of_goal: 30,
    });

    const startedAt = Date.now();
    await runCoachCheckins(NOW);

    expect(mocks.composeCoachMessage).toHaveBeenCalledTimes(2);
    const firstCall = mocks.composeCoachMessage.mock.calls[0]?.[0] as {
      deadlineMs?: number;
      signal?: AbortSignal;
    };
    const secondCall = mocks.composeCoachMessage.mock.calls[1]?.[0] as {
      deadlineMs?: number;
      signal?: AbortSignal;
    };
    expect((firstCall.deadlineMs ?? 0) - startedAt).toBeGreaterThan(0);
    expect((firstCall.deadlineMs ?? 0) - startedAt).toBeLessThanOrEqual(61_000);
    expect(firstCall.signal).toBe(mocks.shutdownController.signal);
    expect((secondCall.deadlineMs ?? 0) - startedAt).toBeGreaterThan(0);
    expect((secondCall.deadlineMs ?? 0) - startedAt).toBeLessThanOrEqual(
      121_000
    );
    expect(secondCall.signal).toBe(mocks.shutdownController.signal);
  });

  it('divides the check-in budget across all eligible coaches even when only 1 message slot remains', async () => {
    mocks.repo.countNudgesForDay.mockResolvedValue(2); // max_messages_per_day = 3 -> budget = 1
    mocks.repo.listCoaches.mockResolvedValue([
      {
        ...recoveryRow,
        id: 'coach-judge',
        builtin_key: null,
        name: 'Custom judge',
        mode: 'ai_judge',
        ai_rule: 'Warn if recovery is low',
        sort_order: 1,
      },
      {
        ...recoveryRow,
        id: 'coach-2',
        builtin_key: 'nutrition',
        sort_order: 2,
        rules: { version: 1, rules: [] },
      },
    ]);
    mocks.getCoachSignals.mockResolvedValue({
      protein_pct_of_goal: 40,
      fiber_pct_of_goal: 30,
    });
    // First coach (judged) returns null without spending the remaining slot.
    mocks.judgeCustomCoach.mockResolvedValueOnce(null);

    const startedAt = Date.now();
    await runCoachCheckins(NOW);

    expect(mocks.judgeCustomCoach).toHaveBeenCalledTimes(1);
    const judgeCall = mocks.judgeCustomCoach.mock.calls[0]?.[0] as {
      deadlineMs?: number;
    };
    expect((judgeCall.deadlineMs ?? 0) - startedAt).toBeGreaterThan(0);
    expect((judgeCall.deadlineMs ?? 0) - startedAt).toBeLessThanOrEqual(61_000);
    expect(mocks.composeCoachMessage).toHaveBeenCalledTimes(1);
  });
});
