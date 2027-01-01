import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { render, fireEvent, within } from '@testing-library/react-native';
import type {
  ExerciseEntryResponse,
  GymMachineResponse,
} from '@workspace/shared';
import ActiveWorkoutExerciseCard from '../../src/components/ActiveWorkoutExerciseCard';

const mockSetVariationsEnabled = jest.fn();
jest.mock('../../src/hooks/useVariationSuggestions', () => ({
  useVariationSuggestions: () => ({
    enabled: true,
    isLoading: false,
    isUpdating: false,
    setEnabled: mockSetVariationsEnabled,
  }),
}));
jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

// Counts mounts (not renders) so a test can assert the thumbnail <Image> is
// reconciled in place across expand/collapse instead of being remounted (a
// remount triggers a fresh network fetch and the visible flash we fixed).
jest.mock('../../src/components/SafeImage', () => {
  const React = require('react');
  const { View } = require('react-native');
  let mounts = 0;
  const SafeImage = () => {
    React.useEffect(() => {
      mounts += 1;
    }, []);
    return <View testID="safe-image" />;
  };
  return {
    __esModule: true,
    default: SafeImage,
    __getMountCount: () => mounts,
    __resetMountCount: () => {
      mounts = 0;
    },
  };
});

// Committed renders per set id of the memoized row stub, so a test can assert
// which rows a prop change reached.
const mockRowRenders: Record<string, number> = {};

// Surface state/mode/badge on the stub so tests can assert what the card
// derived for each row. accessibilityValue carries the PREVIOUS-column prop:
// 'hidden' = column omitted (undefined), 'dash' = no previous (null).
// Memoized like the real row.
jest.mock('../../src/components/ActiveWorkoutSetRow', () => {
  const React = require('react');
  const { View } = require('react-native');
  function SetRow({
    set,
    state,
    mode,
    completedBadge,
    isFocused,
    nextSetId,
    entryId,
    previousSet,
    assumed,
    displayNumber,
    distanceUnit,
    activeField,
  }: {
    set: { id: number | string };
    state: string;
    mode?: string;
    completedBadge?: boolean;
    isFocused?: boolean;
    nextSetId?: string | null;
    entryId?: string;
    previousSet?: { weight: number | null; reps: number | null } | null;
    assumed?: { weight?: number | null; reps?: number | null } | null;
    displayNumber?: number;
    distanceUnit?: string;
    activeField?: string;
  }) {
    const key = String(set.id);
    React.useEffect(() => {
      mockRowRenders[key] = (mockRowRenders[key] ?? 0) + 1;
    });
    return (
      <View
        testID={`set-row-${set.id}`}
        displayNumber={displayNumber}
        distanceUnit={distanceUnit}
        activeField={activeField ?? 'none'}
        assumed={assumed == null ? 'none' : `${assumed.weight}x${assumed.reps}`}
        accessibilityLabel={`row ${set.id} ${state}${mode === 'view' ? ' read-only' : ''}${completedBadge ? ' badged' : ''}${isFocused ? ' focused' : ''}`}
        accessibilityHint={`next:${nextSetId ?? 'none'} entry:${entryId ?? 'none'}`}
        accessibilityValue={{
          text: `prev:${
            previousSet === undefined
              ? 'hidden'
              : previousSet === null
                ? 'dash'
                : `${previousSet.weight}x${previousSet.reps}`
          }`,
        }}
      />
    );
  }
  return { __esModule: true, default: React.memo(SetRow) };
});

// Surface which set the note expand rendered for.
jest.mock('../../src/components/ActiveWorkoutSetDetail', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ set }: any) => <View testID={`set-detail-${set.id}`} />,
  };
});

// Saved bars come from the plate inventory query; these tests have no
// QueryClient and no named bars.
jest.mock('../../src/hooks/usePlateInventory', () => ({
  ...jest.requireActual('../../src/hooks/usePlateInventory'),
  useSavedBars: () => undefined,
  useUsesPlates: (equipment: readonly string[] | null | undefined) =>
    jest.requireActual('@workspace/shared').usesBarbell(equipment),
}));

// Body weight only matters to bodyweight exercises; the card must not need a
// QueryClient for it in these tests.
const mockUseBodyWeightKg = jest.fn(
  (_date: unknown, _enabled: boolean) => null
);
jest.mock('../../src/hooks/useBodyWeightKg', () => ({
  useBodyWeightKg: (date: unknown, enabled: boolean) =>
    mockUseBodyWeightKg(date, enabled),
}));

jest.mock('../../src/hooks/useExerciseStats', () => ({
  useExerciseStats: jest.fn(() => ({ data: null })),
}));

// The card only touches the store to capture the PR baseline; a selector-based
// stub exposes a stable spy for that action.
const mockUseLiveHeartRate = jest.fn(
  (_entryId: string | null): number | null => null
);
const mockLiveReadingSource = jest.fn((): 'phone' | undefined => undefined);
jest.mock('../../src/stores/liveHeartRateStore', () => ({
  useLiveHeartRate: (entryId: string | null) => mockUseLiveHeartRate(entryId),
  useLiveHeartRateStore: (
    select: (state: { reading: { source?: 'phone' } | null }) => unknown
  ) => select({ reading: { source: mockLiveReadingSource() } }),
}));
const mockUseHeartRateZoneColor = jest.fn(
  (_bpm: number | null): string | null => null
);
jest.mock('../../src/hooks/useHeartRateZoneColor', () => ({
  useHeartRateZoneColor: (bpm: number | null) => mockUseHeartRateZoneColor(bpm),
}));

jest.mock('../../src/stores/activeWorkoutStore', () => {
  const capturePrBaseline = jest.fn();
  const capturePreviousSessionSets = jest.fn();
  const storeState = {
    capturePrBaseline,
    capturePreviousSessionSets,
    setWeightUnit: jest.fn(),
    plannedSetValues: {},
    exerciseConfigs: {},
    workoutFormat: 'standard',
    coachingSignals: {},
    declinedAdaptive: {},
    previousSessionSets: {} as Record<string, unknown[]>,
    earlierSessionSets: {} as Record<string, unknown[][]>,
  };
  return {
    __esModule: true,
    useActiveWorkoutStore: (selector: (s: typeof storeState) => unknown) =>
      selector(storeState),
    __capturePrBaseline: capturePrBaseline,
    __capturePreviousSessionSets: capturePreviousSessionSets,
    __storeState: storeState,
  };
});

const mockSafeImage = jest.requireMock('../../src/components/SafeImage') as {
  __getMountCount: () => number;
  __resetMountCount: () => void;
};
const mockUseExerciseStats = jest.requireMock(
  '../../src/hooks/useExerciseStats'
).useExerciseStats as jest.Mock;
const mockCapturePrBaseline = jest.requireMock(
  '../../src/stores/activeWorkoutStore'
).__capturePrBaseline as jest.Mock;
const mockCapturePreviousSessionSets = jest.requireMock(
  '../../src/stores/activeWorkoutStore'
).__capturePreviousSessionSets as jest.Mock;

/** Stats fixture with a historical best of 100kg × 5. */
const STATS_WITH_BEST = {
  data: {
    bestSet: { entryDate: '2026-04-01', weight: 100, reps: 5, setNumber: 1 },
    lastSet: null,
  },
};

function makeExercise(
  overrides?: Partial<ExerciseEntryResponse>
): ExerciseEntryResponse {
  return {
    id: 'ex-uuid-1',
    exercise_id: 'ex-1',
    duration_minutes: 20,
    calories_burned: 150,
    entry_date: '2026-03-20',
    notes: null,
    distance: null,
    avg_heart_rate: null,
    source: null,
    superset_group: null,
    exercise_snapshot: {
      id: 'ex-1',
      name: 'Bench Press',
      category: 'Strength',
      images: [],
      primary_muscles: null,
      secondary_muscles: null,
      equipment: null,
      instructions: null,
      force: null,
      level: null,
      mechanic: null,
    },
    activity_details: [],
    sets: [
      {
        id: 101,
        set_number: 1,
        set_type: 'normal',
        reps: 10,
        weight: 60,
        duration: null,
        rest_time: 90,
        notes: null,
        rpe: null,
        completed_at: null,
      },
    ],
    ...overrides,
  };
}

type CardProps = React.ComponentProps<typeof ActiveWorkoutExerciseCard>;

function renderCard(expanded: boolean, props?: Partial<CardProps>) {
  const callbacks = {
    onToggleExpanded: jest.fn(),
    onPressRestChip: jest.fn(),
    onPressMetricHeader: jest.fn(),
    onPressOverflow: jest.fn(),
    onComplete: jest.fn(),
    onUncomplete: jest.fn(),
    onCommitField: jest.fn(),
    onCommitExerciseNote: jest.fn(),
    onDeleteSet: jest.fn(),
    onLongPressSet: jest.fn(),
    onAddSet: jest.fn(),
  };
  const element = (isExpanded: boolean) => (
    <ActiveWorkoutExerciseCard
      exercise={makeExercise()}
      expanded={isExpanded}
      completedSetIds={{}}
      activeSetId="101"
      metricColumn="rpe"
      weightUnit="kg"
      getImageSource={() => null}
      {...callbacks}
      {...props}
    />
  );
  const utils = render(element(expanded));
  return { ...utils, callbacks, expand: () => utils.rerender(element(true)) };
}

