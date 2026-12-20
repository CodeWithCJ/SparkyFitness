import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';

import WorkoutNotesCard, {
  WorkoutNotesForEntry,
} from '../../src/components/WorkoutNotesCard';
import { updateExerciseEntryNotes } from '../../src/services/api/exerciseApi';
import { fetchExerciseEntry } from '../../src/services/api/exerciseStatsApi';
import { cardioSessionDetailQueryKey } from '../../src/hooks/queryKeys';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/services/api/exerciseApi');
jest.mock('../../src/services/api/exerciseStatsApi');
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

const mockedUpdate = jest.mocked(updateExerciseEntryNotes);
const mockedFetch = jest.mocked(fetchExerciseEntry);

const newClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

const renderCard = (
  props: Partial<React.ComponentProps<typeof WorkoutNotesCard>> = {}
) =>
  render(
    <QueryClientProvider client={newClient()}>
      <WorkoutNotesCard
        exerciseEntryId="entry-1"
        entryDate="2026-12-01"
        notes="Source: HealthKit, Activity Type: running"
        synced
        {...props}
      />
    </QueryClientProvider>
  );

beforeAll(async () => {
  await initializeI18n();
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('WorkoutNotesCard', () => {
  it('shows the stored note as it is, the automatic one included', () => {
    renderCard();
    expect(
      screen.getByText('Source: HealthKit, Activity Type: running')
    ).toBeTruthy();
    expect(screen.getByText('Edit note')).toBeTruthy();
  });

  it('offers to add a note when there is none', () => {
    renderCard({ notes: null });
    expect(screen.getByText('No notes yet.')).toBeTruthy();
    expect(screen.getByText('Add note')).toBeTruthy();
  });

  it('saves only the notes, and tells a synced workout the note is kept', async () => {
    mockedUpdate.mockResolvedValue({} as never);
    const onSaved = jest.fn();
    renderCard({ onSaved });
    fireEvent.press(screen.getByTestId('workout-notes-edit'));
    expect(
      screen.getByText('Your note stays when this workout syncs again.')
    ).toBeTruthy();
    fireEvent.changeText(
      screen.getByTestId('workout-notes-input'),
      '  Easy pace, new shoes  '
    );
    fireEvent.press(screen.getByTestId('workout-notes-save'));
    await waitFor(() =>
      expect(mockedUpdate).toHaveBeenCalledWith(
        'entry-1',
        'Easy pace, new shoes'
      )
    );
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith('Easy pace, new shoes')
    );
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', text1: 'Note saved' })
    );
  });

  it("sends a cleared note as '' so the server does not keep the old one", async () => {
    mockedUpdate.mockResolvedValue({} as never);
    renderCard({ notes: 'Old note' });
    fireEvent.press(screen.getByTestId('workout-notes-edit'));
    fireEvent.changeText(screen.getByTestId('workout-notes-input'), '   ');
    fireEvent.press(screen.getByTestId('workout-notes-save'));
    await waitFor(() =>
      expect(mockedUpdate).toHaveBeenCalledWith('entry-1', '')
    );
  });

  it('does not call the server when nothing changed', async () => {
    renderCard({ notes: 'Same' });
    fireEvent.press(screen.getByTestId('workout-notes-edit'));
    fireEvent.press(screen.getByTestId('workout-notes-save'));
    await waitFor(() =>
      expect(screen.queryByTestId('workout-notes-input')).toBeNull()
    );
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('keeps the editor and the text open when the save fails', async () => {
    mockedUpdate.mockRejectedValue(new Error('offline'));
    const onSaved = jest.fn();
    renderCard({ onSaved });
    fireEvent.press(screen.getByTestId('workout-notes-edit'));
    fireEvent.changeText(screen.getByTestId('workout-notes-input'), 'Windy');
    fireEvent.press(screen.getByTestId('workout-notes-save'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(screen.getByTestId('workout-notes-input').props.value).toBe('Windy');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('hides the synced hint for a workout logged in the app', () => {
    renderCard({ synced: false });
    fireEvent.press(screen.getByTestId('workout-notes-edit'));
    expect(
      screen.queryByText('Your note stays when this workout syncs again.')
    ).toBeNull();
  });
});

describe('WorkoutNotesForEntry', () => {
  it('reads the entry and writes a saved note back into its cache', async () => {
    mockedFetch
      .mockResolvedValueOnce({
        id: 'entry-1',
        entry_date: '2026-12-01',
        source: 'HealthKit',
        notes: null,
      } as never)
      // The save also refreshes the day, which reads the entry again; held
      // pending here so the test sees the note written into the cache at once.
      .mockReturnValue(new Promise(() => {}));
    mockedUpdate.mockResolvedValue({} as never);
    const client = newClient();
    render(
      <QueryClientProvider client={client}>
        <WorkoutNotesForEntry exerciseEntryId="entry-1" />
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.getByText('Add note')).toBeTruthy());
    fireEvent.press(screen.getByTestId('workout-notes-edit'));
    expect(
      screen.getByText('Your note stays when this workout syncs again.')
    ).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('workout-notes-input'), 'Hilly');
    fireEvent.press(screen.getByTestId('workout-notes-save'));
    await waitFor(() =>
      expect(
        client.getQueryData<{ notes: string }>(
          cardioSessionDetailQueryKey('entry', 'entry-1')
        )?.notes
      ).toBe('Hilly')
    );
  });

  it('shows nothing until the entry has loaded', () => {
    mockedFetch.mockReturnValue(new Promise(() => {}));
    render(
      <QueryClientProvider client={newClient()}>
        <WorkoutNotesForEntry exerciseEntryId="entry-1" />
      </QueryClientProvider>
    );
    expect(screen.queryByTestId('workout-notes-card')).toBeNull();
  });
});
