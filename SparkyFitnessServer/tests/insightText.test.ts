import { describe, expect, it } from 'vitest';
import type { InsightFinding } from '@workspace/shared';
import { insightSentence } from '../services/insightText.js';

describe('insightSentence', () => {
  it('rounds the difference and says which way a measured thing was split', () => {
    const finding: InsightFinding = {
      thing: { kind: 'metric', key: 'steps' },
      outcome: 'overnightHrv',
      timing: 1,
      split: 'halves',
      with: { count: 44, mean: 52 },
      without: { count: 44, mean: 43.59 },
      difference: 8.40909090909092,
    };
    expect(insightSentence(finding)).toBe(
      'On days with more steps than usual, the following night, overnight HRV averaged 8.4 ms higher (44 days against 44).'
    );
  });

  it('puts mood on the 1-10 scale and says lower for a drop', () => {
    const finding: InsightFinding = {
      thing: { kind: 'routine', id: 'r1', name: 'Late meal' },
      outcome: 'mood',
      timing: 0,
      split: 'yesNo',
      with: { count: 10, mean: 60 },
      without: { count: 12, mean: 69.674265 },
      difference: -9.674265,
    };
    expect(insightSentence(finding)).toBe(
      'On days with Late meal, mood (1-10) averaged 1.0 points lower (10 days against 12).'
    );
  });
});
