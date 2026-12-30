import React from 'react';
import { Keyboard } from 'react-native';
import { render, fireEvent, act } from '@testing-library/react-native';
import WorkoutFormExerciseList, {
  type WorkoutFormExerciseListHandle,
} from '../../src/components/WorkoutFormExerciseList';
import { __resetAppPreferencesStoreForTests } from '../../src/stores/appPreferencesStore';
import {
  getWorkoutReorderSource,
  setWorkoutReorderSource,
} from '../../src/services/workoutReorderSource';
import type { WorkoutDraftExercise } from '../../src/types/drafts';

// The reorder modal is a root-stack route; the list hands it its exercises
// through the source bridge and navigates by the shared navigation ref.
const mockNavigate = jest.fn();
let mockNavReady = true;
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  __esModule: true,
  navigationRef: {
    isReady: () => mockNavReady,
    navigate: (...args: unknown[]) => mockNavigate(...args),
  },
}));

// The list reads the bar weight for warm-ups; the standard set stands in for
// the server's plate inventory.
// The saved machines, read for plate-loaded machines an exercise names.
jest.mock('../../src/hooks/useGymMachines', () => ({
  useGymMachines: () => ({ machines: [] }),
}));
jest.mock('../../src/hooks/useExerciseEquipmentLinks', () => ({
  useExerciseEquipmentLinks: () => ({ links: new Map(), isLoading: false }),
  useSetExerciseEquipmentLinkMutation: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}));
let mockPlateInventoryLoading = false;
jest.mock('../../src/hooks/usePlateInventory', () => {
  const { presetInventory } = jest.requireActual('@workspace/shared');
  return {
    usePlateInventory: (unit: 'kg' | 'lbs') => ({
      inventory: presetInventory(unit),
      hasSaved: false,
      isLoading: mockPlateInventoryLoading,
      isError: false,
      refetch: jest.fn(),
    }),
  };
});

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

// Expose the card's derived props and callback surface through simple
// pressables so the list's wiring is drivable without the real card UI.
jest.mock('../../src/components/ActiveWorkoutExerciseCard', () => {
  const React = require('react');
  const { View, Pressable, Text } = require('react-native');
  return {
    __esModule: true,
    METRIC_OPTIONS: ['rpe', 'volume', 'e1rm', 'tenrm'],
    METRIC_MENU_LABELS: {
      rpe: 'RPE',
      volume: 'Volume',
      e1rm: 'Est. 1RM',
      tenrm: 'Est. 10RM',
    },
    default: (props: any) => {
      const id = props.exercise.id;
      const firstSetId = String(props.exercise.sets[0]?.id);
      return (
        <View testID={`card-${id}`}>
          <Text testID={`card-${id}-info`}>
            {JSON.stringify({
              mode: props.mode,
              expanded: props.expanded,
              activeSetId: props.activeSetId,
              metricColumn: props.metricColumn,
              rpeEditable: props.rpeEditable,
              eligibleForPrefill: props.eligibleForPrefill,
              excludePresetEntryId: props.excludePresetEntryId ?? null,
              editWeight0: props.exercise.sets[0]?.editWeightText ?? null,
              weightKg0: props.exercise.sets[0]?.weight ?? null,
              completed: props.completedSetIds,
              noteEditorOpen: props.noteEditorOpen ?? false,
              expandedSetKey: props.expandedSetKey ?? null,
              hasLongPressSet: !!props.onLongPressSet,
              hasCommitExerciseNote: !!props.onCommitExerciseNote,
              hasRegisterAccessoryHandle: !!props.onRegisterAccessoryHandle,
              weightUnit: props.weightUnit,
              distanceUnit: props.distanceUnit,
              unitSwitched: props.unitSwitched ?? null,
              canSwitchUnit: !!props.onSwitchUnit,
            })}
          </Text>
          <Pressable
            testID={`card-${id}-toggle`}
            onPress={() => props.onToggleExpanded(id)}
          />
          <Pressable
            testID={`card-${id}-overflow`}
            onPress={() => props.onPressOverflow?.(id)}
          />
          <Pressable
            testID={`card-${id}-thumb`}
            onPress={() => props.onPressThumb?.(id)}
          />
          <Pressable
            testID={`card-${id}-rest`}
            onPress={() =>
              props.onPressRestChip?.(
                id,
                props.exercise.sets[0]?.rest_time ?? null
              )
            }
          />
          <Pressable
            testID={`card-${id}-metric-header`}
            onPress={() =>
              props.onPressMetricHeader?.({ x: 0, y: 0, width: 0, height: 0 })
            }
          />
          <Pressable
            testID={`card-${id}-set-type`}
            onPress={() =>
              props.onPressSetType?.(firstSetId, {
                x: 0,
                y: 0,
                width: 0,
                height: 0,
              })
            }
          />
          <Pressable
            testID={`card-${id}-commit-prefill`}
            onPress={() =>
              props.onCommitField?.(firstSetId, { weight: 100, reps: 5 })
            }
          />
          <Pressable
            testID={`card-${id}-commit-rpe`}
            onPress={() => props.onCommitField?.(firstSetId, { rpe: 8.5 })}
          />
          <Pressable
            testID={`card-${id}-activate`}
            onPress={() => props.onActivateSet?.(firstSetId, 'reps')}
          />
          <Pressable
            testID={`card-${id}-editchange`}
            onPress={() =>
              props.onEditFieldChange?.(firstSetId, 'weight', '105.5')
            }
          />
          <Pressable
            testID={`card-${id}-switch-weight`}
            onPress={() => props.onSwitchUnit?.('weight')}
          />
          <Pressable
            testID={`card-${id}-delete-set`}
            onPress={() => props.onDeleteSet?.(firstSetId)}
          />
          <Pressable
            testID={`card-${id}-toggle-complete`}
            onPress={() => props.onToggleComplete?.(firstSetId)}
          />
          <Pressable
            testID={`card-${id}-longpress-set`}
            onPress={() => props.onLongPressSet?.(firstSetId)}
          />
          <Pressable
            testID={`card-${id}-commit-exnote`}
            onPress={() => props.onCommitExerciseNote?.(id, '  felt heavy  ')}
          />
          <Pressable
            testID={`card-${id}-commit-set-note`}
            onPress={() =>
              props.onCommitField?.(firstSetId, { notes: 'slow tempo' })
            }
          />
        </View>
      );
    },
  };
});

