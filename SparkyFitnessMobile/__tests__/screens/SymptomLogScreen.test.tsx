import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import SymptomLogScreen from '../../src/screens/SymptomLogScreen';
import {
  useSymptomActions,
  useSymptomDefinitions,
  useSymptomEntriesDetailed,
  useSymptomEntry,
} from '../../src/hooks/useSymptoms';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';

type ScreenProps = RootStackScreenProps<'SymptomLog'>;

jest.mock('../../src/hooks/useSymptoms', () => ({
  useSymptomActions: jest.fn(),
  useSymptomDefinitions: jest.fn(),
  useSymptomEntriesDetailed: jest.fn(),
  useSymptomEntry: jest.fn(),
}));

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ getQueryData: () => undefined }),
}));

jest.mock('../../src/components/CalendarSheet', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ReactModule.forwardRef(
      (
        props: { onSelectDate: (day: string) => void },
        ref: React.Ref<unknown>
      ) => {
        ReactModule.useImperativeHandle(ref, () => ({
          present: jest.fn(),
          dismiss: jest.fn(),
        }));
        mockCalendarProps = props;
        return <View testID="calendar-sheet" />;
      }
    ),
  };
});

jest.mock('../../src/components/TimeSheet', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    dateToTimeString: (d: Date) =>
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    default: ReactModule.forwardRef(
      (
        props: { onSelectTime: (time: string) => void },
        ref: React.Ref<unknown>
      ) => {
        ReactModule.useImperativeHandle(ref, () => ({
          present: jest.fn(),
          dismiss: jest.fn(),
        }));
        mockTimeProps = props;
        return <View testID="time-sheet" />;
      }
    ),
  };
});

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

let mockCalendarProps: { onSelectDate: (day: string) => void } | undefined;
let mockTimeProps: { onSelectTime: (time: string) => void } | undefined;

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

const logMutateAsync = jest.fn().mockResolvedValue(undefined);
const saveDefinitionMutateAsync = jest.fn();

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

const renderScreen = () =>
  render(
    <SafeAreaProvider initialMetrics={{ insets, frame }}>
      <SymptomLogScreen
        navigation={mockNavigation}
        route={{ key: 'SymptomLog', name: 'SymptomLog', params: undefined }}
      />
    </SafeAreaProvider>
  );

// Names the symptom, turns on episode tracking and saves.
const logEpisode = async (screen: ReturnType<typeof renderScreen>) => {
  fireEvent.changeText(
    screen.getByPlaceholderText('Or type custom symptom...'),
    'Headache'
  );
  fireEvent(screen.getByRole('switch'), 'valueChange', true);
};

const save = async (screen: ReturnType<typeof renderScreen>) => {
  await act(async () => {
    // The header title shares the label; the footer button comes last.
    fireEvent.press(screen.getAllByText('Log Symptom').slice(-1)[0]);
  });
};

