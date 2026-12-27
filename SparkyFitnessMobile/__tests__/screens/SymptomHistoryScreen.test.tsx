import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { SymptomEntryResponse } from '@workspace/shared';
import SymptomHistoryScreen from '../../src/screens/SymptomHistoryScreen';
import {
  useOngoingEpisodes,
  useSymptomActions,
  useSymptomDefinitions,
  useSymptomEntriesDetailed,
  useSymptomFreeDays,
} from '../../src/hooks/useSymptoms';
import { usePreferences } from '../../src/hooks/usePreferences';
import { initializeI18n } from '../../src/localization/i18n';
import { addDays, getTodayDate } from '../../src/utils/dateUtils';
import type { RootStackScreenProps } from '../../src/types/navigation';

type ScreenProps = RootStackScreenProps<'SymptomHistory'>;

jest.mock('../../src/hooks/useSymptoms', () => ({
  useOngoingEpisodes: jest.fn(),
  useSymptomActions: jest.fn(),
  useSymptomDefinitions: jest.fn(),
  useSymptomEntriesDetailed: jest.fn(),
  useSymptomFreeDays: jest.fn(),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(),
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
  useNativeIOSTabsActive: () => false,
}));

const mockNavigation = {
  setOptions: jest.fn(),
  goBack: jest.fn(),
  navigate: jest.fn(),
  dispatch: jest.fn(),
} as unknown as ScreenProps['navigation'];
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

const mockEntriesDetailed = useSymptomEntriesDetailed as jest.MockedFunction<
  typeof useSymptomEntriesDetailed
>;

const entry = (fields: Partial<SymptomEntryResponse>) =>
  ({
    started_at: null,
    ended_at: null,
    severity: 8,
    peak_severity: 8,
    source: 'manual',
    triggers: [],
    treatments: [],
    ...fields,
  }) as SymptomEntryResponse;

// Both are filed in October, which is all an older server returns for the
// month: the migraine ran from the 12th to the 14th, the nausea is still going.
const migraine = entry({
  id: 'migraine',
  symptom_id: 'migraine-definition',
  symptom_name_snapshot: 'Migraine',
  entry_date: '2026-10-12',
  started_at: '2026-10-12T21:00:00.000Z',
  ended_at: '2026-10-14T09:00:00.000Z',
});
const nausea = entry({
  id: 'nausea',
  symptom_name_snapshot: 'Nausea',
  entry_date: '2026-10-27',
  started_at: '2026-10-27T10:00:00.000Z',
  severity: 4,
  peak_severity: 4,
});

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

const renderScreen = () =>
  render(
    <SafeAreaProvider initialMetrics={{ insets, frame }}>
      <SymptomHistoryScreen
        navigation={mockNavigation}
        route={{
          key: 'SymptomHistory',
          name: 'SymptomHistory',
          params: undefined,
        }}
      />
    </SafeAreaProvider>
  );