// Serves the set-type menu (via WorkoutMenus). The real menu closes (onClose)
// before running the pressed item — mirror that order.
jest.mock('../../src/components/AnchoredMenu', () => {
  const React = require('react');
  const { View, Pressable, Text } = require('react-native');
  return {
    __esModule: true,
    measureAnchoredMenuTrigger: (_node: any, cb: any) =>
      cb({ x: 0, y: 0, width: 0, height: 0 }),
    default: ({ visible, items, onClose }: any) =>
      visible ? (
        <View>
          {items.map((item: any) => (
            <Pressable
              key={item.key}
              testID={`menu-item-${item.key}`}
              onPress={() => {
                onClose();
                item.onPress();
              }}
            >
              <Text>{item.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null,
  };
});

// Serves the card ⋮ overflow menu. Owner state gates the item list (empty
// until a card's ⋮ is pressed), so rendering unconditionally is faithful;
// present/dismiss are inert and onDismiss never fires, matching how the
// content assertions drive the flow. Same menu-item-* testIDs as the
// AnchoredMenu mock so the pre-conversion assertions carry over.
jest.mock('../../src/components/ActionSheet', () => {
  const React = require('react');
  const { View, Pressable, Text } = require('react-native');
  return {
    __esModule: true,
    default: React.forwardRef(({ items }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        present: jest.fn(),
        dismiss: jest.fn(),
      }));
      return (
        <View>
          {items.map((item: any) => (
            <Pressable
              key={item.key}
              testID={`menu-item-${item.key}`}
              onPress={() => item.onPress()}
            >
              <Text>{item.label}</Text>
            </Pressable>
          ))}
        </View>
      );
    }),
  };
});

const mockRestSheet: {
  present: jest.Mock;
  onApply: ((updates: { setId: string; seconds: number }[]) => void) | null;
} = { present: jest.fn(), onApply: null };

jest.mock('../../src/components/ExerciseSetRestSheet', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: React.forwardRef(({ onApply }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        present: mockRestSheet.present,
        dismiss: jest.fn(),
      }));
      React.useEffect(() => {
        mockRestSheet.onApply = onApply;
      });
      return null;
    }),
  };
});

function makeExercise(
  clientId: string,
  overrides?: Partial<WorkoutDraftExercise>
): WorkoutDraftExercise {
  return {
    clientId,
    exerciseId: `x-${clientId}`,
    exerciseName: clientId.toUpperCase(),
    exerciseCategory: 'Strength',
    images: [],
    sets: [
      { clientId: `${clientId}-s1`, weight: '100', reps: '5', restTime: 90 },
    ],
    ...overrides,
  };
}

function renderList(
  exercises: WorkoutDraftExercise[],
  props?: Partial<React.ComponentProps<typeof WorkoutFormExerciseList>>,
  ref?: React.Ref<WorkoutFormExerciseListHandle>
) {
  const callbacks = {
    onActivateSet: jest.fn(),
    onDeactivateSet: jest.fn(),
    updateSetField: jest.fn(),
    updateSetMeta: jest.fn(),
    removeSet: jest.fn(),
    onAddSet: jest.fn(),
    onRemoveExercise: jest.fn(),
    setExerciseRest: jest.fn(),
    supersetWith: jest.fn(),
    ungroupExercise: jest.fn(),
    onReorderExercises: jest.fn(),
    onAddExercisePress: jest.fn(),
  };
  const utils = render(
    <WorkoutFormExerciseList
      ref={ref}
      exercises={exercises}
      weightUnit="kg"
      getImageSource={() => null}
      activeSetKey={null}
      activeSetField="weight"
      {...callbacks}
      {...props}
    />
  );
  return { ...utils, callbacks };
}

function cardInfo(utils: ReturnType<typeof render>, id: string) {
  return JSON.parse(
    utils.getByTestId(`card-${id}-info`).props.children as string
  );
}

