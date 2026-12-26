import { readFileSync } from 'node:fs';
import {
  coachTemplateKey,
  coachTemplateParams,
  coachTemplateText,
  COACH_COMPARE_QUESTION_IDS,
  COACH_COMPARE_QUESTIONS,
  getBuiltinCoach,
  isAskable,
  isClearCompareLink,
  MAX_COACH_RULES,
  SUGGESTED_QUESTIONS,
  type CompareQuery,
  type CompareResult,
  type FeatureKey,
} from '@workspace/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCompare: vi.fn(),
  getLastSignsByRule: vi.fn(),
}));
vi.mock('../services/compareService.js', () => ({
  default: { getCompare: mocks.getCompare },
}));
vi.mock('../models/aiCoachRepository.js', () => ({
  default: { getLastSignsByRule: mocks.getLastSignsByRule },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import {
  COMPARE_FINDINGS,
  compareLinkFacts,
  findCoachCompareLink,
} from '../services/coachCompareService.js';
import { coachFactText } from '../services/coachFactText.js';

const TODAY = '2026-12-26';
const everyFeature = () => true;

const linked = (over: Partial<CompareResult> = {}): CompareResult => ({
  status: 'ok',
  n: 62,
  needed: 14,
  method: 'pearson',
  nEff: 50,
  r: 0.45,
  p: 0.001,
  low: 0.2,
  high: 0.65,
  linked: true,
  strength: 'moderate',
  sign: 'positive',
  checks: { ownNormal: true, direction: 'cantTell', weekend: 'holds' },
  ...over,
});
const notLinked: CompareResult = {
  status: 'ok',
  n: 62,
  needed: 14,
  method: 'pearson',
  p: 0.6,
  linked: false,
  checks: { ownNormal: true },
};

/** Answers by question, everything else not linked. */
function answer(results: Record<string, CompareResult | Error>) {
  mocks.getCompare.mockImplementation(
    async (_userId: string, query: CompareQuery) => {
      const result = results[`${query.a}>${query.b}`] ?? notLinked;
      if (result instanceof Error) throw result;
      return { result };
    }
  );
}

const find = (
  ruleIds: readonly string[] = COACH_COMPARE_QUESTION_IDS,
  isShown: (feature: FeatureKey) => boolean = everyFeature
) => findCoachCompareLink('u1', 'c1', ruleIds, TODAY, isShown);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getLastSignsByRule.mockResolvedValue(new Map());
  answer({});
});

describe('the questions', () => {
  it('are askable, one rule each, and include what Compare suggests', () => {
    const questions = Object.values(COACH_COMPARE_QUESTIONS);
    for (const question of questions) expect(isAskable(question)).toBe(true);
    for (const suggested of SUGGESTED_QUESTIONS) {
      expect(questions).toContainEqual(suggested);
    }
    const rules = getBuiltinCoach('patterns')?.defaultRules ?? [];
    expect(rules.map((rule) => rule.id)).toEqual(COACH_COMPARE_QUESTION_IDS);
    expect(rules.length).toBeLessThanOrEqual(MAX_COACH_RULES);
  });
});

describe('isClearCompareLink', () => {
  it('asks more of the p value the more questions are put', () => {
    expect(isClearCompareLink(linked({ p: 0.02 }), 1)).toBe(true);
    expect(isClearCompareLink(linked({ p: 0.02 }), 7)).toBe(false);
    expect(isClearCompareLink(linked({ p: 0.007 }), 7)).toBe(true);
  });

  it('is never clearer than Compare itself', () => {
    expect(isClearCompareLink(linked({ linked: false }), 1)).toBe(false);
    expect(isClearCompareLink({ ...notLinked, status: 'not_enough' }, 1)).toBe(
      false
    );
  });

  it('leaves out weekends and links that are stronger the other way', () => {
    expect(
      isClearCompareLink(
        linked({ checks: { ownNormal: true, weekend: 'mayBeWeekends' } }),
        1
      )
    ).toBe(false);
    expect(
      isClearCompareLink(
        linked({ checks: { ownNormal: true, direction: 'strongerOtherWay' } }),
        1
      )
    ).toBe(false);
  });
});

describe('findCoachCompareLink', () => {
  it('asks each question by day over the last 90 days', async () => {
    expect(await find()).toBeNull();
    expect(mocks.getCompare).toHaveBeenCalledTimes(7);
    expect(mocks.getCompare).toHaveBeenCalledWith('u1', {
      a: 'steps',
      b: 'timeAsleep',
      mode: 'day',
      timing: 1,
      start: '2026-09-28',
      end: TODAY,
    });
  });

  it('returns the clearest link', async () => {
    answer({
      'timeAsleep>mood': linked({ p: 0.004 }),
      'steps>timeAsleep': linked({ p: 0.0005, n: 70 }),
      'caffeine>timeAsleep': linked({ p: 0.003, sign: 'negative' }),
    });
    expect(await find()).toEqual({
      questionId: 'steps_sleep',
      sign: 'positive',
      strength: 'moderate',
      days: 70,
      p: 0.0005,
    });
  });

  it('counts only the questions that are switched on', async () => {
    answer({ 'steps>timeAsleep': linked({ p: 0.02 }) });
    expect(await find()).toBeNull();
    expect((await find(['steps_sleep']))?.questionId).toBe('steps_sleep');
  });

  it('does not repeat a link, unless it has turned round', async () => {
    answer({ 'steps>timeAsleep': linked() });
    mocks.getLastSignsByRule.mockResolvedValue(
      new Map([['steps_sleep', 'positive']])
    );
    expect(await find()).toBeNull();
    expect(mocks.getLastSignsByRule).toHaveBeenCalledWith(
      'u1',
      'c1',
      '2026-09-27'
    );
    mocks.getLastSignsByRule.mockResolvedValue(
      new Map([['steps_sleep', 'negative']])
    );
    expect((await find())?.sign).toBe('positive');
  });

  it('tells the next clearest link when the clearest was already told', async () => {
    answer({
      'steps>timeAsleep': linked({ p: 0.0001 }),
      'timeAsleep>mood': linked({ p: 0.004 }),
    });
    mocks.getLastSignsByRule.mockResolvedValue(
      new Map([['steps_sleep', 'positive']])
    );
    expect((await find())?.questionId).toBe('sleep_mood');
  });

  it('leaves out the meditation question while mindfulness is off', async () => {
    answer({ 'meditated>mood': linked() });
    expect(
      await find(undefined, (feature) => feature !== 'mindfulness')
    ).toBeNull();
    expect(mocks.getCompare).toHaveBeenCalledTimes(6);
  });

  it('carries on when one question fails', async () => {
    answer({
      'timeAsleep>energy': new Error('boom'),
      'steps>timeAsleep': linked(),
    });
    expect((await find())?.questionId).toBe('steps_sleep');
  });

  it('stays quiet when its message history cannot be read', async () => {
    answer({ 'steps>timeAsleep': linked() });
    mocks.getLastSignsByRule.mockRejectedValue(new Error('boom'));
    expect(await find()).toBeNull();
    expect(mocks.getCompare).not.toHaveBeenCalled();
  });

  it('asks nothing when no question is left', async () => {
    expect(await find([])).toBeNull();
    expect(mocks.getLastSignsByRule).not.toHaveBeenCalled();
  });
});

describe('the texts', () => {
  const catalogs = [
    '../SparkyFitnessFrontend/public/locales/en/translation.json',
    '../SparkyFitnessMobile/src/localization/locales/en/translation.json',
  ].map(
    (path) =>
      (
        JSON.parse(
          readFileSync(new URL(path, new URL('../', import.meta.url)), 'utf8')
        ) as {
          coaches: {
            names: Record<string, string>;
            rules: { patterns: Record<string, string> };
            templates: { patterns: Record<string, Record<string, string>> };
          };
        }
      ).coaches
  );

  it('open with the finding in both apps, and carry the days', () => {
    for (const catalog of catalogs) {
      expect(catalog.names.patterns).toBeTruthy();
      for (const id of COACH_COMPARE_QUESTION_IDS) {
        expect(catalog.rules.patterns[id]).toBeTruthy();
        for (const sign of ['positive', 'negative'] as const) {
          const text = catalog.templates.patterns[id]?.[sign] ?? '';
          expect(text.startsWith(`${COMPARE_FINDINGS[id][sign]}.`)).toBe(true);
          const params = coachTemplateParams(
            compareLinkFacts({ questionId: id, sign, days: 62, p: 0.001 })
          );
          const filled = text.replace(/\{\{(\w+)\}\}/g, (whole, name) =>
            String(params[name] ?? whole)
          );
          expect(coachTemplateText(filled)).toContain('62 days');
        }
      }
    }
    expect(
      coachTemplateKey('coaches.templates.patterns.steps_sleep.positive', {})
    ).toBe('coaches.templates.patterns.steps_sleep.positive');
  });

  it('reads as words in the saved English text', () => {
    const facts = compareLinkFacts({
      questionId: 'steps_sleep',
      sign: 'positive',
      strength: 'moderate',
      days: 62,
      p: 0.001,
    });
    expect(
      Object.entries(facts).map(([name, value]) => coachFactText(name, value))
    ).toEqual([
      'What stands out: On days with more steps than usual, you tended to sleep longer that night',
      'Strength of the link: moderate',
      'Days compared: 62',
    ]);
  });
});
