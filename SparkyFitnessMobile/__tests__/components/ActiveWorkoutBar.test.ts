import { Alert } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import type { PresetSessionResponse } from '@workspace/shared';
import type { QueryClient } from '@tanstack/react-query';

import {
  ACTIVE_WORKOUT_BAR_HEIGHT,
  flushAndClearActiveWorkout,
  isClosingToTabsTransition,
  shouldSuppressActiveWorkoutBar,
  useActiveWorkoutBarPadding,
} from '../../src/components/ActiveWorkoutBar';
import { flushActiveWorkoutBeforeClear } from '../../src/hooks/useActiveWorkoutAutosave';
import { useHasGpsRecording } from '../../src/services/gpsRecordingService';
import { useActiveWorkoutStore } from '../../src/stores/activeWorkoutStore';

jest.mock('../../src/services/gpsRecordingService', () => ({
  useGpsRecording: jest.fn(() => ({ session: null, points: [] })),
  useHasGpsRecording: jest.fn(() => false),
}));

jest.mock('../../src/hooks/useActiveWorkoutAutosave', () => ({
  flushActiveWorkoutBeforeClear: jest.fn(),
}));

describe('useActiveWorkoutBarPadding', () => {
  beforeEach(() => {
    jest.mocked(useHasGpsRecording).mockReturnValue(false);
    useActiveWorkoutStore.setState({ sessionId: null });
  });

  it('reserves nothing when there is no workout and no recording', () => {
    expect(renderHook(() => useActiveWorkoutBarPadding()).result.current).toBe(
      0
    );
  });

  it('reserves room for a GPS recording the bar is showing', () => {
    jest.mocked(useHasGpsRecording).mockReturnValue(true);

    expect(renderHook(() => useActiveWorkoutBarPadding()).result.current).toBe(
      ACTIVE_WORKOUT_BAR_HEIGHT
    );
  });

  it('reserves room for a strength workout', () => {
    useActiveWorkoutStore.setState({ sessionId: 42 });

    expect(renderHook(() => useActiveWorkoutBarPadding()).result.current).toBe(
      ACTIVE_WORKOUT_BAR_HEIGHT
    );
  });
});

describe('shouldSuppressActiveWorkoutBar', () => {
  it('keeps the HUD off meal-plan routes with sticky bottom actions', () => {
    expect(shouldSuppressActiveWorkoutBar('MealPlans')).toBe(true);
    expect(shouldSuppressActiveWorkoutBar('MealPlanForm')).toBe(true);
  });

  // Regression: the floating HUD collided with these screens' sticky
  // FooterSaveBar/FooterActionBar, covering the Save/Add button (#2245).
  it('keeps the HUD off other routes with sticky bottom actions', () => {
    expect(shouldSuppressActiveWorkoutBar('MealAdd')).toBe(true);
    expect(shouldSuppressActiveWorkoutBar('CycleLogModal')).toBe(true);
    expect(shouldSuppressActiveWorkoutBar('WaterContainerEdit')).toBe(true);
    expect(shouldSuppressActiveWorkoutBar('WaterContainers')).toBe(true);
  });
});

// Root stack [Tabs, ActiveWorkout]: the top route is suppressed and sits
// directly above Tabs — the state where the suppression bypass can apply.
const onActiveWorkout = { tabsUnderTop: true, topRouteKey: 'ActiveWorkout-1' };

