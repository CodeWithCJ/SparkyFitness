import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type {
  JournalEntryResponse,
  JournalStatsResponse,
} from '@workspace/shared';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import JournalScreen from '../../src/screens/JournalScreen';
import { setNativeHeaderDatePickerOptions } from '../../src/utils/nativeHeaderDatePicker';
import {
  addDaysToDay,
  todayDayString,
} from '../../src/components/journal/journalConfig';

let mockEntries: JournalEntryResponse[] = [];
let mockStats: JournalStatsResponse | undefined;
let mockEntryCalls: { filters: any; enabled: boolean }[] = [];
let mockCalendarProps: any = {};
let mockUsesNativeHeader = false;

jest.mock('../../src/hooks/useJournal', () => ({
  useJournalEntries: (filters: any, enabled = true) => {
    mockEntryCalls.push({ filters, enabled });
    return {
      entries: enabled
        ? mockEntries.filter(
            (item) =>
              item.entry_date >= filters.startDate &&
              item.entry_date <= filters.endDate
          )
        : [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    };
  },
  useJournalStats: () => ({
    stats: mockStats,
    isError: false,
    refetchStats: jest.fn(),
  }),
  useDeleteJournalEntry: () => ({
    mutateAsync: jest.fn(),
    isPending: false,
  }),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ setOptions: jest.fn(), isFocused: () => true }),
}));

jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));

jest.mock('../../src/hooks/useHeaderActionColors', () => ({
  useHeaderActionColors: () => ({
    defaultColor: '#000000',
    saveColor: '#000000',
  }),
}));

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => mockUsesNativeHeader,
}));