describe('SymptomHistoryScreen day list', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    // Today is 29 October 2026 in UTC, the profile timezone.
    jest.useFakeTimers({ now: new Date('2026-10-29T12:00:00.000Z') });
    (usePreferences as jest.Mock).mockReturnValue({
      preferences: { timezone: 'UTC' },
    });
    // Answers like a server that ignores `overlapping`: only the entries
    // filed in the range asked for.
    mockEntriesDetailed.mockImplementation(
      ({ fromDate, toDate }) =>
        ({
          entries: [migraine, nausea].filter(
            (e) => e.entry_date >= fromDate && e.entry_date <= toDate
          ),
          isLoading: false,
          refetch: jest.fn(),
        }) as unknown as ReturnType<typeof useSymptomEntriesDetailed>
    );
    (useOngoingEpisodes as jest.Mock).mockReturnValue({
      episodes: [],
      isLoading: false,
    });
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [],
      isLoaded: true,
    });
    (useSymptomFreeDays as jest.Mock).mockReturnValue({
      freeDays: [],
      isLoading: false,
    });
    (useSymptomActions as jest.Mock).mockReturnValue({
      markFree: { mutate: jest.fn() },
      unmarkFree: { mutate: jest.fn() },
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('sorts filter chips by display name and filters renamed and unlinked symptoms', () => {
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [
        {
          id: 'nausea-definition',
          name: 'nausea',
          display_name: 'Vertigo',
          is_pinned: false,
        },
        {
          id: 'migraine-definition',
          name: 'migraine',
          display_name: 'aura',
          is_pinned: false,
        },
      ],
      isLoaded: true,
    });
    const legacyDisplay = entry({
      id: 'ep-legacy-display',
      symptom_id: null,
      symptom_name_snapshot: 'aura',
      entry_date: '2026-10-14',
      started_at: '2026-10-14T08:00:00.000Z',
      ended_at: '2026-10-14T09:00:00.000Z',
    });
    const legacyName = entry({
      id: 'ep-legacy-name',
      symptom_id: null,
      symptom_name_snapshot: 'migraine',
      entry_date: '2026-10-15',
      started_at: '2026-10-15T08:00:00.000Z',
      ended_at: '2026-10-15T09:00:00.000Z',
    });
    mockEntriesDetailed.mockReturnValue({
      entries: [migraine, nausea, legacyDisplay, legacyName],
      isLoading: false,
      refetch: jest.fn(),
    } as unknown as ReturnType<typeof useSymptomEntriesDetailed>);
    const screen = renderScreen();

    expect(
      screen
        .getAllByText(/^(All|aura|Vertigo)$/)
        .slice(0, 3)
        .map((chip) => chip.props.children)
    ).toEqual(['All', 'aura', 'Vertigo']);
    fireEvent.press(screen.getAllByText('aura')[0]);
    expect(screen.getByText('Migraine')).toBeTruthy();
    expect(screen.getAllByText('aura').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('migraine')).toBeTruthy();
    expect(screen.queryByText('Nausea')).toBeNull();
  });

  it('clears the selected filter when a loaded definitions refresh removes it', () => {
    const initialDefinitions = [
      {
        id: 'nausea-definition',
        name: 'nausea',
        display_name: 'Nausea',
        is_pinned: false,
      },
      {
        id: 'migraine-definition',
        name: 'migraine',
        display_name: 'Migraine',
        is_pinned: false,
      },
    ];
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: initialDefinitions,
      isLoaded: true,
    });
    const screen = renderScreen();
    const renderTree = () => (
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <SymptomHistoryScreen
          navigation={mockNavigation}
          route={{
            key: 'SymptomHistory',
            name: 'SymptomHistory',
            params: undefined,
          }}
        />
      </SafeAreaProvider>
    );

    fireEvent.press(screen.getAllByText('Migraine')[0]);
    expect(screen.getAllByText('Migraine').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Nausea')).toHaveLength(1);

    // A failed/unloaded read should not discard the active filter.
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [],
      isLoaded: false,
    });
    screen.rerender(renderTree());
    expect(screen.queryByText('Nausea')).toBeNull();

    // Recovering the same loaded definitions keeps the selection intact.
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: initialDefinitions,
      isLoaded: true,
    });
    screen.rerender(renderTree());
    expect(screen.getAllByText('Migraine').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Nausea')).toHaveLength(1);

    // Once definitions load without the selected ID, reset back to All.
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [initialDefinitions[0]],
      isLoaded: true,
    });
    screen.rerender(renderTree());
    expect(screen.getByText('Migraine')).toBeTruthy();
    expect(screen.getAllByText('Nausea').length).toBeGreaterThanOrEqual(2);

    // Stay cleared even if a later read fails or the list changes again.
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [],
      isLoaded: false,
    });
    screen.rerender(renderTree());
    expect(screen.getByText('Migraine')).toBeTruthy();
    expect(screen.getByText('Nausea')).toBeTruthy();
  });

  it('matches an unlinked snapshot to display_name before falling back to name', () => {
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [
        {
          id: 'migraine-definition',
          name: 'migraine',
          display_name: 'Aura',
          is_pinned: false,
        },
        {
          id: 'custom-definition',
          name: 'custom_migraine',
          display_name: 'migraine',
          is_pinned: false,
        },
      ],
      isLoaded: true,
    });
    const unlinkedSnapshot = entry({
      id: 'ep-unlinked-collision',
      symptom_id: null,
      symptom_name_snapshot: 'migraine',
      entry_date: '2026-10-16',
      started_at: '2026-10-16T08:00:00.000Z',
      ended_at: '2026-10-16T09:00:00.000Z',
      context_text: 'Unlinked lowercase snapshot',
    });
    mockEntriesDetailed.mockReturnValue({
      entries: [migraine, unlinkedSnapshot],
      isLoading: false,
      refetch: jest.fn(),
    } as unknown as ReturnType<typeof useSymptomEntriesDetailed>);
    const screen = renderScreen();

    // Selecting "Aura" (name: "migraine") should show only the linked migraine entry,
    // not the unlinked snapshot owned by the definition whose display_name is "migraine".
    fireEvent.press(screen.getByText('Aura'));
    expect(screen.getByText('Migraine')).toBeTruthy();
    expect(screen.queryByText('"Unlinked lowercase snapshot"')).toBeNull();

    // Selecting "migraine" (display_name: "migraine") should match the unlinked snapshot.
    fireEvent.press(screen.getAllByText('migraine')[0]);
    expect(screen.queryByText('Migraine')).toBeNull();
    expect(screen.getByText('"Unlinked lowercase snapshot"')).toBeTruthy();
  });

  it('lists an episode on a later day it covers, from the month the calendar shows', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByLabelText('2026-10-13, Severe'));

    expect(screen.getByText('Migraine')).toBeTruthy();
    expect(screen.queryByText('Nausea')).toBeNull();
    // The day comes from the month query, not a query for that day alone,
    // which an older server would answer with nothing.
    expect(mockEntriesDetailed).not.toHaveBeenCalledWith(
      expect.objectContaining({ fromDate: '2026-10-13' })
    );
  });

  it('lists an episode still going on today but not on the day after', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByLabelText('2026-10-29, Mild to moderate'));
    expect(screen.getByText('Nausea')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('2026-10-30'));
    expect(screen.queryByText('Nausea')).toBeNull();
    expect(
      screen.getByText('No symptoms were logged on this day.')
    ).toBeTruthy();
  });

  it('reads the clock again when a day is tapped after midnight', () => {
    const screen = renderScreen();
    expect(screen.getByLabelText('2026-10-30')).toBeTruthy();

    jest.setSystemTime(new Date('2026-10-30T08:00:00.000Z'));
    fireEvent.press(screen.getByLabelText('2026-10-30'));

    // The nausea still going now reaches the new day, in the list and the tint.
    expect(screen.getByText('Nausea')).toBeTruthy();
    expect(screen.getByLabelText('2026-10-30, Mild to moderate')).toBeTruthy();
  });

  it('keeps the plain 30-day list until a day is tapped', () => {
    renderScreen();
    // The 30 days end on the device's day, which depends on where tests run.
    const deviceToday = getTodayDate();
    expect(mockEntriesDetailed).toHaveBeenCalledWith({
      fromDate: addDays(deviceToday, -29),
      toDate: deviceToday,
      overlapping: false,
    });
  });
});