describe('ActiveWorkoutExerciseCard', () => {
  afterEach(() => jest.restoreAllMocks());

  beforeEach(() => {
    // The React Native Jest preset defaults to 2x text, which hides table headers.
    jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 390,
      height: 844,
      scale: 3,
      fontScale: 1,
    });
    mockUseExerciseStats.mockClear();
    mockUseExerciseStats.mockReturnValue({ data: null });
    mockCapturePrBaseline.mockClear();
  });

  describe('set table layout', () => {
    it.each([
      [320, 280, 1, false],
      [320, 280, 1.15, false],
      [320, 270, 1.15, true],
      [360, 320, 1, false],
      [360, 320, 1.12, false],
      [360, 320, 1.15, false],
      [360, 310, 1.15, false],
      [360, 310, 1.4, true],
    ] as const)(
      'reserves space for decimal weights beside Prev on a %i phone, %i row, %fx text',
      (width, rowWidth, fontScale, stacked) => {
        jest.spyOn(Dimensions, 'get').mockReturnValue({
          width,
          height: 800,
          scale: 3,
          fontScale,
        });
        const card = renderCard(true, { mode: 'edit' });
        const header = card.getByTestId('workout-set-header');
        fireEvent(header, 'layout', {
          nativeEvent: { layout: { width: rowWidth } },
        });
        const columns = within(header);
        expect(!!columns.queryByText('Prev')).toBe(!stacked);
        expect(!!columns.queryByText('Reps')).toBe(!stacked);
      }
    );

    it('moves fixed column labels into the rows even in a wide card at double text size', () => {
      jest
        .spyOn(Dimensions, 'get')
        .mockReturnValue({ width: 768, height: 1024, scale: 2, fontScale: 2 });
      const card = renderCard(true, { mode: 'edit' });
      const header = card.getByTestId('workout-set-header');
      expect(within(header).queryByText('Reps')).toBeNull();
      fireEvent(header, 'layout', { nativeEvent: { layout: { width: 600 } } });
      expect(within(header).queryByText('Reps')).toBeNull();
      expect(
        within(header).getByLabelText('Change metric column')
      ).toBeOnTheScreen();
    });

    it.each([
      [320, 218, 1, 'edit'],
      [320, 218, 1.12, 'view'],
      [320, 218, 1.15, 'edit'],
      [360, 248, 1.15, 'edit'], // Superset indent.
    ] as const)(
      'keeps the summary compact on a %i phone and ignores its %i dp width on expand (%fx, %s)',
      (width, summaryWidth, fontScale, mode) => {
        jest.spyOn(Dimensions, 'get').mockReturnValue({
          width,
          height: 800,
          scale: 3,
          fontScale,
        });
        const card = renderCard(false, { mode });
        const summary = card.getByLabelText('Expand Bench Press');
        fireEvent(summary, 'layout', {
          nativeEvent: { layout: { width: summaryWidth } },
        });
        expect(summary.props.className).toContain('flex-row');
        const title = card.getByText('Bench Press');
        expect(title.props.numberOfLines).toBe(2);
        // The name must release its previous width after reducing Dynamic Type.
        expect(title.parent?.parent?.props.className.split(/\s+/)).toContain(
          'shrink'
        );
        expect(card.getByText('1 sets · 600 kg')).toBeOnTheScreen();

        card.expand();
        const header = within(card.getByTestId('workout-set-header'));
        expect(header.getByText('Reps')).toBeOnTheScreen();
        expect(!!header.queryByText('Prev')).toBe(mode === 'edit');
      }
    );

    it.each([
      makeExercise({ sets: [] }),
      makeExercise({
        exercise_snapshot: {
          ...makeExercise().exercise_snapshot!,
          modality: 'duration_distance',
        },
      }),
    ])('wraps large names even without a set table (%#)', (exercise) => {
      jest.spyOn(Dimensions, 'get').mockReturnValue({
        width: 768,
        height: 1024,
        scale: 2,
        fontScale: 1.5,
      });
      const card = renderCard(true, { exercise });
      expect(card.queryByTestId('workout-set-header')).toBeNull();
      expect(card.getByText('Bench Press').props.numberOfLines).toBeUndefined();
    });

    it.each([1.2, 3.571])(
      'lets the collapsed name wrap above its set count and volume at %fx',
      (fontScale) => {
        jest.spyOn(Dimensions, 'get').mockReturnValue({
          width: 320,
          height: 800,
          scale: 3,
          fontScale,
        });
        const card = renderCard(false, { mode: 'view' });
        expect(
          card.getByLabelText('Expand Bench Press').props.className
        ).not.toContain('flex-row');
        expect(
          card.getByText('Bench Press').props.numberOfLines
        ).toBeUndefined();
        expect(card.getByText('1 sets · 600 kg')).toBeOnTheScreen();
      }
    );

    it('keeps the unit and metric switches available when the card becomes narrow', () => {
      jest.spyOn(Dimensions, 'get').mockReturnValue({
        width: 1024,
        height: 800,
        scale: 2,
        fontScale: 1.15,
      });
      const onSwitchUnit = jest.fn();
      const card = renderCard(true, { mode: 'edit', onSwitchUnit });
      const header = card.getByTestId('workout-set-header');
      expect(within(header).getByText('Reps')).toBeOnTheScreen();
      fireEvent(header, 'layout', { nativeEvent: { layout: { width: 270 } } });
      expect(within(header).queryByText('Reps')).toBeNull();
      expect(
        within(header).getByLabelText('Change metric column')
      ).toBeOnTheScreen();
      fireEvent.press(
        within(header).getByLabelText(
          'Weight unit: kg. Double-tap to use lb for this workout'
        )
      );
      expect(onSwitchUnit).toHaveBeenCalledWith('weight');
    });
  });

  describe('unit switch chip (#4049)', () => {
    it('shows a tappable weight chip in edit mode that asks to switch', () => {
      const onSwitchUnit = jest.fn();
      const { getByLabelText } = renderCard(true, {
        mode: 'edit',
        onSwitchUnit,
        unitSwitched: { weight: false, distance: false },
      });
      fireEvent.press(
        getByLabelText('Weight unit: kg. Double-tap to use lb for this workout')
      );
      expect(onSwitchUnit).toHaveBeenCalledWith('weight');
    });

    it('reads in lb when the form passes the switched unit and marks the chip', () => {
      const { getByLabelText, getByText } = renderCard(true, {
        mode: 'edit',
        weightUnit: 'lbs',
        onSwitchUnit: jest.fn(),
        unitSwitched: { weight: true, distance: false },
      });
      expect(
        getByLabelText('Weight unit: lb. Double-tap to use kg for this workout')
      ).toBeTruthy();
      expect(getByText('lb')).toBeTruthy();
    });

    it('renders no chip in view mode or without a switch handler', () => {
      const view = renderCard(true, {
        mode: 'view',
        onSwitchUnit: jest.fn(),
      });
      expect(view.queryByLabelText(/Weight unit:/)).toBeNull();
      view.unmount();
      const plain = renderCard(true, { mode: 'edit' });
      expect(plain.queryByLabelText(/Weight unit:/)).toBeNull();
    });

    it('does not write the weight preference to the live store from an edit card', () => {
      const store = jest.requireMock('../../src/stores/activeWorkoutStore')
        .__storeState as { setWeightUnit: jest.Mock };
      store.setWeightUnit.mockClear();
      renderCard(true, {
        mode: 'edit',
        weightUnit: 'lbs',
        onSwitchUnit: jest.fn(),
      });
      expect(store.setWeightUnit).not.toHaveBeenCalled();
    });
  });

  describe('column header per modality', () => {
    const withModality = (
      modality: string | null,
      category: string | null = 'Strength'
    ) =>
      makeExercise({
        exercise_snapshot: {
          ...makeExercise().exercise_snapshot!,
          category,
          modality,
        } as never,
      });

    it('shows kg and Reps for weight_reps', () => {
      const utils = renderCard(true, { exercise: withModality('weight_reps') });
      expect(utils.getByText('kg')).toBeTruthy();
      expect(utils.getByText('Reps')).toBeTruthy();
      expect(utils.queryByText('Sec')).toBeNull();
    });

    it('explains a bodyweight exercise with the body weight it counts', () => {
      mockUseBodyWeightKg.mockReturnValue(90.7 as never);
      const utils = renderCard(true, {
        exercise: withModality('bodyweight_reps'),
      });
      expect(utils.getByTestId('bodyweight-banner')).toBeTruthy();
      expect(utils.getByText(/counts your body weight \(/)).toBeTruthy();
      expect(utils.getByText(/minus sign for assistance/)).toBeTruthy();
      mockUseBodyWeightKg.mockReturnValue(null as never);
    });

    it('asks for a body weight when none is logged', () => {
      const utils = renderCard(true, {
        exercise: withModality('bodyweight_reps'),
      });
      expect(utils.getByText(/Log a body weight/)).toBeTruthy();
    });

    it('shows no bodyweight banner on a weighted exercise', () => {
      const utils = renderCard(true, { exercise: withModality('weight_reps') });
      expect(utils.queryByTestId('bodyweight-banner')).toBeNull();
    });

    it('drops the kg column for reps_only', () => {
      const utils = renderCard(true, { exercise: withModality('reps_only') });
      expect(utils.queryByText('kg')).toBeNull();
      expect(utils.getByText('Reps')).toBeTruthy();
    });

    it('shows a single Sec column for duration', () => {
      const utils = renderCard(true, { exercise: withModality('duration') });
      expect(utils.getByText('Sec')).toBeTruthy();
      expect(utils.queryByText('kg')).toBeNull();
      expect(utils.queryByText('Reps')).toBeNull();
    });

    it('renders the Duration+Distance form for a ≤1-set cardio exercise', () => {
      const utils = renderCard(true, {
        exercise: withModality('duration_distance'),
      });
      expect(utils.queryByText('Sec')).toBeNull();
      expect(utils.getByText('Duration (m:ss)')).toBeTruthy();
      expect(utils.getByText('Distance (km)')).toBeTruthy();
      expect(utils.queryByLabelText('Add set to Bench Press')).toBeNull();
    });

    it('labels the distance input in miles when that is the display unit', () => {
      const utils = renderCard(true, {
        exercise: withModality('duration_distance'),
        distanceUnit: 'miles',
      });
      expect(utils.getByText('Distance (mi)')).toBeTruthy();
    });

    it('falls back to the Sec table for multi-set cardio (no rows hidden)', () => {
      const base = withModality('duration_distance');
      const utils = renderCard(true, {
        exercise: {
          ...base,
          sets: [base.sets[0], { ...base.sets[0], id: 102, set_number: 2 }],
        },
      });
      expect(utils.getByText('Sec')).toBeTruthy();
      expect(utils.queryByText('Duration (m:ss)')).toBeNull();
      expect(utils.queryByText('Km')).toBeNull();
    });

    it('adds a distance column to the live multi-set cardio table', () => {
      const base = withModality('duration_distance');
      const utils = renderCard(true, {
        exercise: {
          ...base,
          sets: [base.sets[0], { ...base.sets[0], id: 102, set_number: 2 }],
        },
      });
      expect(utils.getByText('Sec')).toBeTruthy();
      expect(utils.getByText('km')).toBeTruthy();
    });

    it('keeps the live plain duration table without a distance column', () => {
      const utils = renderCard(true, { exercise: withModality('duration') });
      expect(utils.queryByText('km')).toBeNull();
    });

    it('adds a distance column to the view-mode cardio table', () => {
      const base = withModality('duration_distance');
      const utils = renderCard(true, {
        mode: 'view',
        exercise: {
          ...base,
          sets: [base.sets[0], { ...base.sets[0], id: 102, set_number: 2 }],
        },
      });
      expect(utils.getByText('km')).toBeTruthy();
    });

    it('labels the view-mode distance column Mi and forwards the unit to rows', () => {
      const base = withModality('duration_distance');
      const utils = renderCard(true, {
        mode: 'view',
        distanceUnit: 'miles',
        exercise: {
          ...base,
          sets: [base.sets[0], { ...base.sets[0], id: 102, set_number: 2 }],
        },
      });
      expect(utils.getByText('mi')).toBeTruthy();
      expect(utils.getByTestId('set-row-101').props.distanceUnit).toBe('miles');
    });

    it('omits the distance column on plain duration view tables', () => {
      const utils = renderCard(true, {
        mode: 'view',
        exercise: withModality('duration'),
      });
      expect(utils.getByText('Sec')).toBeTruthy();
      expect(utils.queryByText('Km')).toBeNull();
    });

    it('keeps the Sec table for cardio when the form is disabled (preset surfaces)', () => {
      const utils = renderCard(true, {
        exercise: withModality('duration_distance'),
        cardioFormEnabled: false,
      });
      expect(utils.getByText('Sec')).toBeTruthy();
      expect(utils.queryByText('Duration (m:ss)')).toBeNull();
    });

    it('derives from the snapshot category when modality is absent (old server)', () => {
      const utils = renderCard(true, {
        exercise: withModality(null, 'Cardio'),
      });
      expect(utils.getByText('Duration (m:ss)')).toBeTruthy();
    });

    it('reports cardio form focus through onActivateSet with translated keys', () => {
      const onActivateSet = jest.fn();
      const utils = renderCard(true, {
        exercise: withModality('duration_distance'),
        onActivateSet,
        setRenderKeys: { '101': 'rk-101' },
      });
      fireEvent(
        utils.getByLabelText('Duration in minutes and seconds for Bench Press'),
        'focus'
      );
      expect(onActivateSet).toHaveBeenCalledWith('rk-101', 'duration');
      fireEvent(
        utils.getByLabelText('Distance in km for Bench Press'),
        'focus'
      );
      expect(onActivateSet).toHaveBeenCalledWith('rk-101', 'distance');
    });

    it('shows the summed duration on a collapsed duration exercise', () => {
      const base = withModality('duration');
      const holdSet = base.sets[0];
      const utils = renderCard(false, {
        mode: 'view',
        exercise: {
          ...base,
          sets: [
            { ...holdSet, weight: null, reps: null, duration: 45 },
            // Legacy isometric row: seconds live in reps (pre-duration data).
            {
              ...holdSet,
              id: 102,
              set_number: 2,
              weight: null,
              reps: 30,
              duration: null,
            },
          ],
        },
      });
      expect(utils.getByText('2 sets · 1:15')).toBeTruthy();
    });

    it('clamps the metric column to RPE on duration-like tables and reports it', () => {
      const utils = renderCard(true, {
        exercise: withModality('duration'),
        metricColumn: 'volume',
      });
      expect(utils.getByText('RPE')).toBeTruthy();
      expect(utils.queryByText('Vol')).toBeNull();

      fireEvent.press(utils.getByLabelText('Change metric column'));
      expect(utils.callbacks.onPressMetricHeader).toHaveBeenCalledWith(
        expect.anything(),
        true
      );
    });

    it('clamps the metric column to RPE on reps_only tables and reports it', () => {
      const utils = renderCard(true, {
        exercise: withModality('reps_only'),
        metricColumn: 'volume',
      });
      expect(utils.getByText('RPE')).toBeTruthy();
      expect(utils.queryByText('Vol')).toBeNull();

      fireEvent.press(utils.getByLabelText('Change metric column'));
      expect(utils.callbacks.onPressMetricHeader).toHaveBeenCalledWith(
        expect.anything(),
        true
      );
    });

    it('leaves the metric column alone on weight tables', () => {
      const utils = renderCard(true, {
        exercise: withModality('weight_reps'),
        metricColumn: 'volume',
      });
      expect(utils.getByText('Vol')).toBeTruthy();

      fireEvent.press(utils.getByLabelText('Change metric column'));
      expect(utils.callbacks.onPressMetricHeader).toHaveBeenCalledWith(
        expect.anything(),
        false
      );
    });
  });

  it('renders the overflow trigger when expanded and fires onPressOverflow', () => {
    const { getByLabelText, callbacks } = renderCard(true);

    fireEvent.press(getByLabelText('More options for Bench Press'));

    expect(callbacks.onPressOverflow).toHaveBeenCalledTimes(1);
    expect(callbacks.onPressOverflow).toHaveBeenCalledWith('ex-uuid-1');
  });

  it('offers no overflow trigger while collapsed (expand first)', () => {
    const { queryByLabelText } = renderCard(false);
    expect(queryByLabelText('More options for Bench Press')).toBeNull();
  });

  it('extends the collapsed expand target through the row padding on both sides', () => {
    // The 16px chevron sits flush against the row's px-2 (8px) right padding;
    // without right slop, taps aimed at the icon land in dead margin and the
    // row never expands. Left slop covers the gap-3 strip next to the thumb.
    const { getByLabelText } = renderCard(false);
    const { hitSlop } = getByLabelText('Expand Bench Press').props;
    expect(hitSlop.right).toBeGreaterThanOrEqual(8);
    expect(hitSlop.left).toBeGreaterThanOrEqual(12);
  });

  it('numbers only working sets; warmup/drop/failure rows repeat the previous number (they render letters)', () => {
    const base = makeExercise().sets[0];
    const utils = renderCard(true, {
      exercise: makeExercise({
        sets: [
          { ...base, id: 101, set_number: 1, set_type: 'warmup' },
          { ...base, id: 102, set_number: 2, set_type: 'normal' },
          { ...base, id: 103, set_number: 3, set_type: 'drop' },
          { ...base, id: 104, set_number: 4, set_type: 'failure' },
          { ...base, id: 105, set_number: 5, set_type: 'normal' },
        ],
      }),
    });
    const numberOf = (id: number) =>
      utils.getByTestId(`set-row-${id}`).props.displayNumber;
    expect(numberOf(102)).toBe(1);
    expect(numberOf(103)).toBe(1);
    expect(numberOf(104)).toBe(1);
    expect(numberOf(105)).toBe(2);
  });

  it('keeps the thumbnail image mounted across expand/collapse (no reload flash)', () => {
    mockSafeImage.__resetMountCount();
    const callbacks = {
      onToggleExpanded: jest.fn(),
      onPressMetricHeader: jest.fn(),
    };
    const element = (expanded: boolean) => (
      <ActiveWorkoutExerciseCard
        exercise={makeExercise()}
        expanded={expanded}
        completedSetIds={{}}
        activeSetId="101"
        metricColumn="rpe"
        weightUnit="kg"
        getImageSource={() => null}
        onPressThumb={jest.fn()}
        {...callbacks}
      />
    );
    const { rerender } = render(element(false));
    expect(mockSafeImage.__getMountCount()).toBe(1);

    // Collapsed and expanded share an identical root → header → thumb prefix,
    // so React reconciles the image in place rather than remounting it.
    rerender(element(true));
    rerender(element(false));
    expect(mockSafeImage.__getMountCount()).toBe(1);
  });

  describe('long-press menu (live)', () => {
    it('opens the overflow menu from a collapsed row long-press', () => {
      const { getByLabelText, callbacks } = renderCard(false);
      fireEvent(getByLabelText('Expand Bench Press'), 'longPress');
      expect(callbacks.onPressOverflow).toHaveBeenCalledWith('ex-uuid-1');
    });

    it('opens the overflow menu from an expanded name long-press', () => {
      const { getAllByLabelText, callbacks } = renderCard(true);
      fireEvent(getAllByLabelText('Collapse Bench Press')[0], 'longPress');
      expect(callbacks.onPressOverflow).toHaveBeenCalledWith('ex-uuid-1');
    });

    it('does not wire long-press in edit mode (screen-scoped to live)', () => {
      const { getByLabelText } = renderCard(false, { mode: 'edit' });
      expect(
        getByLabelText('Expand Bench Press').props.onLongPress
      ).toBeUndefined();
    });
  });

  describe('view mode', () => {
    it('hides the overflow trigger and the Add set button', () => {
      const { queryByLabelText } = renderCard(true, { mode: 'view' });
      expect(queryByLabelText('More options for Bench Press')).toBeNull();
      expect(queryByLabelText('Add set to Bench Press')).toBeNull();
    });

    it('keeps the metric header pressable and reports its anchor', () => {
      const { getByLabelText, callbacks } = renderCard(true, { mode: 'view' });

      fireEvent.press(getByLabelText('Change metric column'));

      expect(callbacks.onPressMetricHeader).toHaveBeenCalledWith(
        expect.objectContaining({
          x: expect.any(Number),
          y: expect.any(Number),
          width: expect.any(Number),
          height: expect.any(Number),
        }),
        false
      );
    });

    it('renders the rest chip read-only so it cannot open the rest sheet', () => {
      const { getByLabelText, callbacks } = renderCard(true, { mode: 'view' });
      // The read-only chip shows just the duration; "Rest" lives in the
      // accessible name.
      fireEvent.press(getByLabelText('Rest 1:30'));
      expect(callbacks.onPressRestChip).not.toHaveBeenCalled();
    });

    it('shows the measured rests next to the planned rest (#2840)', () => {
      const { getByText, getByLabelText } = renderCard(true, {
        mode: 'view',
        measuredRests: [185, 130],
      });
      expect(getByText('Rest 1:30 · actual 2:10-3:05')).toBeTruthy();
      expect(getByLabelText('Rest 1:30 · actual 2:10-3:05')).toBeTruthy();
    });

    it('shows one measured rest without a range, 0 included (#2840)', () => {
      const { getByText } = renderCard(true, {
        mode: 'view',
        measuredRests: [0],
      });
      expect(getByText('Rest 1:30 · actual 0s')).toBeTruthy();
    });

    it('keeps the planned rest alone without a measured one (#2840)', () => {
      const { getByText } = renderCard(true, {
        mode: 'view',
        measuredRests: [],
      });
      expect(getByText('Rest 1:30')).toBeTruthy();
    });

    it('hides the rest chip entirely with showRestChip={false}', () => {
      const { queryByLabelText } = renderCard(true, {
        mode: 'view',
        showRestChip: false,
      });
      expect(queryByLabelText('Rest 1:30')).toBeNull();
    });

    it('shows read-only calories, hidden in live mode', () => {
      const view = renderCard(true, { mode: 'view' });
      expect(view.getByText('150 kcal')).toBeTruthy();
      expect(
        view.queryByLabelText('Edit kcalories burned for Bench Press')
      ).toBeNull();

      const live = renderCard(true, { mode: 'live' });
      expect(live.queryByText('150 kcal')).toBeNull();
    });

    it('shows heart rate with the max in parentheses, view mode only', () => {
      const exercise = makeExercise({
        avg_heart_rate: 142,
        max_heart_rate: 168,
      });
      const view = renderCard(true, { mode: 'view', exercise });
      expect(view.getByText('142 (168) bpm')).toBeTruthy();

      // Live mode never shows the saved average: it is only final once the
      // workout is, and until then the chip shows the watch's live reading.
      const live = renderCard(true, { mode: 'live', exercise });
      expect(live.queryByText('142 (168) bpm')).toBeNull();
    });

    it('shows the live reading from the watch while the workout runs', () => {
      mockUseLiveHeartRate.mockImplementation((entryId) =>
        entryId === 'ex-uuid-1' ? 137 : null
      );
      try {
        const live = renderCard(true, { mode: 'live' });
        expect(live.getByText('137 bpm · Watch')).toBeTruthy();
        expect(
          live.getByLabelText('Current heart rate for Bench Press')
        ).toBeTruthy();

        // View mode asks for no live reading and keeps the saved figures.
        mockUseLiveHeartRate.mockClear();
        renderCard(true, { mode: 'view' });
        expect(mockUseLiveHeartRate).toHaveBeenCalledWith(null);
      } finally {
        mockUseLiveHeartRate.mockImplementation(() => null);
      }
    });

    it('labels a live reading the phone measured as coming from headphones', () => {
      mockUseLiveHeartRate.mockImplementation((entryId) =>
        entryId === 'ex-uuid-1' ? 118 : null
      );
      mockLiveReadingSource.mockReturnValue('phone');
      try {
        const live = renderCard(true, { mode: 'live' });
        expect(live.getByText('118 bpm · Headphones')).toBeTruthy();
      } finally {
        mockUseLiveHeartRate.mockImplementation(() => null);
        mockLiveReadingSource.mockReturnValue(undefined);
      }
    });

    it('says where a saved heart rate came from, and says nothing when unknown', () => {
      const watch = renderCard(true, {
        mode: 'view',
        exercise: makeExercise({
          avg_heart_rate: 140,
          max_heart_rate: 140,
          hr_source: 'watch',
        }),
      });
      expect(watch.getByText('140 bpm · Watch')).toBeTruthy();

      const headphones = renderCard(true, {
        mode: 'view',
        exercise: makeExercise({
          avg_heart_rate: 131,
          max_heart_rate: 131,
          hr_source: 'headphones',
        }),
      });
      expect(headphones.getByText('131 bpm · Headphones')).toBeTruthy();

      const unknown = renderCard(true, {
        mode: 'view',
        exercise: makeExercise({ avg_heart_rate: 120, max_heart_rate: 120 }),
      });
      expect(unknown.getByText('120 bpm')).toBeTruthy();
    });

    it('colors the live reading by the heart rate zone, never the saved average', () => {
      mockUseLiveHeartRate.mockImplementation((entryId) =>
        entryId === 'ex-uuid-1' ? 137 : null
      );
      mockUseHeartRateZoneColor.mockImplementation((bpm) =>
        bpm != null ? '#22c55e' : null
      );
      try {
        const live = renderCard(true, { mode: 'live' });
        const text = live.getByText('137 bpm · Watch');
        expect(StyleSheet.flatten(text.props.style).color).toBe('#22c55e');

        const view = renderCard(true, {
          mode: 'view',
          exercise: makeExercise({ avg_heart_rate: 140, max_heart_rate: 140 }),
        });
        expect(
          StyleSheet.flatten(view.getByText('140 bpm').props.style).color
        ).toBeUndefined();
      } finally {
        mockUseLiveHeartRate.mockImplementation(() => null);
        mockUseHeartRateZoneColor.mockImplementation(() => null);
      }
    });

    it('shows a lone figure when max matches the average', () => {
      const view = renderCard(true, {
        mode: 'view',
        exercise: makeExercise({ avg_heart_rate: 140, max_heart_rate: 140 }),
      });
      expect(view.getByText('140 bpm')).toBeTruthy();
    });

    it('shows no heart rate chip when the entry carries none', () => {
      const view = renderCard(true, { mode: 'view' });
      expect(view.queryByText(/bpm/)).toBeNull();
    });

    it('skips the exercise stats fetch', () => {
      renderCard(true, { mode: 'view' });
      expect(mockUseExerciseStats).toHaveBeenCalledWith(
        null,
        undefined,
        undefined
      );
    });

    it('never labels a collapsed exercise as planned', () => {
      const { getByText, queryByText } = renderCard(false, {
        mode: 'view',
        completedSetIds: {},
      });
      expect(queryByText('1 sets planned')).toBeNull();
      expect(getByText('1 sets · 600 kg')).toBeTruthy();
    });

    it('drives done/upcoming row states from completedSetIds and marks rows read-only', () => {
      const exercise = makeExercise({
        sets: [
          ...makeExercise().sets,
          {
            id: 102,
            set_number: 2,
            set_type: 'normal',
            reps: 8,
            weight: 60,
            duration: null,
            rest_time: 90,
            notes: null,
            rpe: null,
            completed_at: '2026-07-06T10:00:00.000Z',
          },
        ],
      });
      const { getByTestId } = renderCard(true, {
        mode: 'view',
        exercise,
        activeSetId: null,
        completedSetIds: { '102': Date.parse('2026-07-06T10:00:00.000Z') },
      });

      expect(getByTestId('set-row-101').props.accessibilityLabel).toBe(
        'row 101 upcoming read-only'
      );
      expect(getByTestId('set-row-102').props.accessibilityLabel).toBe(
        'row 102 done read-only'
      );
    });
  });

  describe('edit mode', () => {
    it('derives the current row from activeSetId', () => {
      const { getByTestId } = renderCard(true, {
        mode: 'edit',
        activeSetId: '101',
      });
      expect(getByTestId('set-row-101').props.accessibilityLabel).toBe(
        'row 101 current'
      );
    });

    it('never marks rows done — completed sets stay editable with a badge', () => {
      const { getByTestId } = renderCard(true, {
        mode: 'edit',
        activeSetId: null,
        completedSetIds: { '101': Date.parse('2026-07-06T10:00:00.000Z') },
      });
      expect(getByTestId('set-row-101').props.accessibilityLabel).toBe(
        'row 101 upcoming badged'
      );
    });

    it('threads nextSetId and entryId to the rows', () => {
      const exercise = makeExercise({
        sets: [
          ...makeExercise().sets,
          { ...makeExercise().sets[0], id: 102, set_number: 2 },
        ],
      });
      const { getByTestId } = renderCard(true, { mode: 'edit', exercise });
      expect(getByTestId('set-row-101').props.accessibilityHint).toBe(
        'next:102 entry:ex-uuid-1'
      );
      expect(getByTestId('set-row-102').props.accessibilityHint).toBe(
        'next:none entry:ex-uuid-1'
      );
    });

    it('hides the progression editor on forms that cannot save it', () => {
      const { queryByLabelText } = renderCard(true, { mode: 'edit' });
      expect(queryByLabelText('Toggle progression settings')).toBeNull();
    });

    it('commits the per-set ramp in kg, signed by direction', () => {
      const onUpdateProgression = jest.fn();
      const { getByLabelText, getByText } = renderCard(true, {
        mode: 'edit',
        weightUnit: 'lbs',
        onUpdateProgression,
      });
      fireEvent.press(getByLabelText('Toggle progression settings'));
      fireEvent.changeText(getByLabelText('Weight added per set (lbs)'), '10');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        rampIncrement: expect.closeTo(4.5359, 3),
      });

      fireEvent.press(getByText('Down'));
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        rampIncrement: expect.closeTo(-4.5359, 3),
      });

      fireEvent.changeText(getByLabelText('Weight added per set (lbs)'), '');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        rampIncrement: null,
      });
    });

    it('re-stores the typed increment when the mode changes its meaning', () => {
      const onUpdateProgression = jest.fn();
      const { getByLabelText, getByText, getByPlaceholderText } = renderCard(
        true,
        { mode: 'edit', weightUnit: 'lbs', onUpdateProgression }
      );
      fireEvent.press(getByLabelText('Toggle progression settings'));
      // Rep Goal: 5 lb stores as kg.
      fireEvent.changeText(getByPlaceholderText('5'), '5');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        incrementValue: expect.closeTo(2.268, 3),
      });
      // Step-Load counts reps: the same "5" is now 5 reps, not 2.27.
      fireEvent.press(getByText('Step-Load'));
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        incrementValue: 5,
      });
    });

    it('commits failure handling and AMRAP bonus settings (#3834)', () => {
      const onUpdateProgression = jest.fn();
      const { getByLabelText } = renderCard(true, {
        mode: 'edit',
        onUpdateProgression,
        exercise: { ...makeExercise(), amrap_bonus_reps: 10 },
      });
      fireEvent.press(getByLabelText('Toggle progression settings'));
      fireEvent.changeText(getByLabelText('Misses before deload'), '1');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        failuresAllowed: 1,
      });
      fireEvent.changeText(getByLabelText('Deload %'), '12,5');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        deloadPercent: 12.5,
      });
      // Held within what the server takes; empty switches it off.
      fireEvent.changeText(getByLabelText('Misses before deload'), '9');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        failuresAllowed: 5,
      });
      // On leaving the field it shows the value that will be saved.
      fireEvent(getByLabelText('Misses before deload'), 'blur');
      expect(getByLabelText('Misses before deload').props.value).toBe('5');
      fireEvent.changeText(getByLabelText('Misses before deload'), '');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        failuresAllowed: null,
      });
      expect(getByLabelText('AMRAP bonus at reps').props.value).toBe('10');
      fireEvent.changeText(getByLabelText('Increment multiple'), '3');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        amrapBonusMultiplier: 3,
      });
    });

    it('offers failure handling for weight progression only', () => {
      const { getByLabelText, getByText, queryByLabelText } = renderCard(true, {
        mode: 'edit',
        onUpdateProgression: jest.fn(),
      });
      fireEvent.press(getByLabelText('Toggle progression settings'));
      expect(getByLabelText('Misses before deload')).toBeTruthy();
      fireEvent.press(getByText('Step-Load'));
      expect(queryByLabelText('Misses before deload')).toBeNull();
      expect(queryByLabelText('AMRAP bonus at reps')).toBeNull();
    });

    it('switches to double progression with a weight increment', () => {
      const onUpdateProgression = jest.fn();
      const { getByLabelText, getByText, queryByLabelText } = renderCard(true, {
        mode: 'edit',
        weightUnit: 'lbs',
        onUpdateProgression,
        exercise: {
          ...makeExercise(),
          progression_mode: 'step_load',
          increment_type: 'reps',
          increment_value: 2,
        },
      });
      fireEvent.press(getByLabelText('Toggle progression settings'));
      expect(queryByLabelText('Rep step / session')).toBeNull();

      fireEvent.press(getByText('Double'));
      expect(onUpdateProgression).toHaveBeenCalledWith('ex-uuid-1', {
        progressionMode: 'double_progression',
        incrementType: 'weight',
      });
      // The typed "2" now means pounds, stored as kg.
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        incrementValue: expect.closeTo(0.907, 3),
      });
      // Deloads use the same settings, with their own rule for a miss.
      expect(getByLabelText('Misses before deload')).toBeTruthy();
      expect(getByText(/^Missed: a set below the bottom/)).toBeTruthy();
      expect(
        getByText(
          'Reps go up at most to the top of the range. RPE and RIR are saved for your reports but do not change these suggestions.'
        )
      ).toBeTruthy();
    });

    it('stores the weight type with a double progression increment saved as reps', () => {
      const onUpdateProgression = jest.fn();
      const { getByLabelText, getByPlaceholderText } = renderCard(true, {
        mode: 'edit',
        weightUnit: 'kg',
        onUpdateProgression,
        exercise: {
          ...makeExercise(),
          progression_mode: 'double_progression',
          increment_type: 'reps',
          increment_value: 2,
          rep_goal: 12,
        },
      });
      fireEvent.press(getByLabelText('Toggle progression settings'));
      // Kilograms: the increment's 2.5 placeholder is unique (Deload % shows 5).
      fireEvent.changeText(getByPlaceholderText('2.5'), '5');
      // The type goes with it, or the server reads the weight as reps.
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        incrementType: 'weight',
        incrementValue: 5,
      });
    });

    it('starts from the default range when switching from a total rep goal', () => {
      const onUpdateProgression = jest.fn();
      const { getByLabelText, getByText } = renderCard(true, {
        mode: 'edit',
        onUpdateProgression,
        exercise: {
          ...makeExercise(),
          progression_mode: 'rep_goal',
          increment_type: 'weight',
          rep_goal: 24,
        },
      });
      fireEvent.press(getByLabelText('Toggle progression settings'));
      fireEvent.press(getByText('Double'));
      expect(onUpdateProgression).toHaveBeenCalledWith('ex-uuid-1', {
        repGoal: null,
        repRangeMin: null,
      });
      expect(getByLabelText('Top of the range').props.value).toBe('');
    });

    it('holds a kept fixed target of 1 at 2 when switching to Double', () => {
      const onUpdateProgression = jest.fn();
      const { getByLabelText, getByText } = renderCard(true, {
        mode: 'edit',
        onUpdateProgression,
        exercise: {
          ...makeExercise(),
          progression_mode: 'fixed',
          increment_type: 'weight',
          rep_goal: 1,
        },
      });
      fireEvent.press(getByLabelText('Toggle progression settings'));
      fireEvent.press(getByText('Double'));
      expect(onUpdateProgression).toHaveBeenCalledWith('ex-uuid-1', {
        repGoal: 2,
      });
      expect(getByLabelText('Top of the range').props.value).toBe('2');
    });

    it('commits the rep range and rep step of a double progression', () => {
      const onUpdateProgression = jest.fn();
      const { getByLabelText } = renderCard(true, {
        mode: 'edit',
        onUpdateProgression,
        exercise: {
          ...makeExercise(),
          progression_mode: 'double_progression',
          increment_type: 'weight',
          rep_goal: 12,
          rep_range_min: 8,
        },
      });
      fireEvent.press(getByLabelText('Toggle progression settings'));
      expect(getByLabelText('Bottom of the range').props.value).toBe('8');
      expect(getByLabelText('Top of the range').props.value).toBe('12');

      fireEvent.changeText(getByLabelText('Bottom of the range'), '6');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        repRangeMin: 6,
      });
      fireEvent.changeText(getByLabelText('Top of the range'), '15');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        repGoal: 15,
      });
      // The bottom stays at least one rep under the top.
      fireEvent.changeText(getByLabelText('Bottom of the range'), '20');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        repRangeMin: 14,
      });
      fireEvent(getByLabelText('Bottom of the range'), 'blur');
      expect(getByLabelText('Bottom of the range').props.value).toBe('14');
      fireEvent.changeText(getByLabelText('Top of the range'), '7');
      fireEvent(getByLabelText('Top of the range'), 'blur');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        repRangeMin: 6,
      });
      expect(getByLabelText('Bottom of the range').props.value).toBe('6');
      // A top with no room for a range is held at 2, the bottom under it.
      fireEvent.changeText(getByLabelText('Top of the range'), '1');
      fireEvent(getByLabelText('Top of the range'), 'blur');
      expect(onUpdateProgression).toHaveBeenCalledWith('ex-uuid-1', {
        repGoal: 2,
      });
      expect(getByLabelText('Top of the range').props.value).toBe('2');
      expect(getByLabelText('Bottom of the range').props.value).toBe('1');
      fireEvent.changeText(getByLabelText('Rep step / session'), '2');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        repStep: 2,
      });
      // Held within what the server takes; empty means the default of 1.
      fireEvent.changeText(getByLabelText('Rep step / session'), '20');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        repStep: 10,
      });
      fireEvent.changeText(getByLabelText('Rep step / session'), '');
      expect(onUpdateProgression).toHaveBeenLastCalledWith('ex-uuid-1', {
        repStep: null,
      });
    });

    describe('equipment', () => {
      const rack = {
        id: 'rack-1',
        kind: 'fixed_weight' as const,
        name: 'Dumbbells rack 1',
        label: null,
        brand: null,
        notes: null,
        plate_loaded: false,
        base_weight_kg: null,
        weight_horns: 2,
        weight_stack: {
          unit: 'kg' as const,
          ranges: [{ from: 7.5, step: 2.5, to: 50 }],
          add_ons: [],
        },
      };

      it('replaces own text with the fixed weights picked, weights included', () => {
        const onUpdateProgression = jest.fn();
        const { getByLabelText } = renderCard(true, {
          mode: 'edit',
          onUpdateProgression,
          exercise: { ...makeExercise(), equipment_brand: 'Red band' },
          machines: [rack as unknown as GymMachineResponse],
        });
        fireEvent.press(getByLabelText('Dumbbells rack 1'));
        expect(onUpdateProgression).toHaveBeenCalledWith('ex-uuid-1', {
          equipmentBrand: null,
          machineId: 'rack-1',
          machine: rack,
        });
      });

      it('replaces a machine with typed text', () => {
        const onUpdateProgression = jest.fn();
        const { getByLabelText } = renderCard(true, {
          mode: 'edit',
          onUpdateProgression,
          exercise: { ...makeExercise(), machine_id: 'rack-1', machine: rack },
          machines: [rack as unknown as GymMachineResponse],
        });
        fireEvent.changeText(
          getByLabelText('Search or type your own'),
          'Red band'
        );
        fireEvent.press(getByLabelText('Use "Red band"'));
        expect(onUpdateProgression).toHaveBeenCalledWith('ex-uuid-1', {
          equipmentBrand: 'Red band',
          machineId: null,
          machine: null,
        });
      });

      it('names the linked entry while the list is still loading', () => {
        const { queryByText, getByLabelText } = renderCard(true, {
          mode: 'edit',
          onUpdateProgression: jest.fn(),
          exercise: { ...makeExercise(), machine_id: 'rack-1', machine: rack },
        });
        expect(queryByText('Select an option')).toBeNull();
        expect(
          getByLabelText('Dumbbells rack 1').props.accessibilityState
        ).toMatchObject({ selected: true });
      });
    });

    it("shows a stored kg ramp in the lifter's unit", () => {
      const { getByLabelText } = renderCard(true, {
        mode: 'edit',
        weightUnit: 'lbs',
        onUpdateProgression: jest.fn(),
        exercise: { ...makeExercise(), ramp_increment: 4.54 },
      });
      fireEvent.press(getByLabelText('Toggle progression settings'));
      expect(getByLabelText('Weight added per set (lbs)').props.value).toBe(
        '10'
      );
    });

    it('keeps the overflow menu and Add set visible', () => {
      const { getByLabelText, callbacks } = renderCard(true, { mode: 'edit' });
      expect(getByLabelText('More options for Bench Press')).toBeTruthy();
      fireEvent.press(getByLabelText('Add set to Bench Press'));
      expect(callbacks.onAddSet).toHaveBeenCalledWith('ex-uuid-1');
    });

    it('fetches exercise stats so "Last time" works for drafts', () => {
      renderCard(true, { mode: 'edit' });
      expect(mockUseExerciseStats).toHaveBeenCalledWith(
        'ex-1',
        undefined,
        undefined
      );
    });

    describe('calories chip', () => {
      it('renders a tappable chip that swaps to a focused input on press', () => {
        const onChangeCalories = jest.fn();
        const { getByText, getByLabelText, queryByLabelText } = renderCard(
          true,
          {
            mode: 'edit',
            onChangeCalories,
            exercise: { ...makeExercise(), editCaloriesText: '150' },
          }
        );

        expect(getByText('150 kcal')).toBeTruthy();
        expect(queryByLabelText('Calories burned for Bench Press')).toBeNull();

        fireEvent.press(getByLabelText('Edit calories burned for Bench Press'));
        const input = getByLabelText('Calories burned for Bench Press');
        fireEvent.changeText(input, '200');
        expect(onChangeCalories).toHaveBeenCalledWith('ex-uuid-1', '200');
      });

      it('shows a dash placeholder chip when the draft has no calories', () => {
        const { getByText } = renderCard(true, {
          mode: 'edit',
          onChangeCalories: jest.fn(),
          exercise: { ...makeExercise(), editCaloriesText: '' },
        });
        expect(getByText('– kcal')).toBeTruthy();
      });

      it('is absent without an onChangeCalories handler', () => {
        const { queryByLabelText } = renderCard(true, { mode: 'edit' });
        expect(
          queryByLabelText('Edit kcalories burned for Bench Press')
        ).toBeNull();
      });
    });

    it('never labels a collapsed draft as planned', () => {
      const { getByText, queryByText } = renderCard(false, { mode: 'edit' });
      expect(queryByText('1 sets planned')).toBeNull();
      expect(getByText('1 sets · 600 kg')).toBeTruthy();
    });

    describe('prefill', () => {
      const lastSet = {
        entryDate: '2026-07-01',
        weight: 90,
        reps: 5,
        setNumber: 1,
      };
      const emptyFirstSet = () =>
        makeExercise({
          sets: [{ ...makeExercise().sets[0], weight: null, reps: null }],
        });

      beforeEach(() => {
        mockUseExerciseStats.mockReturnValue({
          data: { lastSet, bestSet: null },
        });
      });

      afterEach(() => {
        mockUseExerciseStats.mockReturnValue({ data: null });
      });

      it('commits last-time values once for an empty first set', () => {
        const { callbacks, rerender } = renderCard(true, {
          mode: 'edit',
          exercise: emptyFirstSet(),
          eligibleForPrefill: true,
        });
        expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          weight: 90,
          reps: 5,
        });

        rerender(
          <ActiveWorkoutExerciseCard
            exercise={emptyFirstSet()}
            expanded
            completedSetIds={{}}
            activeSetId={null}
            metricColumn="rpe"
            weightUnit="kg"
            getImageSource={() => null}
            mode="edit"
            eligibleForPrefill
            onToggleExpanded={callbacks.onToggleExpanded}
            onPressMetricHeader={callbacks.onPressMetricHeader}
            onCommitField={callbacks.onCommitField}
          />
        );
        expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
      });

      it('fills weight and reps independently — typed fields are not clobbered', () => {
        const exercise = makeExercise({
          sets: [{ ...makeExercise().sets[0], weight: 80, reps: null }],
        });
        const { callbacks } = renderCard(true, {
          mode: 'edit',
          exercise,
          eligibleForPrefill: true,
        });
        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          reps: 5,
        });
      });

      it('a null last-time weight fills nothing for that field', () => {
        mockUseExerciseStats.mockReturnValue({
          data: { lastSet: { ...lastSet, weight: null }, bestSet: null },
        });
        const { callbacks } = renderCard(true, {
          mode: 'edit',
          exercise: emptyFirstSet(),
          eligibleForPrefill: true,
        });
        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          reps: 5,
        });
      });

      it('does not prefill without eligibility or outside edit mode', () => {
        const ineligible = renderCard(true, {
          mode: 'edit',
          exercise: emptyFirstSet(),
          eligibleForPrefill: false,
        });
        expect(ineligible.callbacks.onCommitField).not.toHaveBeenCalled();

        const live = renderCard(true, {
          exercise: emptyFirstSet(),
          eligibleForPrefill: true,
        });
        expect(live.callbacks.onCommitField).not.toHaveBeenCalled();
      });
    });
  });

  describe('PR surfaces (live mode)', () => {
    /** Bench Press with a single heavier working set (105kg × 5). */
    function heavierExercise() {
      return makeExercise({
        sets: [{ ...makeExercise().sets[0], id: 101, weight: 105, reps: 5 }],
      });
    }

    it('passes the session id as excludePresetEntryId to the stats query', () => {
      renderCard(true, { mode: 'live', excludePresetEntryId: 'session-1' });
      expect(mockUseExerciseStats).toHaveBeenCalledWith(
        'ex-1',
        'session-1',
        undefined
      );
    });

    it('passes sourcePresetId through to the stats query', () => {
      renderCard(true, { mode: 'live', sourcePresetId: 42 });
      expect(mockUseExerciseStats).toHaveBeenCalledWith('ex-1', undefined, 42);
    });

    it('marks the tap-focused row from focusedSetKey (distinct from the cursor)', () => {
      const { getByTestId } = renderCard(true, {
        mode: 'live',
        focusedSetKey: '101',
      });
      // Cursor (activeSetId) still drives 'current'; focus is an added flag.
      expect(getByTestId('set-row-101').props.accessibilityLabel).toBe(
        'row 101 current focused'
      );
    });

    it('marks no row focused when focusedSetKey is null', () => {
      const { getByTestId } = renderCard(true, {
        mode: 'live',
        focusedSetKey: null,
      });
      expect(getByTestId('set-row-101').props.accessibilityLabel).toBe(
        'row 101 current'
      );
    });

    it('translates the focus render key back to the churned server set id', () => {
      // A just-added set churned -1 → 101 on save; its birth key "-1" lives in
      // setRenderKeys and is what focus is keyed on. The row must still light up
      // even though its set id is now 101.
      const { getByTestId } = renderCard(true, {
        mode: 'live',
        focusedSetKey: '-1',
        setRenderKeys: { '101': '-1' },
      });
      expect(getByTestId('set-row-101').props.accessibilityLabel).toBe(
        'row 101 current focused'
      );
    });

    it('captures the PR baseline once from the resolved best set', () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_BEST);
      renderCard(true, { mode: 'live' });
      expect(mockCapturePrBaseline).toHaveBeenCalledTimes(1);
      expect(mockCapturePrBaseline).toHaveBeenCalledWith('ex-1', {
        weight: 100,
        reps: 5,
      });
    });

    it('captures a null baseline when the exercise has no history', () => {
      mockUseExerciseStats.mockReturnValue({
        data: { bestSet: null, lastSet: null },
      });
      renderCard(true, { mode: 'live' });
      expect(mockCapturePrBaseline).toHaveBeenCalledWith('ex-1', null);
    });

    it('renders the Best line from the historical best', () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_BEST);
      const { getByLabelText, getByTestId, getByText } = renderCard(true, {
        mode: 'live',
      });
      expect(getByTestId('icon-trophy-outline')).toBeTruthy();
      expect(getByText('100 × 5')).toBeTruthy();
      // The trophy icon replaces the "Best" label visually; the accessible
      // name keeps the word.
      expect(getByLabelText('Best 100 × 5')).toBeTruthy();
    });

    it('shows an unweighted bodyweight rep PR as +0', () => {
      mockUseExerciseStats.mockReturnValue({
        data: {
          bestSet: { weight: null, reps: 8, setNumber: 1 },
          lastSet: null,
        },
      });
      const exercise = makeExercise({
        exercise_snapshot: {
          ...makeExercise().exercise_snapshot!,
          modality: 'bodyweight_reps',
        } as never,
        sets: [{ ...makeExercise().sets[0], id: 101, weight: null, reps: 12 }],
      });
      const { getByText, queryByText } = renderCard(true, {
        mode: 'live',
        exercise,
        prSetIds: { '101': true },
      });
      expect(getByText('0 × 12')).toBeTruthy();
      expect(queryByText('0 × 8')).toBeNull();
    });

    it('keeps a null-weight best hidden for a weighted exercise', () => {
      mockUseExerciseStats.mockReturnValue({
        data: {
          bestSet: { weight: null, reps: 8, setNumber: 1 },
          lastSet: null,
        },
      });
      const { queryByTestId } = renderCard(true, { mode: 'live' });
      expect(queryByTestId('icon-trophy-outline')).toBeNull();
    });

    it('surfaces the stamped session record when a set earned a PR', () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_BEST);
      const { getByText, queryByText } = renderCard(true, {
        mode: 'live',
        exercise: heavierExercise(),
        prSetIds: { '101': true },
      });
      // The new record (105 × 5) replaces the historical best (100 × 5).
      expect(getByText('105 × 5')).toBeTruthy();
      expect(queryByText('100 × 5')).toBeNull();
    });

    it('skips the stats fetch in view mode without an exclusion id', () => {
      // Without the viewed session's id to exclude, Best could show the very
      // workout being viewed — the hook stays disabled instead.
      const { queryByTestId } = renderCard(true, { mode: 'view' });
      expect(mockUseExerciseStats).toHaveBeenCalledWith(
        null,
        undefined,
        undefined
      );
      expect(mockCapturePrBaseline).not.toHaveBeenCalled();
      expect(queryByTestId('icon-trophy-outline')).toBeNull();
    });

    it('renders the Best line in view mode when the viewed session is excluded', () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_BEST);
      const { getByTestId, getByText, queryByText } = renderCard(true, {
        mode: 'view',
        excludePresetEntryId: 'session-1',
      });
      expect(mockUseExerciseStats).toHaveBeenCalledWith(
        'ex-1',
        'session-1',
        undefined
      );
      expect(mockCapturePrBaseline).not.toHaveBeenCalled();
      expect(getByTestId('icon-trophy-outline')).toBeTruthy();
      expect(getByText('100 × 5')).toBeTruthy();
      // The PREV column stays live/edit-only.
      expect(queryByText('Prev')).toBeNull();
    });
  });

  describe('previous column', () => {
    const STATS_WITH_HISTORY = {
      data: {
        bestSet: null,
        lastSet: {
          entryDate: '2026-01-05',
          weight: 100,
          reps: 5,
          setNumber: 2,
        },
        recentSessions: [
          {
            entryDate: '2026-01-05',
            sets: [
              { setNumber: 1, setType: 'warmup', weight: 60, reps: 8 },
              { setNumber: 2, setType: null, weight: 100, reps: 5 },
            ],
          },
          {
            entryDate: '2026-01-03',
            sets: [{ setNumber: 1, setType: null, weight: 90, reps: 5 }],
          },
        ],
      },
    };
    /** Bench Press with three sets (ids 101–103) to exercise positional matching. */
    const threeSets = () =>
      makeExercise({
        sets: [
          ...makeExercise().sets,
          { ...makeExercise().sets[0], id: 102, set_number: 2 },
          { ...makeExercise().sets[0], id: 103, set_number: 3 },
        ],
      });
    const prevOf = (utils: ReturnType<typeof renderCard>, id: number) =>
      utils.getByTestId(`set-row-${id}`).props.accessibilityValue.text;

    it('shows the PREV header in live and edit modes but not view', () => {
      const live = renderCard(true, { mode: 'live' });
      expect(live.getByText('Prev')).toBeTruthy();

      const edit = renderCard(true, { mode: 'edit' });
      expect(edit.getByText('Prev')).toBeTruthy();

      const view = renderCard(true, { mode: 'view' });
      expect(view.queryByText('Prev')).toBeNull();
    });

    it("matches working rows to last time's working sets, skipping its warm-up, and dashes the overflow", () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_HISTORY);
      const utils = renderCard(true, { mode: 'live', exercise: threeSets() });

      // recentSessions[0] is one warm-up (60x8) and one working set (100x5).
      // The warm-up is not anyone's counterpart here: no row is a warm-up.
      expect(prevOf(utils, 101)).toBe('prev:100x5');
      expect(prevOf(utils, 102)).toBe('prev:dash');
      expect(prevOf(utils, 103)).toBe('prev:dash');
    });

    it("matches a warm-up row to last time's warm-up and working rows to its working sets", () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_HISTORY);
      const base = makeExercise();
      const utils = renderCard(true, {
        mode: 'live',
        exercise: makeExercise({
          sets: [
            { ...base.sets[0], id: 101, set_number: 1, set_type: 'warmup' },
            { ...base.sets[0], id: 102, set_number: 2 },
            { ...base.sets[0], id: 103, set_number: 3 },
          ],
        }),
      });

      expect(prevOf(utils, 101)).toBe('prev:60x8');
      expect(prevOf(utils, 102)).toBe('prev:100x5');
      expect(prevOf(utils, 103)).toBe('prev:dash');
    });

    it('keeps warm-ups added ahead of the working sets from taking their previous', () => {
      mockUseExerciseStats.mockReturnValue({
        data: {
          bestSet: null,
          lastSet: null,
          recentSessions: [
            {
              entryDate: '2026-01-05',
              sets: [
                { setNumber: 1, setType: null, weight: 70, reps: 14 },
                { setNumber: 2, setType: null, weight: 90, reps: 10 },
              ],
            },
          ],
        },
      });
      const base = makeExercise();
      const utils = renderCard(true, {
        mode: 'live',
        exercise: makeExercise({
          sets: [
            { ...base.sets[0], id: 101, set_number: 1, set_type: 'warmup' },
            { ...base.sets[0], id: 102, set_number: 2, set_type: 'warmup' },
            { ...base.sets[0], id: 103, set_number: 3 },
            { ...base.sets[0], id: 104, set_number: 4 },
          ],
        }),
      });

      expect(prevOf(utils, 101)).toBe('prev:dash');
      expect(prevOf(utils, 102)).toBe('prev:dash');
      expect(prevOf(utils, 103)).toBe('prev:70x14');
      expect(prevOf(utils, 104)).toBe('prev:90x10');
    });

    it('dashes every row against an old server without recentSessions', () => {
      mockUseExerciseStats.mockReturnValue({
        data: {
          bestSet: null,
          lastSet: {
            entryDate: '2026-01-05',
            weight: 100,
            reps: 5,
            setNumber: 2,
          },
        },
      });
      const utils = renderCard(true, { mode: 'live' });
      expect(prevOf(utils, 101)).toBe('prev:dash');
    });

    it('omits the column entirely in view mode even with history fetched', () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_HISTORY);
      const utils = renderCard(true, {
        mode: 'view',
        excludePresetEntryId: 'session-1',
      });
      expect(prevOf(utils, 101)).toBe('prev:hidden');
    });

    it('renders no Last stat line (superseded by the column)', () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_HISTORY);
      const { queryByText } = renderCard(true, { mode: 'live' });
      expect(queryByText('Last')).toBeNull();
    });

    it('feeds the column in edit mode with the edited session excluded', () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_HISTORY);
      const utils = renderCard(true, {
        mode: 'edit',
        excludePresetEntryId: 'session-9',
      });

      expect(mockUseExerciseStats).toHaveBeenCalledWith(
        'ex-1',
        'session-9',
        undefined
      );
      expect(prevOf(utils, 101)).toBe('prev:100x5');
    });

    it('captures the previous-session sets for adoption alongside the baseline', () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_HISTORY);
      renderCard(true, { mode: 'live' });
      expect(mockCapturePreviousSessionSets).toHaveBeenCalledWith(
        'ex-1',
        STATS_WITH_HISTORY.data.recentSessions[0].sets,
        STATS_WITH_HISTORY.data.recentSessions.slice(1).map((s) => s.sets)
      );
    });

    it("holds the capture until the preset's history scope has settled", () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_HISTORY);
      mockCapturePreviousSessionSets.mockClear();
      const { rerender, callbacks } = renderCard(true, {
        mode: 'live',
        historyScopeSettled: false,
      });
      expect(mockCapturePreviousSessionSets).not.toHaveBeenCalled();
      expect(mockCapturePrBaseline).not.toHaveBeenCalled();

      rerender(
        <ActiveWorkoutExerciseCard
          exercise={makeExercise()}
          expanded
          completedSetIds={{}}
          activeSetId="101"
          metricColumn="rpe"
          weightUnit="kg"
          getImageSource={() => null}
          {...callbacks}
          mode="live"
          historyScopeSettled
        />
      );
      expect(mockCapturePreviousSessionSets).toHaveBeenCalledWith(
        'ex-1',
        STATS_WITH_HISTORY.data.recentSessions[0].sets,
        STATS_WITH_HISTORY.data.recentSessions.slice(1).map((s) => s.sets)
      );
    });

    it('captures an empty history so no-history exercises still mark captured', () => {
      mockUseExerciseStats.mockReturnValue({
        data: { bestSet: null, lastSet: null },
      });
      renderCard(true, { mode: 'live' });
      expect(mockCapturePreviousSessionSets).toHaveBeenCalledWith(
        'ex-1',
        [],
        []
      );
    });
  });

  describe('assumed placeholders', () => {
    const STATS_WITH_HISTORY = {
      data: {
        bestSet: null,
        lastSet: null,
        recentSessions: [
          {
            entryDate: '2026-01-05',
            sets: [
              { setNumber: 1, setType: null, weight: 100, reps: 8 },
              { setNumber: 2, setType: null, weight: 95, reps: 6 },
            ],
          },
        ],
      },
    };
    /** Bench Press with three EMPTY sets (ids 101–103), like a Hevy-style live start. */
    const emptySets = () => {
      const base = makeExercise();
      return makeExercise({
        sets: [
          { ...base.sets[0], weight: null, reps: null },
          { ...base.sets[0], id: 102, set_number: 2, weight: null, reps: null },
          { ...base.sets[0], id: 103, set_number: 3, weight: null, reps: null },
        ],
      });
    };
    const assumedOf = (utils: ReturnType<typeof renderCard>, id: number) =>
      utils.getByTestId(`set-row-${id}`).props.assumed;

    it('resolves each live row from history, cascading past its end', () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_HISTORY);
      const utils = renderCard(true, { mode: 'live', exercise: emptySets() });
      expect(assumedOf(utils, 101)).toBe('100x8');
      expect(assumedOf(utils, 102)).toBe('95x6');
      // Beyond history: the row above's resolved placeholder.
      expect(assumedOf(utils, 103)).toBe('95x6');
    });

    it('reads live rows from the captured snapshot, not a refetch (#3834)', () => {
      const store = jest.requireMock('../../src/stores/activeWorkoutStore')
        .__storeState as {
        previousSessionSets: Record<string, unknown[]>;
      };
      // Captured at live start; the stats query has since refetched.
      store.previousSessionSets = {
        'ex-1': [
          { setNumber: 1, setType: null, weight: 80, reps: 5 },
          { setNumber: 2, setType: null, weight: 80, reps: 5 },
        ],
      };
      try {
        mockUseExerciseStats.mockReturnValue(STATS_WITH_HISTORY);
        const utils = renderCard(true, {
          mode: 'live',
          exercise: emptySets(),
        });
        expect(assumedOf(utils, 101)).toBe('80x5');
        expect(assumedOf(utils, 102)).toBe('80x5');
      } finally {
        store.previousSessionSets = {};
      }
    });

    it('passes no assumed values outside live mode', () => {
      mockUseExerciseStats.mockReturnValue(STATS_WITH_HISTORY);
      const view = renderCard(true, { mode: 'view', exercise: emptySets() });
      expect(assumedOf(view, 101)).toBe('none');

      const edit = renderCard(true, { mode: 'edit', exercise: emptySets() });
      expect(assumedOf(edit, 101)).toBe('none');
    });
  });

  describe('per-set note expand (live/edit)', () => {
    it('renders the detail panel under the matching expandedSetKey', () => {
      const { getByTestId } = renderCard(true, {
        mode: 'live',
        expandedSetKey: '101',
      });
      expect(getByTestId('set-detail-101')).toBeTruthy();
    });

    it('renders the detail panel in edit mode', () => {
      const { getByTestId } = renderCard(true, {
        mode: 'edit',
        expandedSetKey: '101',
      });
      expect(getByTestId('set-detail-101')).toBeTruthy();
    });

    it('renders no detail panel when expandedSetKey matches no row', () => {
      const { queryByTestId } = renderCard(true, {
        mode: 'live',
        expandedSetKey: null,
      });
      expect(queryByTestId('set-detail-101')).toBeNull();
    });

    it('keeps the note panel open under a churned set via its render key', () => {
      // expandedSetKey holds the birth key "-1"; after churn the set's id is 101
      // but its render key is still "-1", so the panel stays attached.
      const { getByTestId } = renderCard(true, {
        mode: 'live',
        expandedSetKey: '-1',
        setRenderKeys: { '101': '-1' },
      });
      expect(getByTestId('set-detail-101')).toBeTruthy();
    });

    it('does not render the expand in view mode', () => {
      const { queryByTestId } = renderCard(true, {
        mode: 'view',
        expandedSetKey: '101',
      });
      expect(queryByTestId('set-detail-101')).toBeNull();
    });
  });

  describe('per-exercise note (live/edit)', () => {
    it('shows the note field when the exercise already has a note', () => {
      const { getByLabelText } = renderCard(true, {
        mode: 'live',
        exercise: makeExercise({ notes: 'go slow' }),
      });
      expect(getByLabelText('Notes for Bench Press').props.value).toBe(
        'go slow'
      );
    });

    it('shows the note field when the editor is opened even with no note', () => {
      const { getByLabelText } = renderCard(true, {
        mode: 'live',
        noteEditorOpen: true,
      });
      expect(getByLabelText('Notes for Bench Press')).toBeTruthy();
    });

    it('hides the note field when empty and the editor is closed', () => {
      const { queryByLabelText } = renderCard(true, { mode: 'live' });
      expect(queryByLabelText('Notes for Bench Press')).toBeNull();
    });

    it('shows the editable field for an edit draft with a note', () => {
      const { getByLabelText } = renderCard(true, {
        mode: 'edit',
        exercise: makeExercise({ notes: 'go slow' }),
      });
      expect(getByLabelText('Notes for Bench Press').props.value).toBe(
        'go slow'
      );
    });

    it('stays hidden without a commit handler (the preset form)', () => {
      const { queryByLabelText } = renderCard(true, {
        mode: 'edit',
        onCommitExerciseNote: undefined,
        exercise: makeExercise({ notes: 'go slow' }),
      });
      expect(queryByLabelText('Notes for Bench Press')).toBeNull();
    });
  });

  describe('notes in view mode', () => {
    it('renders a saved exercise note as plain text, not an input', () => {
      const { getByLabelText } = renderCard(true, {
        mode: 'view',
        exercise: makeExercise({ notes: 'go slow' }),
      });
      const note = getByLabelText('Notes for Bench Press');
      expect(note.props.children).toBe('go slow');
      expect(note.props.value).toBeUndefined();
    });

    it('renders a saved set note as plain text', () => {
      const base = makeExercise();
      const exercise = {
        ...base,
        sets: [{ ...base.sets[0], notes: 'slow tempo' }],
      };
      const { getByLabelText } = renderCard(true, { mode: 'view', exercise });
      expect(getByLabelText('Notes for set 1').props.children).toBe(
        'slow tempo'
      );
    });

    it('renders nothing when the notes are empty', () => {
      const { queryByLabelText } = renderCard(true, { mode: 'view' });
      expect(queryByLabelText('Notes for Bench Press')).toBeNull();
      expect(queryByLabelText('Notes for set 1')).toBeNull();
    });
  });

  describe('activeField scoping', () => {
    const base = makeExercise();
    // Created once, so between rerenders only the props a test passes change.
    const stableProps: CardProps = {
      exercise: makeExercise({
        sets: [base.sets[0], { ...base.sets[0], id: 102, set_number: 2 }],
      }),
      expanded: true,
      completedSetIds: {},
      activeSetId: '101',
      metricColumn: 'rpe',
      weightUnit: 'kg',
      getImageSource: () => null,
      onToggleExpanded: jest.fn(),
      onPressMetricHeader: jest.fn(),
      mode: 'live',
    };

    beforeEach(() => {
      for (const key of Object.keys(mockRowRenders)) delete mockRowRenders[key];
    });

    it('hands activeField only to the tap-focused live row', () => {
      const { getByTestId } = render(
        <ActiveWorkoutExerciseCard
          {...stableProps}
          focusedSetKey="102"
          activeField="reps"
        />
      );
      expect(getByTestId('set-row-102').props.activeField).toBe('reps');
      expect(getByTestId('set-row-101').props.activeField).toBe('none');
    });

    it('hands activeField only to the cursor row in edit mode', () => {
      const { getByTestId } = render(
        <ActiveWorkoutExerciseCard
          {...stableProps}
          mode="edit"
          activeSetId="102"
          activeField="reps"
        />
      );
      expect(getByTestId('set-row-102').props.activeField).toBe('reps');
      expect(getByTestId('set-row-101').props.activeField).toBe('none');
    });

    it('re-renders only the focused row when its field moves', () => {
      const { rerender } = render(
        <ActiveWorkoutExerciseCard
          {...stableProps}
          focusedSetKey="101"
          activeField="weight"
        />
      );
      for (const key of Object.keys(mockRowRenders)) delete mockRowRenders[key];

      rerender(
        <ActiveWorkoutExerciseCard
          {...stableProps}
          focusedSetKey="101"
          activeField="reps"
        />
      );
      expect(mockRowRenders).toEqual({ '101': 1 });
    });
  });
});