describe('SymptomLogScreen back-dating', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [],
      isLoaded: true,
    });
    (useSymptomEntriesDetailed as jest.Mock).mockReturnValue({ entries: [] });
    (useSymptomEntry as jest.Mock).mockReturnValue({
      entry: null,
      isLoading: false,
    });
    (useSymptomActions as jest.Mock).mockReturnValue({
      saveDefinition: {
        mutateAsync: saveDefinitionMutateAsync,
        isPending: false,
      },
      logEntry: { mutateAsync: logMutateAsync, isPending: false },
      updateEntry: { mutateAsync: jest.fn(), isPending: false },
      endEpisode: { mutateAsync: jest.fn(), isPending: false },
      removeEntry: { mutateAsync: jest.fn(), isPending: false },
    });
  });

  it('alphabetizes the chips within each symptom logging section', () => {
    const screen = renderScreen();
    const chips = screen.getAllByText(
      /^(Acid Reflux \/ GERD|Bloating|Headache|Abdomen|Head|Lower back|Burning|Cramping|Throbbing|Aura|Confusion|Vomiting|Aged cheese|Alcohol|Poor sleep)$/
    );

    expect(chips.map((chip) => chip.props.children)).toEqual([
      'Acid Reflux / GERD',
      'Bloating',
      'Headache',
      'Vomiting',
      'Abdomen',
      'Head',
      'Lower back',
      'Burning',
      'Cramping',
      'Throbbing',
      'Aura',
      'Confusion',
      'Vomiting',
      'Aged cheese',
      'Alcohol',
      'Poor sleep',
    ]);
  });

  it('offers a -1d chip that starts the episode a day ago and lets the server pick the day', async () => {
    const screen = renderScreen();
    await logEpisode(screen);

    const before = Date.now();
    fireEvent.press(screen.getByText('-1d'));
    await save(screen);

    const body = logMutateAsync.mock.calls[0][0];
    const startedMs = new Date(body.started_at).getTime();
    expect(startedMs).toBeGreaterThanOrEqual(
      before - 24 * 60 * 60 * 1000 - 5000
    );
    expect(startedMs).toBeLessThanOrEqual(
      Date.now() - 24 * 60 * 60 * 1000 + 5000
    );
    expect(body.entry_date).toBeUndefined();
  });

  it('starts the episode on a picked date and time', async () => {
    const screen = renderScreen();
    await logEpisode(screen);

    act(() => mockCalendarProps?.onSelectDate('2020-03-05'));
    act(() => mockTimeProps?.onSelectTime('08:30'));
    await save(screen);

    const started = new Date(logMutateAsync.mock.calls[0][0].started_at);
    expect(started.getFullYear()).toBe(2020);
    expect(started.getMonth()).toBe(2);
    expect(started.getDate()).toBe(5);
    expect(started.getHours()).toBe(8);
    expect(started.getMinutes()).toBe(30);
  });

  it('clamps a picked start in the future to now', async () => {
    const screen = renderScreen();
    await logEpisode(screen);

    const before = Date.now();
    act(() => mockCalendarProps?.onSelectDate('2999-01-01'));
    await save(screen);

    const startedMs = new Date(
      logMutateAsync.mock.calls[0][0].started_at
    ).getTime();
    // Clamped to now, which is the minute the form already showed.
    expect(startedMs).toBeGreaterThanOrEqual(before - 60 * 1000);
    expect(startedMs).toBeLessThanOrEqual(Date.now());
  });

  it('keeps the diary day when the start was not moved', async () => {
    // Freeze only Date so a midnight rollover cannot split the expected day
    // from the day the screen computes while rendering.
    jest.useFakeTimers({
      now: new Date(2024, 5, 15, 12, 0, 0),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    try {
      const screen = renderScreen();
      await logEpisode(screen);
      await save(screen);

      expect(logMutateAsync.mock.calls[0][0].entry_date).toBe('2024-06-15');
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the diary day when the time sheet is confirmed unchanged', async () => {
    jest.useFakeTimers({
      now: new Date(2024, 5, 15, 12, 0, 0),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    try {
      const screen = renderScreen();
      await logEpisode(screen);
      // Done on the sheet with the time it already showed.
      act(() => mockTimeProps?.onSelectTime('12:00'));
      await save(screen);

      expect(logMutateAsync.mock.calls[0][0].entry_date).toBe('2024-06-15');
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the diary day when a changed start is put back', async () => {
    jest.useFakeTimers({
      now: new Date(2024, 5, 15, 12, 0, 0),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    try {
      const screen = renderScreen();
      await logEpisode(screen);
      act(() => mockCalendarProps?.onSelectDate('2024-06-10'));
      act(() => mockCalendarProps?.onSelectDate('2024-06-15'));
      await save(screen);

      expect(logMutateAsync.mock.calls[0][0].entry_date).toBe('2024-06-15');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('SymptomLogScreen symptom chips', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (useSymptomEntriesDetailed as jest.Mock).mockReturnValue({ entries: [] });
    (useSymptomEntry as jest.Mock).mockReturnValue({
      entry: null,
      isLoading: false,
    });
    (useSymptomActions as jest.Mock).mockReturnValue({
      saveDefinition: {
        mutateAsync: saveDefinitionMutateAsync,
        isPending: false,
      },
      logEntry: { mutateAsync: logMutateAsync, isPending: false },
      updateEntry: { mutateAsync: jest.fn(), isPending: false },
      endEpisode: { mutateAsync: jest.fn(), isPending: false },
      removeEntry: { mutateAsync: jest.fn(), isPending: false },
    });
  });

  const definition = (over: Record<string, unknown>) => ({
    id: 'def-1',
    name: 'migraine',
    display_name: 'Migraine',
    template: 'pain',
    category: 'head',
    scale_type: '1-10',
    is_episodic: true,
    is_glp1_flagged: false,
    is_pinned: false,
    is_archived: false,
    sections: null,
    custom_field_defs: [],
    ...over,
  });

  it('leaves hidden symptoms out and lists each symptom once, pinned first', () => {
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      isLoaded: true,
      definitions: [
        definition({
          id: 'def-hay',
          name: 'hay_fever',
          display_name: 'Hay fever',
          is_archived: true,
        }),
        definition({
          id: 'def-rash',
          name: 'rash',
          display_name: 'Rash',
          is_pinned: true,
        }),
      ],
    });
    const screen = renderScreen();

    expect(screen.queryByText('Hay fever')).toBeNull();
    expect(screen.queryByText('hay_fever')).toBeNull();
    expect(screen.getAllByText('Rash')).toHaveLength(1);
    expect(screen.getAllByText('Headache')).toHaveLength(1);
    // The pinned symptom comes first among the chips.
    const labels = screen
      .getAllByText(/^(Rash|Headache|Migraine)$/)
      .map((n) => n.props.children);
    expect(labels[0]).toBe('Rash');
  });

  it('saves a built-in as a definition on its first log and sends its id', async () => {
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [],
      isLoaded: true,
    });
    saveDefinitionMutateAsync.mockResolvedValue({ id: 'new-def' });
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Headache'));
    await save(screen);

    expect(saveDefinitionMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'headache', display_name: 'Headache' })
    );
    expect(logMutateAsync.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        symptom_id: 'new-def',
        symptom_name_snapshot: 'Headache',
      })
    );
  });

  it('waits for the saved symptoms to load before logging a picked built-in', async () => {
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [],
      isLoaded: false,
    });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Headache'));
    await save(screen);

    expect(alertSpy).toHaveBeenCalled();
    expect(saveDefinitionMutateAsync).not.toHaveBeenCalled();
    expect(logMutateAsync).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('saves the definition once when Save is pressed again while it is pending', async () => {
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [],
      isLoaded: true,
    });
    let finish: (v: { id: string }) => void = () => {};
    saveDefinitionMutateAsync.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Headache'));
    const button = screen.getAllByText('Log Symptom').slice(-1)[0];
    fireEvent.press(button);
    // Past the footer's 700 ms press window, so only the in-flight guard stops it.
    const realNow = Date.now();
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(realNow + 5000);
    fireEvent.press(button);
    nowSpy.mockRestore();
    await act(async () => {
      finish({ id: 'new-def' });
    });

    expect(saveDefinitionMutateAsync).toHaveBeenCalledTimes(1);
    expect(logMutateAsync).toHaveBeenCalledTimes(1);
  });

  it('refuses to log a picked symptom that was hidden while the list loaded', async () => {
    const mock = useSymptomDefinitions as jest.Mock;
    mock.mockReturnValue({ definitions: [], isLoaded: false });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Headache'));
    mock.mockReturnValue({
      definitions: [
        definition({
          id: 'def-h',
          name: 'headache',
          display_name: 'Headache',
          is_archived: true,
        }),
      ],
      isLoaded: true,
    });
    screen.rerender(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <SymptomLogScreen
          navigation={mockNavigation}
          route={{ key: 'SymptomLog', name: 'SymptomLog', params: undefined }}
        />
      </SafeAreaProvider>
    );
    await save(screen);

    expect(alertSpy).toHaveBeenCalled();
    expect(logMutateAsync).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });
});