describe('isClosingToTabsTransition', () => {
  it('is true while the top route itself is closing toward Tabs', () => {
    expect(
      isClosingToTabsTransition(onActiveWorkout, {
        phase: 'start',
        closing: true,
        routeKey: 'ActiveWorkout-1',
      })
    ).toBe(true);
    expect(
      isClosingToTabsTransition(onActiveWorkout, {
        phase: 'end',
        closing: true,
        routeKey: 'ActiveWorkout-1',
      })
    ).toBe(true);
  });

  it('trusts a transition with no route key', () => {
    expect(
      isClosingToTabsTransition(onActiveWorkout, {
        phase: 'start',
        closing: true,
        routeKey: null,
      })
    ).toBe(true);
  });

  // Regression: popping ExerciseSearch back onto ActiveWorkout leaves the
  // snapshot at end/closing with the dismissed route's key. The bar must stay
  // hidden on the ActiveWorkout screen it landed on.
  it('is false when the closing route is no longer the top route', () => {
    expect(
      isClosingToTabsTransition(onActiveWorkout, {
        phase: 'end',
        closing: true,
        routeKey: 'ExerciseSearch-9',
      })
    ).toBe(false);
    expect(
      isClosingToTabsTransition(onActiveWorkout, {
        phase: 'start',
        closing: true,
        routeKey: 'ExerciseSearch-9',
      })
    ).toBe(false);
  });

  it('is false when idle, opening, or not directly above Tabs', () => {
    expect(
      isClosingToTabsTransition(onActiveWorkout, {
        phase: 'idle',
        closing: false,
        routeKey: null,
      })
    ).toBe(false);
    expect(
      isClosingToTabsTransition(onActiveWorkout, {
        phase: 'start',
        closing: false,
        routeKey: 'ActiveWorkout-1',
      })
    ).toBe(false);
    expect(
      isClosingToTabsTransition(
        { tabsUnderTop: false, topRouteKey: 'ExerciseSearch-9' },
        { phase: 'start', closing: true, routeKey: 'ExerciseSearch-9' }
      )
    ).toBe(false);
  });
});

function makeBarSession(id: string): PresetSessionResponse {
  return {
    type: 'preset',
    id,
    entry_date: '2026-12-09',
    workout_preset_id: null,
    name: `Workout ${id}`,
    description: null,
    notes: null,
    source: 'sparky',
    status: 'in_progress',
    total_duration_minutes: 30,
    activity_details: [],
    exercises: [],
  };
}

describe('flushAndClearActiveWorkout', () => {
  const mockFlush = jest.mocked(flushActiveWorkoutBeforeClear);
  const fakeQueryClient = {} as QueryClient;
  const fakeT = (_key: string, opts: { defaultValue: string }) =>
    opts.defaultValue;

  beforeEach(() => {
    mockFlush.mockReset();
    useActiveWorkoutStore.getState().clearWorkout();
  });

  it('does not show the discard confirmation alert when a replacement run starts during the flush', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      useActiveWorkoutStore.getState().startWorkout(makeBarSession('run-a'));
      mockFlush.mockImplementationOnce(async () => {
        useActiveWorkoutStore.getState().clearWorkout({ discarded: true });
        useActiveWorkoutStore.getState().startWorkout(makeBarSession('run-b'));
        return false;
      });

      await flushAndClearActiveWorkout(fakeQueryClient, fakeT);

      expect(alertSpy).not.toHaveBeenCalled();
      expect(useActiveWorkoutStore.getState().sessionId).toBe('run-b');
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('does not clear a replacement run when Discard anyway is pressed after run replacement', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      useActiveWorkoutStore.getState().startWorkout(makeBarSession('run-a'));
      mockFlush.mockResolvedValueOnce(false);

      await flushAndClearActiveWorkout(fakeQueryClient, fakeT);

      expect(alertSpy).toHaveBeenCalledTimes(1);
      const buttons = alertSpy.mock.calls[0]?.[2];
      const discardBtn = buttons?.find((b) => b.text === 'Discard anyway');
      expect(discardBtn?.onPress).toBeDefined();

      // Run B replaces run A while the confirmation alert is visible.
      useActiveWorkoutStore.getState().clearWorkout({ discarded: true });
      useActiveWorkoutStore.getState().startWorkout(makeBarSession('run-b'));

      discardBtn!.onPress!();
      expect(useActiveWorkoutStore.getState().sessionId).toBe('run-b');
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('clears the initiating run when Discard anyway is pressed and the same run is still live', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      useActiveWorkoutStore.getState().startWorkout(makeBarSession('run-a'));
      mockFlush.mockResolvedValueOnce(false);

      await flushAndClearActiveWorkout(fakeQueryClient, fakeT);

      const buttons = alertSpy.mock.calls[0]?.[2];
      const discardBtn = buttons?.find((b) => b.text === 'Discard anyway');
      discardBtn!.onPress!();
      expect(useActiveWorkoutStore.getState().sessionId).toBeNull();
    } finally {
      alertSpy.mockRestore();
    }
  });
});
