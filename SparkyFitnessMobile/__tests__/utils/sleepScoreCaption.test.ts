import type { TFunction } from 'i18next';
import { sleepScoreCaption } from '../../src/utils/sleepScoreCaption';

const t = ((_key: string, options: { defaultValue: string; source?: string }) =>
  options.defaultValue.replace(
    '{{source}}',
    options.source ?? ''
  )) as unknown as TFunction;

describe('sleepScoreCaption', () => {
  it("names the source when the night's number is the device's own", () => {
    expect(
      sleepScoreCaption(
        { source: 'Oura', sleep_score: 85, sparky_sleep_score: 78 },
        t
      )
    ).toBe('Score · Oura');
  });

  it('shows a friendly name, not the raw source tag', () => {
    expect(sleepScoreCaption({ source: 'healthkit', sleep_score: 80 }, t)).toBe(
      'Score · Apple Health'
    );
  });

  it('says Sparky when the source gave no score', () => {
    expect(
      sleepScoreCaption(
        { source: 'Health Connect', sleep_score: null, sparky_sleep_score: 78 },
        t
      )
    ).toBe('Score · Sparky');
    expect(
      sleepScoreCaption(
        { source: 'Garmin', sleep_score: 0, sparky_sleep_score: 70 },
        t
      )
    ).toBe('Score · Sparky');
  });
});