describe('SymptomLogScreen Bristol type and quick-log time', () => {
  const updateMutateAsync = jest.fn().mockResolvedValue(undefined);

  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [],
      isLoaded: true,
    });
    (useSymptomEntriesDetailed as jest.Mock).mockReturnValue({ entries: [] });
    (useSymptomEntry as jest.Mock).mockReturnValue({
      entry: null,
      isLoading: false,
    });
    saveDefinitionMutateAsync.mockResolvedValue({ id: 'new-def' });
    (useSymptomActions as jest.Mock).mockReturnValue({
      saveDefinition: {
        mutateAsync: saveDefinitionMutateAsync,
        isPending: false,
      },
      logEntry: { mutateAsync: logMutateAsync, isPending: false },
      updateEntry: { mutateAsync: updateMutateAsync, isPending: false },
      endEpisode: { mutateAsync: jest.fn(), isPending: false },
      removeEntry: { mutateAsync: jest.fn(), isPending: false },
    });
  });

  it('offers no Bristol picker for a symptom that is not a bowel symptom', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Headache'));

    expect(screen.queryByText('Bristol stool type')).toBeNull();
  });

  it('saves the chosen Bristol type for a bowel symptom', async () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Diarrhea'));

    expect(screen.getByText('Bristol stool type')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Bristol type 6'));
    await save(screen);

    expect(logMutateAsync.mock.calls[0][0].bristol_type).toBe(6);
  });

  it('lets a chosen Bristol type be taken back by tapping it again', async () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Diarrhea'));

    fireEvent.press(screen.getByLabelText('Bristol type 6'));
    fireEvent.press(screen.getByLabelText('Bristol type 6'));
    await save(screen);

    expect(logMutateAsync.mock.calls[0][0].bristol_type).toBeNull();
  });

  it('sends no Bristol type for a symptom without the section', async () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Headache'));
    await save(screen);

    expect(logMutateAsync.mock.calls[0][0].bristol_type).toBeNull();
  });

  it('keeps today and the current time for a quick log nobody dated', async () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Headache'));
    fireEvent(screen.getByRole('switch'), 'valueChange', false);
    await save(screen);

    const body = logMutateAsync.mock.calls[0][0];
    expect(body.logged_at).toBeUndefined();
    expect(body.entry_date).toEqual(expect.any(String));
  });

  it('saves an untouched quick log for another day at the midday it shows', async () => {
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <SymptomLogScreen
          navigation={mockNavigation}
          route={{
            key: 'SymptomLog',
            name: 'SymptomLog',
            params: { date: '2020-03-05' },
          }}
        />
      </SafeAreaProvider>
    );
    fireEvent.press(screen.getByText('Headache'));
    fireEvent(screen.getByRole('switch'), 'valueChange', false);
    await save(screen);

    const body = logMutateAsync.mock.calls[0][0];
    expect(body.entry_date).toBe('2020-03-05');
    expect(body.logged_at).toBe(new Date('2020-03-05T12:00:00').toISOString());
  });

  it('logs a quick symptom at a picked date and time and lets the server pick the day', async () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Headache'));
    fireEvent(screen.getByRole('switch'), 'valueChange', false);

    act(() => mockCalendarProps?.onSelectDate('2020-03-05'));
    act(() => mockTimeProps?.onSelectTime('23:10'));
    await save(screen);

    const body = logMutateAsync.mock.calls[0][0];
    const at = new Date(body.logged_at);
    expect(at.getFullYear()).toBe(2020);
    expect(at.getMonth()).toBe(2);
    expect(at.getDate()).toBe(5);
    expect(at.getHours()).toBe(23);
    expect(at.getMinutes()).toBe(10);
    expect(body.entry_date).toBeUndefined();
    expect(body.started_at).toBeNull();
  });

  it('puts the time back to now with the Now button', async () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Headache'));
    fireEvent(screen.getByRole('switch'), 'valueChange', false);
    act(() => mockCalendarProps?.onSelectDate('2020-03-05'));

    fireEvent.press(screen.getByText('Now'));
    await save(screen);

    // Now is the current instant, so the server derives today's day from it.
    const body = logMutateAsync.mock.calls[0][0];
    expect(
      Math.abs(Date.now() - new Date(body.logged_at).getTime())
    ).toBeLessThan(60_000);
    expect(body.entry_date).toBeUndefined();
  });

  it('shows a saved Bristol type and moment when editing, and saves them unchanged', async () => {
    (useSymptomEntry as jest.Mock).mockReturnValue({
      entry: {
        id: 'entry-1',
        symptom_id: 'def-d',
        symptom_name_snapshot: 'Diarrhea',
        severity: 4,
        entry_date: '2026-12-01',
        logged_at: '2026-12-01T21:40:00.000Z',
        started_at: null,
        ended_at: null,
        body_locations: [],
        qualities: [],
        associated_symptoms: [],
        triggers: [],
        impact: null,
        context_text: null,
        bristol_type: 5,
        treatments: [],
      },
      isLoading: false,
    });
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <SymptomLogScreen
          navigation={mockNavigation}
          route={{
            key: 'SymptomLog',
            name: 'SymptomLog',
            params: { entryId: 'entry-1' },
          }}
        />
      </SafeAreaProvider>
    );

    expect(screen.getByText('Bristol stool type')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getAllByText('Save').slice(-1)[0]);
    });

    const body =
      updateMutateAsync.mock.calls[0][1] ??
      updateMutateAsync.mock.calls[0][0].body;
    expect(body.bristol_type).toBe(5);
    expect(body.logged_at).toBe('2026-12-01T21:40:00.000Z');
    // The moment is unchanged, so the stored diary day is kept.
    expect(body.entry_date).toBe('2026-12-01');
  });
});
