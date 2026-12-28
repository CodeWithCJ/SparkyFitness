import React from 'react';
import { render } from '@testing-library/react-native';

import SleepStagesBreakdown from '../../src/components/SleepStagesBreakdown';
import { initializeI18n } from '../../src/localization/i18n';
import { buildSleepEntry, buildStageEvent } from '../helpers/sleepFixtures';

jest.mock('uniwind', () => ({
  useCSSVariable: (keys: string | string[]) =>
    Array.isArray(keys) ? keys.map(() => '#111827') : '#111827',
}));

/** Reads every rendered percentage back out as a number, for sum assertions. */
const renderedPercents = (
  queryAllByText: (m: RegExp) => { children: unknown[] }[]
): number[] =>
  queryAllByText(/^\d+%$/).map((node) =>
    parseInt(String(node.children[0]), 10)
  );

describe('SleepStagesBreakdown', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  test('renders each stage with a duration and a percentage', () => {
    const entry = buildSleepEntry({
      deep_sleep_seconds: 5400,
      light_sleep_seconds: 14400,
      rem_sleep_seconds: 7200,
      awake_sleep_seconds: 1800,
    });

    const { getByTestId, queryAllByText } = render(
      <SleepStagesBreakdown entry={entry} />
    );

    expect(getByTestId('sleep-stage-deep')).toBeTruthy();
    expect(getByTestId('sleep-stage-light')).toBeTruthy();
    expect(getByTestId('sleep-stage-rem')).toBeTruthy();
    expect(getByTestId('sleep-stage-awake')).toBeTruthy();
    expect(renderedPercents(queryAllByText)).toHaveLength(4);
    expect(queryAllByText(/^\d+h \d+m$|^\d+m$/).length).toBeGreaterThanOrEqual(
      4
    );
  });

  test('percentages sum to exactly 100 after rounding', () => {
    // Three equal thirds are the classic largest-remainder trap: naive rounding gives 99.
    const entry = buildSleepEntry({
      deep_sleep_seconds: 1000,
      light_sleep_seconds: 1000,
      rem_sleep_seconds: 1000,
      awake_sleep_seconds: null,
    });

    const { queryAllByText } = render(<SleepStagesBreakdown entry={entry} />);

    const percents = renderedPercents(queryAllByText);
    expect(percents).toHaveLength(3);
    expect(percents.reduce((sum, value) => sum + value, 0)).toBe(100);
  });

  test('renders nothing when all four stage columns are null', () => {
    const entry = buildSleepEntry({
      deep_sleep_seconds: null,
      light_sleep_seconds: null,
      rem_sleep_seconds: null,
      awake_sleep_seconds: null,
    });

    const { queryByTestId } = render(<SleepStagesBreakdown entry={entry} />);

    expect(queryByTestId('sleep-stages-breakdown')).toBeNull();
  });

  test('hides a null stage and computes percentages over the present ones only', () => {
    const entry = buildSleepEntry({
      deep_sleep_seconds: 3600,
      light_sleep_seconds: 3600,
      rem_sleep_seconds: 3600,
      awake_sleep_seconds: null,
    });

    const { queryByTestId, queryAllByText } = render(
      <SleepStagesBreakdown entry={entry} />
    );

    expect(queryByTestId('sleep-stage-awake')).toBeNull();
    const percents = renderedPercents(queryAllByText);
    expect(percents).toHaveLength(3);
    expect(percents.reduce((sum, value) => sum + value, 0)).toBe(100);
  });

  test('reports 0% rather than NaN when every stage is zero', () => {
    const entry = buildSleepEntry({
      deep_sleep_seconds: 0,
      light_sleep_seconds: 0,
      rem_sleep_seconds: 0,
      awake_sleep_seconds: 0,
    });

    const { queryAllByText, queryByText } = render(
      <SleepStagesBreakdown entry={entry} />
    );

    expect(queryByText('NaN')).toBeNull();
    expect(queryByText(/NaN/)).toBeNull();
    expect(renderedPercents(queryAllByText)).toEqual([0, 0, 0, 0]);
  });

  describe('asleep, stage unspecified (#4126)', () => {
    const unstaged = (seconds: number) =>
      buildStageEvent({
        id: `asleep-${seconds}`,
        stage_type: 'asleep',
        start_time: '2026-08-22T23:00:00+00:00',
        end_time: new Date(
          Date.parse('2026-08-22T23:00:00+00:00') + seconds * 1000
        ).toISOString(),
        duration_in_seconds: seconds,
      });

    test('a night a source never staged shows only its unstaged sleep and time awake', () => {
      const entry = buildSleepEntry({
        deep_sleep_seconds: 0,
        light_sleep_seconds: 0,
        rem_sleep_seconds: 0,
        awake_sleep_seconds: 1200,
        stage_events: [unstaged(28800)],
      });

      const { getByTestId, queryByTestId, getByText, queryAllByText } = render(
        <SleepStagesBreakdown entry={entry} />
      );

      expect(getByTestId('sleep-stage-asleep')).toBeTruthy();
      expect(getByText('Asleep (unspecified)')).toBeTruthy();
      expect(getByTestId('sleep-stage-awake')).toBeTruthy();
      expect(queryByTestId('sleep-stage-deep')).toBeNull();
      expect(queryByTestId('sleep-stage-light')).toBeNull();
      expect(queryByTestId('sleep-stage-rem')).toBeNull();
      expect(renderedPercents(queryAllByText)).toEqual([96, 4]);
    });

    test('a staged night with some unstaged sleep lists it as its own share', () => {
      const entry = buildSleepEntry({
        deep_sleep_seconds: 3600,
        light_sleep_seconds: 3600,
        rem_sleep_seconds: 3600,
        awake_sleep_seconds: 0,
        stage_events: [unstaged(3600)],
      });

      const { getByTestId, queryAllByText } = render(
        <SleepStagesBreakdown entry={entry} />
      );

      expect(getByTestId('sleep-stage-deep')).toBeTruthy();
      expect(getByTestId('sleep-stage-asleep')).toBeTruthy();
      expect(renderedPercents(queryAllByText)).toEqual([25, 25, 25, 25, 0]);
    });

    test('a staged night without unstaged sleep has no Asleep row', () => {
      const entry = buildSleepEntry({
        deep_sleep_seconds: 3600,
        light_sleep_seconds: 3600,
        rem_sleep_seconds: 3600,
        awake_sleep_seconds: 600,
      });
      const { queryByTestId } = render(<SleepStagesBreakdown entry={entry} />);
      expect(queryByTestId('sleep-stage-asleep')).toBeNull();
    });
  });

  test('restlessness is listed with its time and no share of the night', () => {
    const { getByTestId, getByText, queryAllByText } = render(
      <SleepStagesBreakdown
        entry={buildSleepEntry({
          deep_sleep_seconds: 3600,
          light_sleep_seconds: 3600,
          rem_sleep_seconds: 3600,
          awake_sleep_seconds: 3600,
          stage_events: [
            buildStageEvent({
              start_time: '2026-08-22T23:00:00+00:00',
              end_time: '2026-08-23T06:00:00+00:00',
            }),
          ],
          restless_segments: [
            // Before the stages, as after editing the night: not counted.
            { t: '2026-08-22T22:00:00Z', end: '2026-08-22T22:05:00Z' },
            { t: '2026-08-23T01:00:00Z', end: '2026-08-23T01:02:00Z' },
            { t: '2026-08-23T02:00:00Z', end: '2026-08-23T02:01:00Z' },
          ],
        })}
      />
    );

    expect(getByTestId('sleep-stage-restless')).toBeTruthy();
    expect(getByText('Restlessness')).toBeTruthy();
    expect(getByText('3m')).toBeTruthy();
    expect(renderedPercents(queryAllByText)).toEqual([25, 25, 25, 25]);
  });

  test('a night without restless spans has no Restlessness row', () => {
    const { queryByTestId } = render(
      <SleepStagesBreakdown
        entry={buildSleepEntry({ restless_segments: [] })}
      />
    );
    expect(queryByTestId('sleep-stage-restless')).toBeNull();
  });
});