describe('WorkoutFormExerciseList', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetAppPreferencesStoreForTests();
  });

  it('renders edit-mode cards, default expanded, with raw draft strings mapped through', () => {
    const utils = renderList([makeExercise('a')]);
    const info = cardInfo(utils, 'a');
    expect(info.mode).toBe('edit');
    expect(info.expanded).toBe(true);
    expect(info.editWeight0).toBe('100');
    expect(info.weightKg0).toBe(100);
  });

  it('allows collapsing a card', () => {
    const utils = renderList([makeExercise('a')]);
    fireEvent.press(utils.getByTestId('card-a-toggle'));
    expect(cardInfo(utils, 'a').expanded).toBe(false);
  });

  it('splits activeSetKey per card and forwards activation with composed keys', () => {
    const utils = renderList([makeExercise('a'), makeExercise('b')], {
      activeSetKey: 'a:a-s1',
      activeSetField: 'reps',
    });
    expect(cardInfo(utils, 'a').activeSetId).toBe('a-s1');
    expect(cardInfo(utils, 'b').activeSetId).toBeNull();

    fireEvent.press(utils.getByTestId('card-b-activate'));
    expect(utils.callbacks.onActivateSet).toHaveBeenCalledWith(
      'b:b-s1',
      'reps'
    );
  });

  it('routes per-keystroke edits to updateSetField with the owning exercise', () => {
    const utils = renderList([makeExercise('a')]);
    fireEvent.press(utils.getByTestId('card-a-editchange'));
    expect(utils.callbacks.updateSetField).toHaveBeenCalledWith(
      'a',
      'a-s1',
      'weight',
      '105.5'
    );
  });

  it('derives completedSetIds from draft completedAt', () => {
    const completedAt = '2026-07-06T10:00:00.000Z';
    const utils = renderList([
      makeExercise('a', {
        sets: [{ clientId: 'a-s1', weight: '100', reps: '5', completedAt }],
      }),
    ]);
    expect(cardInfo(utils, 'a').completed).toEqual({
      'a-s1': Date.parse(completedAt),
    });
  });

  it('forwards excludePresetEntryId to every card when editing a saved workout', () => {
    const utils = renderList([makeExercise('a'), makeExercise('b')], {
      excludePresetEntryId: 'session-1',
    });
    expect(cardInfo(utils, 'a').excludePresetEntryId).toBe('session-1');
    expect(cardInfo(utils, 'b').excludePresetEntryId).toBe('session-1');
  });

  it('passes no excludePresetEntryId in create mode', () => {
    const utils = renderList([makeExercise('a')]);
    expect(cardInfo(utils, 'a').excludePresetEntryId).toBeNull();
  });

  it('threads onRegisterAccessoryHandle to every card for the screen sticky bar', () => {
    const utils = renderList([makeExercise('a'), makeExercise('b')], {
      onRegisterAccessoryHandle: jest.fn(),
    });
    expect(cardInfo(utils, 'a').hasRegisterAccessoryHandle).toBe(true);
    expect(cardInfo(utils, 'b').hasRegisterAccessoryHandle).toBe(true);
  });

  describe('superset rails', () => {
    it('draws rails for adjacent draft groups only', () => {
      const utils = renderList([
        makeExercise('a', { supersetGroup: 1 }),
        makeExercise('b', { supersetGroup: 1 }),
        makeExercise('c'),
      ]);
      expect(utils.getByTestId('superset-rail-a')).toBeTruthy();
      expect(utils.getByTestId('superset-rail-b')).toBeTruthy();
      expect(utils.queryByTestId('superset-rail-c')).toBeNull();
    });

    it('ignores singleton groups', () => {
      const utils = renderList([
        makeExercise('a', { supersetGroup: 4 }),
        makeExercise('b'),
      ]);
      expect(utils.queryByTestId('superset-rail-a')).toBeNull();
    });
  });

  describe('overflow menu', () => {
    it('offers Superset with…, Remove from superset, and Remove exercise as applicable', () => {
      const utils = renderList([
        makeExercise('a', { supersetGroup: 1 }),
        makeExercise('b', { supersetGroup: 1 }),
        makeExercise('c'),
      ]);
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      expect(utils.getByText('Superset with…')).toBeTruthy();
      expect(utils.getByText('Remove from superset')).toBeTruthy();
      expect(utils.getByText('Remove exercise')).toBeTruthy();
    });

    it('hides Superset with… when there are no ungrouped candidates', () => {
      const utils = renderList([
        makeExercise('a', { supersetGroup: 1 }),
        makeExercise('b', { supersetGroup: 1 }),
      ]);
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      expect(utils.queryByText('Superset with…')).toBeNull();
      expect(utils.getByText('Remove from superset')).toBeTruthy();
    });

    it('drives the pick flow: Superset with… lists candidates and dispatches supersetWith', () => {
      const utils = renderList([
        makeExercise('a'),
        makeExercise('b'),
        makeExercise('c'),
      ]);
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      fireEvent.press(utils.getByTestId('menu-item-superset-with'));
      // Pick mode lists the other ungrouped exercises by name.
      expect(utils.getByText('B')).toBeTruthy();
      fireEvent.press(utils.getByTestId('menu-item-c'));
      expect(utils.callbacks.supersetWith).toHaveBeenCalledWith('a', 'c');
    });

    it('dispatches ungroupExercise', () => {
      const utils = renderList([
        makeExercise('a', { supersetGroup: 1 }),
        makeExercise('b', { supersetGroup: 1 }),
      ]);
      fireEvent.press(utils.getByTestId('card-b-overflow'));
      fireEvent.press(utils.getByTestId('menu-item-ungroup'));
      expect(utils.callbacks.ungroupExercise).toHaveBeenCalledWith('b');
    });

    it('routes Remove exercise through onRemoveExercise with the draft exercise', () => {
      const exercises = [makeExercise('a'), makeExercise('b')];
      const utils = renderList(exercises);
      fireEvent.press(utils.getByTestId('card-b-overflow'));
      fireEvent.press(utils.getByTestId('menu-item-remove'));
      expect(utils.callbacks.onRemoveExercise).toHaveBeenCalledWith(
        exercises[1]
      );
    });

    it('no longer offers Reorder exercises in the card menu (moved to the screen header)', () => {
      const utils = renderList([makeExercise('a'), makeExercise('b')]);
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      expect(utils.queryByText('Reorder exercises')).toBeNull();
    });

    it('adds the warm-up ramp from the first working set, and hides the item without the prop', () => {
      const addWarmupSets = jest.fn();
      const utils = renderList([makeExercise('a')], { addWarmupSets });
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      fireEvent.press(utils.getByTestId('menu-item-warmups'));
      // 100 kg working weight, default 40% x 5, 60% x 5, 80% x 3 on a 2.5 step.
      expect(addWarmupSets).toHaveBeenCalledWith(
        'a',
        [
          { weight: '40.0', reps: '5' },
          { weight: '60.0', reps: '5' },
          { weight: '80.0', reps: '3' },
        ],
        60
      );

      const without = renderList([makeExercise('a')]);
      fireEvent.press(without.getByTestId('card-a-overflow'));
      expect(without.queryByTestId('menu-item-warmups')).toBeNull();
    });

    it('starts a light barbell ramp at the empty bar', () => {
      const addWarmupSets = jest.fn();
      const utils = renderList(
        [
          makeExercise('a', {
            exerciseEquipment: ['Barbell'],
            sets: [{ clientId: 'a-s1', weight: '35', reps: '5', restTime: 90 }],
          }),
        ],
        { addWarmupSets }
      );
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      fireEvent.press(utils.getByTestId('menu-item-warmups'));
      // 35 kg would ramp 15, 20, 27.5; the 20 kg bar replaces the 15 and the 20.
      expect(addWarmupSets).toHaveBeenCalledWith(
        'a',
        [
          { weight: '20.0', reps: '5' },
          { weight: '27.5', reps: '3' },
        ],
        60
      );
    });

    it('hides Add warm-ups until the plates and bars are read', () => {
      mockPlateInventoryLoading = true;
      try {
        const utils = renderList([makeExercise('a')], {
          addWarmupSets: jest.fn(),
        });
        fireEvent.press(utils.getByTestId('card-a-overflow'));
        expect(utils.queryByTestId('menu-item-warmups')).toBeNull();
      } finally {
        mockPlateInventoryLoading = false;
      }
    });

    it('hides Add warm-ups with no weight on the first working set, or once one is logged', () => {
      const addWarmupSets = jest.fn();
      const noWeight = renderList(
        [
          makeExercise('a', {
            sets: [{ clientId: 'a-s1', weight: '', reps: '5', restTime: 90 }],
          }),
        ],
        { addWarmupSets }
      );
      fireEvent.press(noWeight.getByTestId('card-a-overflow'));
      expect(noWeight.queryByTestId('menu-item-warmups')).toBeNull();

      const logged = renderList(
        [
          makeExercise('a', {
            sets: [
              {
                clientId: 'a-w1',
                weight: '40',
                reps: '5',
                setType: 'warmup',
                completedAt: '2026-10-06T10:00:00Z',
              },
              { clientId: 'a-s1', weight: '100', reps: '5', restTime: 90 },
            ],
          }),
        ],
        { addWarmupSets }
      );
      fireEvent.press(logged.getByTestId('card-a-overflow'));
      expect(logged.queryByTestId('menu-item-warmups')).toBeNull();
    });

    it('routes Replace exercise through onReplaceExercise; omitted without the prop', () => {
      const onReplaceExercise = jest.fn();
      const utils = renderList([makeExercise('a')], { onReplaceExercise });
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      fireEvent.press(utils.getByTestId('menu-item-replace'));
      expect(onReplaceExercise).toHaveBeenCalledWith('a');

      const without = renderList([makeExercise('a')]);
      fireEvent.press(without.getByTestId('card-a-overflow'));
      expect(without.queryByText('Replace exercise')).toBeNull();
    });

    it('offers Clear logged sets only when the exercise has a completed set', () => {
      const clearExerciseCompletions = jest.fn();
      const utils = renderList(
        [
          makeExercise('a', {
            sets: [
              {
                clientId: 'a-s1',
                weight: '100',
                reps: '5',
                completedAt: '2026-07-14T10:00:00.000Z',
              },
            ],
          }),
          makeExercise('b'),
        ],
        { clearExerciseCompletions }
      );
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      fireEvent.press(utils.getByTestId('menu-item-clear'));
      expect(clearExerciseCompletions).toHaveBeenCalledWith('a');

      fireEvent.press(utils.getByTestId('card-b-overflow'));
      expect(utils.queryByText('Clear logged sets')).toBeNull();
    });

    it('omits Clear logged sets for a completed cardio effort form', () => {
      const clearExerciseCompletions = jest.fn();
      const utils = renderList(
        [
          makeExercise('a', {
            exerciseModality: 'duration_distance',
            sets: [
              {
                clientId: 'a-s1',
                weight: '',
                reps: '',
                distance: '5',
                duration: 1800,
                completedAt: '2026-07-14T10:00:00.000Z',
              },
            ],
          }),
        ],
        { clearExerciseCompletions }
      );
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      expect(utils.queryByText('Clear logged sets')).toBeNull();
    });

    it('keeps Clear logged sets for multi-set cardio (fallback set table)', () => {
      const clearExerciseCompletions = jest.fn();
      const utils = renderList(
        [
          makeExercise('a', {
            exerciseModality: 'duration_distance',
            sets: [
              {
                clientId: 'a-s1',
                weight: '',
                reps: '',
                distance: '2.5',
                duration: 900,
                completedAt: '2026-07-14T10:00:00.000Z',
              },
              {
                clientId: 'a-s2',
                weight: '',
                reps: '',
                distance: '',
                duration: 900,
              },
            ],
          }),
        ],
        { clearExerciseCompletions }
      );
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      fireEvent.press(utils.getByTestId('menu-item-clear'));
      expect(clearExerciseCompletions).toHaveBeenCalledWith('a');
    });

    it('omits Clear logged sets without the prop even when a set is logged', () => {
      const utils = renderList([
        makeExercise('a', {
          sets: [
            {
              clientId: 'a-s1',
              weight: '100',
              reps: '5',
              completedAt: '2026-07-14T10:00:00.000Z',
            },
          ],
        }),
      ]);
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      expect(utils.queryByText('Clear logged sets')).toBeNull();
    });

    it('orders the full menu to match the live screen', () => {
      const utils = renderList(
        [
          makeExercise('a', {
            supersetGroup: 1,
            sets: [
              {
                clientId: 'a-s1',
                weight: '100',
                reps: '5',
                completedAt: '2026-07-14T10:00:00.000Z',
              },
            ],
          }),
          makeExercise('b', { supersetGroup: 1 }),
          makeExercise('c'),
        ],
        {
          onViewExercise: jest.fn(),
          setExerciseNotes: jest.fn(),
          onReplaceExercise: jest.fn(),
          clearExerciseCompletions: jest.fn(),
        }
      );
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      const keys = utils
        .getAllByTestId(/^menu-item-/)
        .map((node) => node.props.testID.replace('menu-item-', ''));
      expect(keys).toEqual([
        'view',
        'notes',
        'superset-with',
        'ungroup',
        'replace',
        'clear',
        'remove',
      ]);
    });
  });

  describe('view exercise', () => {
    it('omits the View exercise menu item when onViewExercise is absent', () => {
      const utils = renderList([makeExercise('a')]);
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      expect(utils.queryByText('View exercise')).toBeNull();
      expect(utils.queryByTestId('menu-item-view')).toBeNull();
    });

    it('routes the View exercise menu item through onViewExercise with the draft mapped to an Exercise', () => {
      const onViewExercise = jest.fn();
      const utils = renderList([makeExercise('a'), makeExercise('b')], {
        onViewExercise,
      });
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      fireEvent.press(utils.getByTestId('menu-item-view'));
      expect(onViewExercise).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'x-a', name: 'A', category: 'Strength' })
      );
    });

    it('routes a thumbnail tap through onViewExercise', () => {
      const onViewExercise = jest.fn();
      const utils = renderList([makeExercise('a')], { onViewExercise });
      fireEvent.press(utils.getByTestId('card-a-thumb'));
      expect(onViewExercise).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'x-a', name: 'A' })
      );
    });
  });

  describe('notes (workout forms, gated on setExerciseNotes)', () => {
    it('offers a Notes menu item that toggles the exercise note editor', () => {
      const utils = renderList([makeExercise('a')], {
        setExerciseNotes: jest.fn(),
      });
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      expect(utils.getByText('Notes')).toBeTruthy();

      fireEvent.press(utils.getByTestId('menu-item-notes'));
      expect(cardInfo(utils, 'a').noteEditorOpen).toBe(true);
      fireEvent.press(utils.getByTestId('menu-item-notes'));
      expect(cardInfo(utils, 'a').noteEditorOpen).toBe(false);
    });

    it('expands a collapsed card when its note editor opens', () => {
      const utils = renderList([makeExercise('a')], {
        setExerciseNotes: jest.fn(),
      });
      fireEvent.press(utils.getByTestId('card-a-toggle'));
      expect(cardInfo(utils, 'a').expanded).toBe(false);

      fireEvent.press(utils.getByTestId('card-a-overflow'));
      fireEvent.press(utils.getByTestId('menu-item-notes'));
      expect(cardInfo(utils, 'a').expanded).toBe(true);
      expect(cardInfo(utils, 'a').noteEditorOpen).toBe(true);
    });

    it('omits the Notes item and note wiring without the prop (the preset form)', () => {
      const utils = renderList([makeExercise('a')]);
      fireEvent.press(utils.getByTestId('card-a-overflow'));
      expect(utils.queryByTestId('menu-item-notes')).toBeNull();
      expect(cardInfo(utils, 'a').hasLongPressSet).toBe(false);
      expect(cardInfo(utils, 'a').hasCommitExerciseNote).toBe(false);
    });

    it('toggles the per-set note panel from a row long-press', () => {
      const utils = renderList([makeExercise('a')], {
        setExerciseNotes: jest.fn(),
      });
      expect(cardInfo(utils, 'a').hasLongPressSet).toBe(true);

      fireEvent.press(utils.getByTestId('card-a-longpress-set'));
      expect(cardInfo(utils, 'a').expandedSetKey).toBe('a-s1');
      fireEvent.press(utils.getByTestId('card-a-longpress-set'));
      expect(cardInfo(utils, 'a').expandedSetKey).toBeNull();
    });

    it('routes an exercise-note commit through setExerciseNotes', () => {
      const setExerciseNotes = jest.fn();
      const utils = renderList([makeExercise('a')], { setExerciseNotes });
      fireEvent.press(utils.getByTestId('card-a-commit-exnote'));
      expect(setExerciseNotes).toHaveBeenCalledWith('a', '  felt heavy  ');
    });

    it('skips an unchanged exercise-note commit so a mere blur cannot mark the draft modified', () => {
      const setExerciseNotes = jest.fn();
      const utils = renderList([makeExercise('a', { notes: 'felt heavy' })], {
        setExerciseNotes,
      });
      fireEvent.press(utils.getByTestId('card-a-commit-exnote'));
      expect(setExerciseNotes).not.toHaveBeenCalled();
    });

    it('routes a set-note commit through updateSetMeta', () => {
      const utils = renderList([makeExercise('a')], {
        setExerciseNotes: jest.fn(),
      });
      fireEvent.press(utils.getByTestId('card-a-commit-set-note'));
      expect(utils.callbacks.updateSetMeta).toHaveBeenCalledWith('a', 'a-s1', {
        notes: 'slow tempo',
      });
    });
  });

  describe('reorder screen', () => {
    it('opens via the imperative handle (dismissing the active set + keyboard) and hands over its exercises', () => {
      const dismissSpy = jest
        .spyOn(Keyboard, 'dismiss')
        .mockImplementation(() => {});
      const ref = React.createRef<WorkoutFormExerciseListHandle>();
      const utils = renderList(
        [makeExercise('a'), makeExercise('b')],
        undefined,
        ref
      );

      act(() => ref.current?.openReorder());

      expect(utils.callbacks.onDeactivateSet).toHaveBeenCalled();
      expect(dismissSpy).toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith('WorkoutReorder');

      const source = getWorkoutReorderSource();
      expect(source?.exercises.map((e) => e.id)).toEqual(['a', 'b']);
      source?.onMove(0, 1);
      expect(utils.callbacks.onReorderExercises).toHaveBeenCalledWith(0, 1);
      dismissSpy.mockRestore();
    });

    it('does nothing when the navigator is not ready', () => {
      mockNavReady = false;
      setWorkoutReorderSource(null);
      mockNavigate.mockClear();
      const ref = React.createRef<WorkoutFormExerciseListHandle>();
      renderList([makeExercise('a'), makeExercise('b')], undefined, ref);
      act(() => ref.current?.openReorder());
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(getWorkoutReorderSource()).toBeNull();
      mockNavReady = true;
    });
  });

  it('opens the set-type menu and dispatches updateSetMeta / removeSet', () => {
    const utils = renderList([
      makeExercise('a', {
        sets: [
          { clientId: 'a-s1', weight: '100', reps: '5', setType: 'normal' },
        ],
      }),
    ]);
    fireEvent.press(utils.getByTestId('card-a-set-type'));

    // Every set type (current one check-marked) plus a Delete item.
    expect(utils.getByTestId('menu-item-warmup')).toBeTruthy();
    expect(utils.getByText('✓ Normal')).toBeTruthy();
    expect(utils.getByTestId('menu-item-drop')).toBeTruthy();
    expect(utils.getByTestId('menu-item-failure')).toBeTruthy();
    expect(utils.getByTestId('menu-item-delete')).toBeTruthy();

    fireEvent.press(utils.getByTestId('menu-item-warmup'));
    expect(utils.callbacks.updateSetMeta).toHaveBeenCalledWith('a', 'a-s1', {
      setType: 'warmup',
    });

    // The menu closes on select, so re-open it to exercise the delete item
    // (active rows have no swipe-to-delete).
    fireEvent.press(utils.getByTestId('card-a-set-type'));
    fireEvent.press(utils.getByTestId('menu-item-delete'));
    expect(utils.callbacks.removeSet).toHaveBeenCalledWith('a', 'a-s1');
  });

  describe('completion toggle', () => {
    it('stamps completedAt when toggling an incomplete set (showCompletion)', () => {
      const utils = renderList(
        [
          makeExercise('a', {
            sets: [{ clientId: 'a-s1', weight: '100', reps: '5' }],
          }),
        ],
        { showCompletion: true }
      );
      fireEvent.press(utils.getByTestId('card-a-toggle-complete'));
      expect(utils.callbacks.updateSetMeta).toHaveBeenCalledWith('a', 'a-s1', {
        completedAt: expect.any(String),
      });
    });

    it('clears completedAt when toggling an already-complete set', () => {
      const utils = renderList(
        [
          makeExercise('a', {
            sets: [
              {
                clientId: 'a-s1',
                weight: '100',
                reps: '5',
                completedAt: '2026-07-06T10:00:00.000Z',
              },
            ],
          }),
        ],
        { showCompletion: true }
      );
      fireEvent.press(utils.getByTestId('card-a-toggle-complete'));
      expect(utils.callbacks.updateSetMeta).toHaveBeenCalledWith('a', 'a-s1', {
        completedAt: null,
      });
    });

    it('does not wire the toggle without showCompletion (preset form)', () => {
      const utils = renderList([
        makeExercise('a', {
          sets: [{ clientId: 'a-s1', weight: '100', reps: '5' }],
        }),
      ]);
      fireEvent.press(utils.getByTestId('card-a-toggle-complete'));
      expect(utils.callbacks.updateSetMeta).not.toHaveBeenCalled();
    });
  });

  it('targets the rest sheet at the pressed exercise', () => {
    const utils = renderList([makeExercise('a'), makeExercise('b')]);
    fireEvent.press(utils.getByTestId('card-b-rest'));
    expect(mockRestSheet.present).toHaveBeenCalledWith(
      'B',
      [
        {
          setId: 'b-s1',
          setNumber: 1,
          restSec: 90,
        },
      ],
      false
    );

    mockRestSheet.onApply?.([{ setId: 'b-s1', seconds: 120 }]);
    expect(utils.callbacks.setExerciseRest).toHaveBeenCalledWith('b', 120);
  });

  it('targets the rest sheet for superset members and calls setExerciseRest', () => {
    const supersetExerciseA = makeExercise('a', { supersetGroup: 1 });
    const supersetExerciseB = makeExercise('b', { supersetGroup: 1 });
    const utils = renderList([supersetExerciseA, supersetExerciseB]);

    fireEvent.press(utils.getByTestId('card-b-rest'));
    // For superset members, isSupersetRound should be true
    expect(mockRestSheet.present).toHaveBeenCalledWith(
      'B',
      [
        {
          setId: 'b-s1',
          setNumber: 1,
          restSec: 90,
        },
      ],
      true
    );

    // When superset member rest is applied, use setExerciseRest regardless of matching sets
    mockRestSheet.onApply?.([{ setId: 'b-s1', seconds: 120 }]);
    expect(utils.callbacks.setExerciseRest).toHaveBeenCalledWith('b', 120);
  });

  describe('workout-wide unit switch (#4049)', () => {
    const info = (utils: ReturnType<typeof renderList>, id: string) =>
      JSON.parse(utils.getByTestId(`card-${id}-info`).props.children as string);

    it('shows each exercise in the unit its draft carries', () => {
      const utils = renderList(
        [makeExercise('a', { weightUnit: 'lbs' }), makeExercise('b')],
        { switchExerciseUnit: jest.fn() }
      );
      expect(info(utils, 'a')).toMatchObject({
        weightUnit: 'lbs',
        unitSwitched: { weight: true, distance: false },
      });
      expect(info(utils, 'b')).toMatchObject({
        weightUnit: 'kg',
        unitSwitched: { weight: false, distance: false },
      });
    });

    it('asks to switch one exercise with the account preference', () => {
      const switchExerciseUnit = jest.fn();
      const utils = renderList([makeExercise('a'), makeExercise('b')], {
        switchExerciseUnit,
        distanceUnit: 'miles',
      });
      fireEvent.press(utils.getByTestId('card-b-switch-weight'));
      expect(switchExerciseUnit).toHaveBeenCalledWith('b', 'weight', {
        weight: 'kg',
        distance: 'miles',
      });
    });

    it('offers no switch without a handler', () => {
      const utils = renderList([makeExercise('a')]);
      expect(info(utils, 'a').canSwitchUnit).toBe(false);
    });

    it('writes a prefill commit in the switched unit, not the preference', () => {
      const utils = renderList(
        [makeExercise('a', { weightUnit: 'lbs' }), makeExercise('b')],
        { switchExerciseUnit: jest.fn() }
      );
      fireEvent.press(utils.getByTestId('card-a-commit-prefill'));
      fireEvent.press(utils.getByTestId('card-b-commit-prefill'));
      expect(utils.callbacks.updateSetField).toHaveBeenCalledWith(
        'a',
        'a-s1',
        'weight',
        '220.5'
      );
      expect(utils.callbacks.updateSetField).toHaveBeenCalledWith(
        'b',
        'b-s1',
        'weight',
        '100'
      );
    });

    it('saves a switched exercise as kg from its lb text', () => {
      const utils = renderList([
        makeExercise('a', {
          weightUnit: 'lbs',
          sets: [{ clientId: 'a-s1', weight: '135', reps: '5' }],
        }),
      ]);
      expect(info(utils, 'a').weightKg0).toBeCloseTo(61.23, 2);
    });
  });

  describe('commit-field conversion', () => {
    it('converts kg commits to display strings for the reducer (lbs)', () => {
      const utils = renderList([makeExercise('a')], { weightUnit: 'lbs' });
      fireEvent.press(utils.getByTestId('card-a-commit-prefill'));
      expect(utils.callbacks.updateSetField).toHaveBeenCalledWith(
        'a',
        'a-s1',
        'weight',
        '220.5'
      );
      expect(utils.callbacks.updateSetField).toHaveBeenCalledWith(
        'a',
        'a-s1',
        'reps',
        '5'
      );
    });

    it('routes rpe commits to updateSetMeta', () => {
      const utils = renderList([makeExercise('a')]);
      fireEvent.press(utils.getByTestId('card-a-commit-rpe'));
      expect(utils.callbacks.updateSetMeta).toHaveBeenCalledWith('a', 'a-s1', {
        rpe: 8.5,
      });
      expect(utils.callbacks.updateSetField).not.toHaveBeenCalled();
    });
  });

  it('routes set deletion to removeSet with the owning exercise', () => {
    const utils = renderList([makeExercise('a')]);
    fireEvent.press(utils.getByTestId('card-a-delete-set'));
    expect(utils.callbacks.removeSet).toHaveBeenCalledWith('a', 'a-s1');
  });

  describe('removeExerciseOnLastSetDelete (workout forms)', () => {
    it('routes deleting the only set through onRemoveExercise instead of removeSet', () => {
      const exercises = [makeExercise('a')];
      const utils = renderList(exercises, {
        removeExerciseOnLastSetDelete: true,
      });
      fireEvent.press(utils.getByTestId('card-a-delete-set'));
      expect(utils.callbacks.onRemoveExercise).toHaveBeenCalledWith(
        exercises[0]
      );
      expect(utils.callbacks.removeSet).not.toHaveBeenCalled();
    });

    it('still removes a set normally when the exercise has more sets', () => {
      const utils = renderList(
        [
          makeExercise('a', {
            sets: [
              { clientId: 'a-s1', weight: '100', reps: '5', restTime: 90 },
              { clientId: 'a-s2', weight: '100', reps: '5', restTime: 90 },
            ],
          }),
        ],
        { removeExerciseOnLastSetDelete: true }
      );
      fireEvent.press(utils.getByTestId('card-a-delete-set'));
      expect(utils.callbacks.removeSet).toHaveBeenCalledWith('a', 'a-s1');
      expect(utils.callbacks.onRemoveExercise).not.toHaveBeenCalled();
    });

    it('applies the guard to the set-type menu Delete item too', () => {
      const exercises = [makeExercise('a')];
      const utils = renderList(exercises, {
        removeExerciseOnLastSetDelete: true,
      });
      fireEvent.press(utils.getByTestId('card-a-set-type'));
      fireEvent.press(utils.getByTestId('menu-item-delete'));
      expect(utils.callbacks.onRemoveExercise).toHaveBeenCalledWith(
        exercises[0]
      );
      expect(utils.callbacks.removeSet).not.toHaveBeenCalled();
    });
  });

  it('renders the Add Exercise footer', () => {
    const utils = renderList([makeExercise('a')]);
    fireEvent.press(utils.getByText('Add Exercise'));
    expect(utils.callbacks.onAddExercisePress).toHaveBeenCalledTimes(1);
  });

  describe('preset RPE handling (rpeEditable=false)', () => {
    it('omits RPE from the metric column picker', () => {
      const utils = renderList([makeExercise('a')], { rpeEditable: false });
      fireEvent.press(utils.getByTestId('card-a-metric-header'));
      expect(utils.queryByTestId('menu-item-rpe')).toBeNull();
      expect(utils.getByTestId('menu-item-volume')).toBeTruthy();
    });

    it('coerces a global RPE column to volume for display', () => {
      // Default preference column is 'rpe'; presets fall back to volume.
      const utils = renderList([makeExercise('a')], { rpeEditable: false });
      expect(cardInfo(utils, 'a').metricColumn).toBe('volume');
    });

    it('keeps RPE for the workout form (rpeEditable=true)', () => {
      const utils = renderList([makeExercise('a')]);
      fireEvent.press(utils.getByTestId('card-a-metric-header'));
      expect(utils.getByTestId('menu-item-rpe')).toBeTruthy();
      expect(cardInfo(utils, 'a').metricColumn).toBe('rpe');
    });
  });
});
