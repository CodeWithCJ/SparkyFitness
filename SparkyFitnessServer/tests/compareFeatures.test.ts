import { describe, expect, it } from 'vitest';
import {
  COMPARE_GROUP_FEATURES,
  COMPARE_METRIC_KEYS,
  COMPARE_METRICS,
  SUGGESTED_QUESTIONS,
  isCompareMetricShown,
  isCompareQuestionShown,
  type FeatureKey,
} from '@workspace/shared';

const allOn = () => true;
const mindfulnessOff = (key: FeatureKey) => key !== 'mindfulness';

describe('Compare metrics of an optional feature (#3487)', () => {
  it('ties a group to its feature', () => {
    expect(COMPARE_GROUP_FEATURES).toEqual({
      meditation: 'mindfulness',
      bloodPressure: 'bloodPressure',
      bowel: 'bowelTracking',
    });
  });

  it('offers every metric while every feature is on', () => {
    expect(
      COMPARE_METRIC_KEYS.filter((key) => !isCompareMetricShown(key, allOn))
    ).toEqual([]);
  });

  it('leaves out only the meditation metrics while mindfulness is off', () => {
    const hidden = COMPARE_METRIC_KEYS.filter(
      (key) => !isCompareMetricShown(key, mindfulnessOff)
    );
    expect(hidden).toEqual([
      'meditationMinutes',
      'meditationSessions7d',
      'meditated',
    ]);
    expect(
      hidden.every((key) => COMPARE_METRICS[key].group === 'meditation')
    ).toBe(true);
  });

  it('drops a question when either of its metrics is hidden', () => {
    expect(
      isCompareQuestionShown({ a: 'meditated', b: 'mood' }, mindfulnessOff)
    ).toBe(false);
    expect(
      isCompareQuestionShown(
        { a: 'mood', b: 'meditationMinutes' },
        mindfulnessOff
      )
    ).toBe(false);
    expect(
      isCompareQuestionShown({ a: 'timeAsleep', b: 'energy' }, mindfulnessOff)
    ).toBe(true);
    expect(isCompareQuestionShown({ a: 'meditated', b: 'mood' }, allOn)).toBe(
      true
    );
  });

  it('keeps the suggestions that do not use a meditation metric', () => {
    const shown = SUGGESTED_QUESTIONS.filter((q) =>
      isCompareQuestionShown(q, mindfulnessOff)
    );
    expect(shown).toHaveLength(SUGGESTED_QUESTIONS.length - 1);
    expect(shown.some((q) => q.a === 'meditated' || q.b === 'meditated')).toBe(
      false
    );
  });
});