jest.mock('../../src/utils/nativeHeaderDatePicker', () => ({
  setNativeHeaderDatePickerOptions: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

jest.mock('../../src/components/FormInput', () => {
  const ReactModule = require('react');
  const { TextInput } = require('react-native');
  return {
    __esModule: true,
    default: (props: any) => ReactModule.createElement(TextInput, props),
  };
});

jest.mock('../../src/components/journal/JournalEditorModal', () => {
  const ReactModule = require('react');
  const { Text } = require('react-native');
  return {
    JournalEditorModal: ({ initial }: { initial: { entry_date: string } }) =>
      ReactModule.createElement(
        Text,
        { testID: 'journal-editor-modal' },
        initial.entry_date
      ),
  };
});

jest.mock('../../src/components/journal/JournalViewModal', () => ({
  JournalViewModal: () => null,
}));

jest.mock('../../src/components/CalendarSheet', () => {
  const ReactModule = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ReactModule.forwardRef((props: any, ref: any) => {
      mockCalendarProps = props;
      ReactModule.useImperativeHandle(ref, () => ({
        present: jest.fn(),
        dismiss: jest.fn(),
      }));
      return ReactModule.createElement(
        View,
        null,
        ReactModule.createElement(Text, null, 'Journal calendar'),
        ReactModule.createElement(Pressable, {
          accessibilityRole: 'button',
          accessibilityLabel: 'Pick March 5',
          onPress: () => props.onSelectDate('2025-03-05'),
        })
      );
    }),
  };
});

function entry(
  overrides: Partial<JournalEntryResponse> & { id: string }
): JournalEntryResponse {
  return {
    entry_date: todayDayString(),
    entry_time: '08:30',
    category: 'reflection',
    title: 'Stronger than yesterday',
    entry_text: 'Finished my session.',
    tags: [],
    is_draft: false,
    photos: [],
    created_at: '2025-03-04T08:30:00.000Z',
    updated_at: '2025-03-04T08:30:00.000Z',
    ...overrides,
  };
}

describe('JournalScreen', () => {
  beforeEach(async () => {
    await act(async () => {
      await initializeI18n('en');
      await i18n.changeLanguage('en');
    });
    mockEntries = [];
    mockEntryCalls = [];
    mockCalendarProps = {};
    mockUsesNativeHeader = false;
    (setNativeHeaderDatePickerOptions as jest.Mock).mockClear();
    mockStats = {
      totalEntries: 0,
      draftCount: 0,
      weekEntries: 0,
      streakDays: 0,
      wordsWritten: 0,
      photoCount: 0,
      categories: [],
      tags: [],
      last30Days: [],
    };
  });

  it('shows entries for the selected day with the time for each entry', () => {
    mockEntries = [
      entry({ id: 'entry-1' }),
      entry({
        id: 'entry-2',
        entry_time: '21:05',
        title: 'Evening note',
        entry_text: 'A quiet end to the day.',
      }),
      entry({
        id: 'entry-3',
        entry_time: '07:00',
        title: 'Morning note',
      }),
    ];
    const today = todayDayString();
    const screen = render(<JournalScreen />);
    expect(screen.getByText('Stronger than yesterday')).toBeTruthy();
    expect(screen.getByText('Evening note')).toBeTruthy();
    expect(screen.getByText('Morning note')).toBeTruthy();
    expect(
      screen.queryByText('A quiet page is waiting whenever you are.')
    ).toBeNull();
    expect(screen.getByText('8:30 AM')).toBeTruthy();
    expect(screen.getByText('9:05 PM')).toBeTruthy();
    expect(screen.getByText('7:00 AM')).toBeTruthy();

    const timelineCall = mockEntryCalls.find(
      (call) =>
        call.filters.startDate === today && call.filters.endDate === today
    );
    expect(timelineCall).toBeDefined();
    const calendarCall = mockEntryCalls.find(
      (call) => call.filters.startDate !== today
    );
    expect(calendarCall?.enabled).toBe(false);
  });

  it('offers to write for the selected day when the timeline is empty', () => {
    const screen = render(<JournalScreen />);
    expect(screen.getByText('No entries saved on this day.')).toBeTruthy();
    expect(screen.getByText('Write for this day')).toBeTruthy();
    expect(screen.queryByText('+ New entry')).toBeNull();
  });

  it('navigates days with the Diary date bar and writes for the selected day', () => {
    const today = todayDayString();
    const screen = render(<JournalScreen />);
    expect(screen.getByText('No entries saved on this day.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Previous day'));
    fireEvent.press(screen.getByText('Write for this day'));
    expect(screen.getByTestId('journal-editor-modal').props.children).toBe(
      addDaysToDay(today, -1)
    );
  });

  it('filters to the day picked in the calendar sheet and marks days with entries', async () => {
    mockEntries = [entry({ id: 'entry-1', entry_date: '2025-03-04' })];
    const screen = render(<JournalScreen />);
    fireEvent.press(screen.getByLabelText('Choose date'));
    await waitFor(() => {
      const calendarCall = mockEntryCalls.find(
        (call) =>
          call.enabled && call.filters.startDate !== call.filters.endDate
      );
      expect(calendarCall).toBeDefined();
      expect(mockCalendarProps.markedDates).toContain('2025-03-04');
    });
    fireEvent.press(screen.getByLabelText('Pick March 5'));
    expect(screen.getByText('No entries saved on this day.')).toBeTruthy();
    fireEvent.press(screen.getByText('Write for this day'));
    expect(screen.getByTestId('journal-editor-modal').props.children).toBe(
      '2025-03-05'
    );
  });

  it('puts the date controls in the iOS native header instead of a separate row', () => {
    mockUsesNativeHeader = true;
    const screen = render(<JournalScreen />);
    expect(screen.queryByLabelText('Previous day')).toBeNull();
    const call = (setNativeHeaderDatePickerOptions as jest.Mock).mock.calls.at(
      -1
    );
    expect(call?.[1]).toEqual(
      expect.objectContaining({
        headerPresentation: {
          title: 'Journal',
          headerLargeTitleEnabled: true,
        },
        selectedDate: todayDayString(),
        locale: 'en-US',
      })
    );
  });

  it('offers New entry when filters match nothing', async () => {
    const screen = render(<JournalScreen />);
    fireEvent.changeText(
      screen.getByPlaceholderText('Search your thoughts...'),
      'nothing'
    );
    await waitFor(() => {
      expect(
        screen.getByText('No entries match your search or filters.')
      ).toBeTruthy();
    });
    expect(screen.getByText('New entry')).toBeTruthy();
  });
});
