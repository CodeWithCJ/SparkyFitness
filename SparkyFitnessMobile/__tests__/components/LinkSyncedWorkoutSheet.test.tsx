import React, { createRef } from 'react';
import { BackHandler, Platform } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { CalorieLinkSuggestionsResponse } from '@workspace/shared';
import LinkSyncedWorkoutSheet, {
  type LinkSyncedWorkoutSheetRef,
} from '../../src/components/LinkSyncedWorkoutSheet';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { useEnergyUnit } from '../../src/hooks/useEnergyUnit';

const mockSetLink = jest.fn();
const mockClearLink = jest.fn();
let mockSuggestions: CalorieLinkSuggestionsResponse | undefined;

const mockDismiss = jest.fn();
let mockSheetEvents: {
  onAnimate: (fromIndex: number, toIndex: number) => void;
  onChange: (index: number) => void;
  onDismiss: () => void;
};
jest.mock('@gorhom/bottom-sheet', () => {
  const ReactModule = require('react');
  const { ScrollView, TextInput, View } = require('react-native');
  return {
    BottomSheetTextInput: TextInput,
    BottomSheetScrollView: ScrollView,
    BottomSheetBackdrop: () => null,
    BottomSheetModal: ReactModule.forwardRef(
      (
        props: typeof mockSheetEvents & { children: React.ReactNode },
        ref: React.Ref<unknown>
      ) => {
        mockSheetEvents = props;
        ReactModule.useImperativeHandle(ref, () => ({
          present: jest.fn(),
          dismiss: mockDismiss,
        }));
        return <View>{props.children}</View>;
      }
    ),
  };
});

const mockSuggestionsEnabled = jest.fn();
jest.mock('../../src/hooks/useCalorieLink', () => ({
  useCalorieLinkSuggestions: (_entryId: string, enabled: boolean) => {
    mockSuggestionsEnabled(enabled);
    return { data: mockSuggestions, isLoading: false, isError: false };
  },
  useSetCalorieLink: () => ({
    mutateAsync: mockSetLink,
    isPending: false,
  }),
  useClearCalorieLink: () => ({
    mutateAsync: mockClearLink,
    isPending: false,
  }),
}));

const candidate = (overrides = {}) => ({
  id: 'synced-1',
  name: 'Other workout',
  source: 'Garmin',
  start_time: '09:55',
  duration_minutes: 60,
  calories_burned: 425,
  match: 'sets_within' as const,
  ...overrides,
});

const renderSheet = (onLinkChange = jest.fn(), onSavingChange = jest.fn()) => {
  const ref = createRef<LinkSyncedWorkoutSheetRef>();
  const view = render(
    <LinkSyncedWorkoutSheet
      ref={ref}
      entryId="entry-1"
      entryDate="2026-10-23"
      onLinkChange={onLinkChange}
      onSavingChange={onSavingChange}
    />
  );
  act(() => ref.current?.present());
  return { view, onLinkChange };
};

