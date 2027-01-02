import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import SleepTimelineChart, {
  buildSleepTooltipText,
} from '../../src/components/SleepTimelineChart';
import type { SleepTimelineDay } from '../../src/types/sleep';
import type { SleepTimelineChartNavigation } from '../../src/components/SleepTimelineChart';

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(() => ({ preferences: undefined })),
}));

// The global mock's `matchFont` returns null, which is fine for charts that never measure
// text -- this one sizes its axis label column from the font, so it needs one that works.
jest.mock('@shopify/react-native-skia', () => {
  const ReactModule: typeof import('react') = require('react');
  const { View }: typeof import('react-native') = require('react-native');
  return {
    Canvas: ({
      children,
      style,
    }: {
      children: React.ReactNode;
      style?: unknown;
    }) =>
      ReactModule.createElement(
        View,
        { style, testID: 'skia-canvas' },
        children
      ),
    Rect: () => null,
    matchFont: jest.fn(() => ({ getTextWidth: () => 10 })),
  };
});

const night: SleepTimelineDay = {
  day: '2026-06-03',
  timeInBedSeconds: 8 * 3600 + 12 * 60,
  timeAsleepSeconds: 7 * 3600 + 40 * 60,
  segments: [{ stage: 'other', startMs: 0, endMs: 1 }],
  zone: null,
  entryId: null,
};

describe('buildSleepTooltipText (locale-aware)', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  test('formats time in bed, time asleep, and the date on one line', async () => {
    await i18n.changeLanguage('en');

    const text = buildSleepTooltipText(night, i18n.t);

    expect(text).toContain('8h 12m');
    expect(text).toContain('7h 40m');
    expect(text).toContain('Jun 3');
  });

  test('returns empty copy for no selection', () => {
    expect(buildSleepTooltipText(undefined, i18n.t)).toBe('');
  });
});

describe('SleepTimelineChart tap to open Sleep Details', () => {
  const emptyDay: SleepTimelineDay = {
    day: '2026-06-02',
    timeInBedSeconds: 0,
    timeAsleepSeconds: null,
    segments: [],
    zone: null,
    entryId: null,
  };
  const nightWithEntry: SleepTimelineDay = {
    ...night,
    entryId: 'sleep-entry-1',
  };

  const createNavigation = () =>
    ({ navigate: jest.fn() }) as unknown as SleepTimelineChartNavigation;

  const renderChart = (navigation: SleepTimelineChartNavigation) => {
    render(
      <SleepTimelineChart
        data={[emptyDay, nightWithEntry]}
        averageTimeInBedSeconds={29520}
        averageTimeAsleepSeconds={27600}
        nightsWithData={1}
        isLoading={false}
        isError={false}
        range="7d"
        navigation={navigation}
      />
    );

    fireEvent(screen.getByTestId('sleep-timeline-plot'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 150 } },
    });
  };

  const tap = (x: number) => {
    const overlay = screen.getByTestId('sleep-timeline-touch-overlay');
    const touchEvent = {
      nativeEvent: {
        changedTouches: [{ locationX: x, locationY: 75 }],
        touches: [{ locationX: x, locationY: 75 }],
        locationX: x,
        locationY: 75,
      },
    };
    fireEvent(overlay, 'touchStart', touchEvent);
    fireEvent(overlay, 'touchEnd', touchEvent);
  };

  test('navigates to SleepDetail when tapping a night with a main sleep session', () => {
    const navigation = createNavigation();
    renderChart(navigation);

    tap(150);

    expect(navigation.navigate).toHaveBeenCalledWith('SleepDetail', {
      entryId: 'sleep-entry-1',
      day: nightWithEntry.day,
    });
  });

  test('does not navigate when tapping a day with no main sleep session', () => {
    const navigation = createNavigation();
    renderChart(navigation);

    tap(50);

    expect(navigation.navigate).not.toHaveBeenCalled();
  });
});
