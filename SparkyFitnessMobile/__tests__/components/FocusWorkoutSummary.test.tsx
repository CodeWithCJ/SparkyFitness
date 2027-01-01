import React from 'react';
import { Dimensions, View } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import FocusWorkoutSummary from '../../src/components/FocusWorkoutSummary';
import { lbsToKg } from '../../src/utils/unitConversions';
import { effortBand } from '../../src/components/FocusEffortSlider';

jest.mock('../../src/hooks/useHeartRateZoneColor', () => ({
  useHeartRateZoneColor: () => '#3b82f6',
}));

const base = {
  sessionName: 'Push day',
  completedSetCount: 16,
  totalSetCount: 16,
  durationMinutes: 48,
  volumeKg: 6400,
  weightUnit: 'kg' as const,
  caloriesKcal: 342,
  heartRate: { avgBpm: 128, maxBpm: 160 },
  effort: 7,
  onRateEffort: jest.fn(),
  presetOffer: null,
};

describe('FocusWorkoutSummary', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    [320, 288, 1.12, 'w-[22%]'],
    [320, 288, 1.15, 'w-[22%]'],
    [1024, 960, 3.571, 'w-[48%]'],
  ])(
    'chooses the tile width for %i dp, %i dp available and %f text scale',
    (width, available, fontScale, tileWidth) => {
      jest
        .spyOn(Dimensions, 'get')
        .mockReturnValue({ width, height: 800, scale: 3, fontScale });
      const { getByTestId } = render(<FocusWorkoutSummary {...base} />);
      const grid = getByTestId('focus-summary-grid');
      fireEvent(grid, 'layout', {
        nativeEvent: { layout: { width: available } },
      });
      const tiles = grid.findAllByType(View);
      expect(tiles.length).toBe(4);
      for (const tile of tiles) {
        expect(tile.props.className).toContain(tileWidth);
        expect(tile.props.className).toContain('justify-between');
      }
    }
  );

  it.each([
    [390, 8640, '8,640 lbs'],
    [375, 12450, '12,450 lbs'],
  ] as const)(
    'fits long values in one line at %i dp with default text',
    (width, lbs, volume) => {
      jest.spyOn(Dimensions, 'get').mockReturnValue({
        width,
        height: 800,
        scale: 3,
        fontScale: 1,
      });
      const { getByTestId, getByText } = render(
        <FocusWorkoutSummary
          {...base}
          durationMinutes={75}
          volumeKg={lbsToKg(lbs)}
          weightUnit="lbs"
        />
      );
      const grid = getByTestId('focus-summary-grid');
      fireEvent(grid, 'layout', {
        nativeEvent: { layout: { width: width - 32 } },
      });
      for (const tile of grid.findAllByType(View)) {
        expect(tile.props.className).toContain('w-[22%]');
      }
      for (const value of ['1h 15m', volume]) {
        const text = getByText(value);
        expect(text.props.numberOfLines).toBe(1);
        expect(text.props.adjustsFontSizeToFit).toBe(true);
      }
    }
  );

  it('gives large summary figures a full row without shrinking the text', () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 1024,
      height: 800,
      scale: 3,
      fontScale: 3.571,
    });
    const { getByTestId, getByText } = render(
      <FocusWorkoutSummary {...base} durationMinutes={754} />
    );
    fireEvent(getByTestId('focus-summary-grid'), 'layout', {
      nativeEvent: { layout: { width: 288 } },
    });
    const time = getByText('12h 34m');
    expect(
      getByTestId('focus-summary-grid').findAll(
        (node) =>
          node.props.className?.includes('w-full') &&
          node.props.className?.includes('bg-raised')
      ).length
    ).toBeGreaterThan(0);
    expect(time.props.numberOfLines).toBeUndefined();
    expect(time.props.adjustsFontSizeToFit).toBeFalsy();
    expect(time.props.maxFontSizeMultiplier).toBeUndefined();
    expect(getByText('Volume').props.maxFontSizeMultiplier).toBeUndefined();
  });

  it('shows the heading, the stat tiles and the zone legend', () => {
    const { getByText, getByTestId } = render(
      <FocusWorkoutSummary {...base} />
    );
    expect(getByText('Push day')).toBeTruthy();
    expect(getByText('Nice work')).toBeTruthy();
    expect(getByText('16 of 16 sets done')).toBeTruthy();
    expect(getByText('6.4 t')).toBeTruthy();
    expect(getByText('342')).toBeTruthy();
    expect(getByText('128')).toBeTruthy();
    expect(getByTestId('focus-summary-zone-legend')).toBeTruthy();
  });

  it('colours the average heart rate by its zone', () => {
    const { getByText } = render(<FocusWorkoutSummary {...base} />);
    expect(getByText('128').props.style).toEqual(
      expect.objectContaining({ color: '#3b82f6' })
    );
  });

  it('hides the legend without a heart rate', () => {
    const { queryByTestId, getByText } = render(
      <FocusWorkoutSummary {...base} heartRate={null} />
    );
    expect(queryByTestId('focus-summary-zone-legend')).toBeNull();
    expect(getByText('Avg bpm')).toBeTruthy();
  });

  it('shows the rated effort with its band and the shared slider', () => {
    const { getByTestId, getByText } = render(
      <FocusWorkoutSummary {...base} />
    );
    expect(getByTestId('focus-summary-effort').props.children).toBe('7');
    expect(getByText('· Hard')).toBeTruthy();
    expect(getByTestId('focus-summary-effort-slider')).toBeTruthy();
    expect(effortBand(3)).toBe('easy');
    expect(effortBand(4)).toBe('moderate');
    expect(effortBand(8)).toBe('hard');
    expect(effortBand(9)).toBe('max');
    expect(effortBand(10)).toBe('max');
    // Half points stay in the lower band, as on the watch.
    expect(effortBand(6.5)).toBe('moderate');
    expect(effortBand(8.5)).toBe('hard');
  });

  it('rates only on release, not on every drag move', () => {
    const onRateEffort = jest.fn();
    const { getByTestId } = render(
      <FocusWorkoutSummary {...base} onRateEffort={onRateEffort} />
    );
    const slider = getByTestId('focus-summary-effort-slider');
    fireEvent(slider, 'layout', {
      nativeEvent: { layout: { width: 100, height: 44, x: 0, y: 0 } },
    });
    fireEvent(slider, 'responderGrant', { nativeEvent: { locationX: 85 } });
    fireEvent(slider, 'responderMove', { nativeEvent: { locationX: 95 } });
    expect(onRateEffort).not.toHaveBeenCalled();
    expect(getByTestId('focus-summary-effort').props.children).toBe('10');
    fireEvent(slider, 'responderRelease', { nativeEvent: {} });
    expect(onRateEffort).toHaveBeenCalledTimes(1);
    expect(onRateEffort).toHaveBeenCalledWith(10);
  });

  it('refuses to give up the drag and commits if the responder is terminated', () => {
    const onRateEffort = jest.fn();
    const { getByTestId } = render(
      <FocusWorkoutSummary {...base} onRateEffort={onRateEffort} />
    );
    const slider = getByTestId('focus-summary-effort-slider');
    expect(slider.props.onResponderTerminationRequest()).toBe(false);
    fireEvent(slider, 'layout', {
      nativeEvent: { layout: { width: 100, height: 44, x: 0, y: 0 } },
    });
    fireEvent(slider, 'responderGrant', { nativeEvent: { locationX: 45 } });
    fireEvent(slider, 'responderTerminate', { nativeEvent: {} });
    expect(onRateEffort).toHaveBeenCalledTimes(1);
  });

  it('starts an unrated workout at 1 with its face and word, saving nothing', () => {
    const onRateEffort = jest.fn();
    const { getByTestId, getByText } = render(
      <FocusWorkoutSummary
        {...base}
        effort={null}
        onRateEffort={onRateEffort}
      />
    );
    expect(getByTestId('focus-summary-effort').props.children).toBe('1');
    expect(getByText('Easy')).toBeTruthy();
    expect(onRateEffort).not.toHaveBeenCalled();
  });

  it('offers Update and Keep original when the workout changed', () => {
    const onUpdate = jest.fn();
    const onKeep = jest.fn();
    const { getByText, getByTestId } = render(
      <FocusWorkoutSummary
        {...base}
        presetOffer={{
          changes: ['Plank added.'],
          onUpdate,
          onKeep,
          updating: false,
        }}
      />
    );
    expect(getByText('You changed this workout')).toBeTruthy();
    expect(getByText('Plank added.')).toBeTruthy();
    fireEvent.press(getByTestId('focus-summary-update-preset'));
    expect(onUpdate).toHaveBeenCalled();
    fireEvent.press(getByTestId('focus-summary-keep-preset'));
    expect(onKeep).toHaveBeenCalled();
  });
});