describe('LinkSyncedWorkoutSheet', () => {
  beforeEach(async () => {
    await initializeI18n('en');
    await i18n.changeLanguage('en');
    jest.clearAllMocks();
    jest.mocked(useEnergyUnit).mockReturnValue('kcal');
    mockSetLink.mockResolvedValue({
      applied: [{ entry_id: 'entry-1', calories_applied: null }],
    });
    mockClearLink.mockResolvedValue(undefined);
    mockSuggestions = {
      manual_total_calories: 475,
      link: null,
      candidates: [candidate()],
    };
  });

  it('preselects the workout that matches the set times and links it', async () => {
    const { view, onLinkChange } = renderSheet();

    expect(view.getByText('Same session')).toBeTruthy();
    expect(view.getByLabelText('Other workout, 09:55, Garmin')).toBeTruthy();
    fireEvent.press(view.getByText('Link workouts'));

    await waitFor(() => expect(mockSetLink).toHaveBeenCalledTimes(1));
    expect(mockSetLink).toHaveBeenCalledWith({
      synced_entry_id: 'synced-1',
      resolution: 'synced',
    });
    await waitFor(() =>
      expect(onLinkChange).toHaveBeenCalledWith(
        'synced',
        { 'entry-1': null },
        null
      )
    );
  });

  it('reports the role stored when two synced workouts are linked', async () => {
    mockSuggestions = {
      manual_total_calories: 475,
      anchor_synced: true,
      link: null,
      candidates: [candidate()],
    };
    const { view, onLinkChange } = renderSheet();

    fireEvent.press(view.getByText('Link workouts'));
    await waitFor(() =>
      expect(onLinkChange).toHaveBeenCalledWith(
        expect.anything(),
        { 'entry-1': null },
        'primary'
      )
    );
  });

  it('defaults to measured calories for a zero-calorie imported workout', async () => {
    mockSuggestions = {
      manual_total_calories: 0,
      link: null,
      candidates: [candidate({ source: 'Health Connect' })],
    };
    const { view } = renderSheet();

    fireEvent.press(view.getByText('Link workouts'));

    await waitFor(() => expect(mockSetLink).toHaveBeenCalledTimes(1));
    expect(mockSetLink.mock.calls[0][0].resolution).toBe('synced');
  });

  it('shows what each choice would count and sends the chosen one', async () => {
    const { view } = renderSheet();

    expect(view.getByText('The average (450)')).toBeTruthy();
    fireEvent.press(view.getByTestId('link-resolution-lower'));
    fireEvent.press(view.getByText('Link workouts'));

    await waitFor(() => expect(mockSetLink).toHaveBeenCalled());
    expect(mockSetLink.mock.calls[0][0].resolution).toBe('lower');
  });

  it('does not pre-pick a workout with no evidence it is the same session', () => {
    mockSuggestions = {
      manual_total_calories: 475,
      link: null,
      candidates: [candidate({ match: null })],
    };
    const { view } = renderSheet();

    fireEvent.press(view.getByText('Link workouts'));
    expect(mockSetLink).not.toHaveBeenCalled();
  });

  it('offers to unlink an existing link', async () => {
    mockSuggestions = {
      manual_total_calories: 475,
      link: { resolution: 'average', synced_entry_id: 'synced-1' },
      candidates: [candidate()],
    };
    const { view, onLinkChange } = renderSheet();

    fireEvent.press(view.getByText('Unlink'));
    await waitFor(() => expect(mockClearLink).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(onLinkChange).toHaveBeenCalledWith(null, {}, null)
    );
  });

  it.each([350, 0])(
    'restores and resaves a stored custom total of %s kcal',
    async (total) => {
      mockSuggestions = {
        manual_total_calories: 0,
        link: {
          resolution: 'custom',
          synced_entry_id: 'synced-1',
          custom_calories: total,
        },
        candidates: [candidate()],
      };
      const { view } = renderSheet();
      expect(view.getByTestId('link-custom-calories').props.value).toBe(
        String(total)
      );
      fireEvent.press(view.getByText('Link workouts'));
      await waitFor(() =>
        expect(mockSetLink).toHaveBeenCalledWith({
          synced_entry_id: 'synced-1',
          resolution: 'custom',
          custom_calories: total,
        })
      );
    }
  );

  it('changes the display unit without changing an unedited saved custom total', async () => {
    mockSuggestions = {
      manual_total_calories: 0,
      link: {
        resolution: 'custom',
        synced_entry_id: 'synced-1',
        custom_calories: 350,
      },
      candidates: [candidate()],
    };
    const { view } = renderSheet();
    jest.mocked(useEnergyUnit).mockReturnValue('kJ');
    view.rerender(
      <LinkSyncedWorkoutSheet entryId="entry-1" entryDate="2026-10-23" />
    );
    expect(view.getByTestId('link-custom-calories').props.value).toBe('1464');
    fireEvent.press(view.getByText('Link workouts'));
    await waitFor(() =>
      expect(mockSetLink).toHaveBeenCalledWith({
        synced_entry_id: 'synced-1',
        resolution: 'custom',
        custom_calories: 350,
      })
    );
  });

  describe('while saving', () => {
    const linked = () => {
      mockSuggestions = {
        manual_total_calories: 475,
        link: { synced_entry_id: 'synced-1', resolution: 'synced' },
        candidates: [candidate()],
      };
    };

    it.each([
      ['Link workouts', () => mockSetLink],
      ['Unlink', () => mockClearLink],
    ])('%s reports the end only after the change', async (label, mutation) => {
      linked();
      const events: string[] = [];
      let finish: (value: unknown) => void = () => {};
      mutation().mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      const { view } = renderSheet(
        jest.fn(() => events.push('changed')),
        jest.fn((saving: boolean) => events.push(`saving ${saving}`))
      );

      fireEvent.press(view.getByText(label));
      expect(events).toEqual(['saving true']);

      await act(async () => finish({ applied: [] }));
      expect(events).toEqual(['saving true', 'changed', 'saving false']);
    });

    it.each([
      ['Link workouts', () => mockSetLink],
      ['Unlink', () => mockClearLink],
    ])('%s reports the end when it fails', async (label, mutation) => {
      linked();
      mutation().mockRejectedValue(new Error('network'));
      const onSavingChange = jest.fn();
      const { view, onLinkChange } = renderSheet(jest.fn(), onSavingChange);

      fireEvent.press(view.getByText(label));

      await waitFor(() =>
        expect(onSavingChange).toHaveBeenLastCalledWith(false)
      );
      expect(onSavingChange).toHaveBeenCalledTimes(2);
      expect(onLinkChange).not.toHaveBeenCalled();
    });
  });

  describe('on Android', () => {
    const originalOS = Platform.OS;
    let addListener: jest.SpyInstance;
    const remove = jest.fn();

    beforeEach(() => {
      Object.defineProperty(Platform, 'OS', {
        configurable: true,
        value: 'android',
      });
      addListener = jest
        .spyOn(BackHandler, 'addEventListener')
        .mockReturnValue({ remove } as never);
    });

    afterEach(() => {
      addListener.mockRestore();
      Object.defineProperty(Platform, 'OS', {
        configurable: true,
        value: originalOS,
      });
    });

    it.each([
      ['onAnimate', () => mockSheetEvents.onAnimate(-1, 0)],
      ['onChange', () => mockSheetEvents.onChange(0)],
    ])('Back closes the sheet once %s says it is open', (_name, open) => {
      renderSheet();
      expect(addListener).not.toHaveBeenCalled();

      act(open);
      expect(mockSuggestionsEnabled).toHaveBeenLastCalledWith(true);
      const onBack = addListener.mock.calls[0][1] as () => boolean;
      // Handled here, so the screen underneath stays.
      expect(onBack()).toBe(true);
      expect(mockDismiss).toHaveBeenCalledTimes(1);

      // Still the sheet's while it closes, given back once it is gone.
      act(() => mockSheetEvents.onAnimate(0, -1));
      expect(remove).not.toHaveBeenCalled();
      act(() => mockSheetEvents.onDismiss());
      expect(remove).toHaveBeenCalledTimes(1);
    });
  });

  it('asks which side supplies what both have, and sends it', async () => {
    const side = {
      exercise_count: 1,
      set_count: 0,
      duration_minutes: 60,
      distance: null,
      steps: null,
      avg_heart_rate: null,
      has_route: false,
    };
    mockSuggestions = {
      manual_total_calories: 475,
      link: null,
      details: { ...side, set_count: 12, avg_heart_rate: 110 },
      candidates: [candidate({ details: { ...side, avg_heart_rate: 128 } })],
    };
    const { view } = renderSheet();

    expect(view.queryByTestId('link-supply-exercises-this')).toBeNull();
    fireEvent.press(view.getByTestId('link-supply-heart_rate-this'));
    fireEvent.press(view.getByText('Link workouts'));

    await waitFor(() => expect(mockSetLink).toHaveBeenCalled());
    expect(mockSetLink.mock.calls[0][0].supplies).toEqual({
      exercises: 'this',
      route: 'other',
      heart_rate: 'this',
    });
  });

  it('says so when the day has no synced workouts', () => {
    mockSuggestions = {
      manual_total_calories: 475,
      link: null,
      candidates: [],
    };
    const { view } = renderSheet();

    expect(
      view.getByText('No synced workouts found for this day.')
    ).toBeTruthy();
  });

  it('can unlink when the synced workout is no longer a candidate', async () => {
    mockSuggestions = {
      manual_total_calories: 475,
      link: { resolution: 'sparkyfitness', synced_entry_id: null },
      candidates: [],
    };
    const { view, onLinkChange } = renderSheet();

    fireEvent.press(view.getByText('Unlink'));
    await waitFor(() => expect(mockClearLink).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(onLinkChange).toHaveBeenCalledWith(null, {}, null)
    );
  });
});
