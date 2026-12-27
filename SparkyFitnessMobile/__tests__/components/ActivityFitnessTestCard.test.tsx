import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useQuery } from '@tanstack/react-query';
import ActivityFitnessTestCard from '../../src/components/recording/ActivityFitnessTestCard';
import {
  saveFitnessTestFromActivity,
  useFitnessTestCandidates,
} from '../../src/services/fitnessTestService';

const mockNavigate = jest.fn();
const mockIsFocused = jest.fn(() => true);
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    isFocused: mockIsFocused,
  }),
}));
jest.mock('@tanstack/react-query', () => ({ useQuery: jest.fn() }));
jest.mock('../../src/services/fitnessTestService', () => ({
  saveFitnessTestFromActivity: jest.fn(),
  useFitnessTestCandidates: jest.fn(),
}));
jest.mock('../../src/services/api/exerciseStatsApi', () => ({
  fetchExerciseEntry: jest.fn(),
}));

const run = {
  id: 'entry-1',
  exercise_snapshot: { name: 'Running', category: 'Cardio' },
  activity_sport: 'running',
};

const candidates = {
  exercise_entry_id: 'entry-1',
  test_date: '2026-12-19',
  surface: 'outdoor',
  existing_test_id: null,
  candidates: [
    {
      test_type: '5k',
      distance_meters: 5000,
      duration_seconds: 1500,
      split_distance_meters: null,
      start_seconds: 600,
      end_seconds: 2100,
      result_value: 1500,
      threshold_pace_seconds_per_km: 312,
      equivalent_5k_seconds: 1500,
    },
  ],
};

function given(entry: unknown, answer: unknown) {
  jest.mocked(useQuery).mockReturnValue({ data: entry } as never);
  jest
    .mocked(useFitnessTestCandidates)
    .mockReturnValue({ data: answer } as never);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockIsFocused.mockReturnValue(true);
});

it('offers a synced run as a fitness test and saves the chosen one', async () => {
  given(run, candidates);
  jest
    .mocked(saveFitnessTestFromActivity)
    .mockResolvedValue({ id: 'test-1' } as never);
  render(<ActivityFitnessTestCard exerciseEntryId="entry-1" unit="km" />);
  expect(screen.getByText('Use as a fitness test')).toBeTruthy();
  expect(screen.getByText('5K in 25:00')).toBeTruthy();
  fireEvent.press(screen.getByTestId('activity-fitness-test-save-5k'));
  await waitFor(() =>
    expect(mockNavigate).toHaveBeenCalledWith('FitnessTestResult', {
      id: 'test-1',
    })
  );
  expect(saveFitnessTestFromActivity).toHaveBeenCalledWith({
    exercise_entry_id: 'entry-1',
    test_type: '5k',
  });
});

it('keeps the save but stays put when the screen was left meanwhile', async () => {
  given(run, candidates);
  let finishSave: (value: { id: string }) => void = () => undefined;
  jest.mocked(saveFitnessTestFromActivity).mockReturnValue(
    new Promise((resolve) => {
      finishSave = resolve as typeof finishSave;
    }) as never
  );
  render(<ActivityFitnessTestCard exerciseEntryId="entry-1" unit="km" />);
  fireEvent.press(screen.getByTestId('activity-fitness-test-save-5k'));
  await waitFor(() => expect(saveFitnessTestFromActivity).toHaveBeenCalled());
  // The person leaves while the save is still pending.
  mockIsFocused.mockReturnValue(false);
  finishSave({ id: 'test-1' });
  await waitFor(() => expect(mockIsFocused).toHaveBeenCalled());
  expect(mockNavigate).not.toHaveBeenCalled();
});

it('shows nothing for a run that already counts as a test', () => {
  given(run, { ...candidates, existing_test_id: 'test-1' });
  render(<ActivityFitnessTestCard exerciseEntryId="entry-1" unit="km" />);
  expect(screen.queryByTestId('activity-fitness-test-card')).toBeNull();
});

it('shows nothing when the run holds no test', () => {
  given(run, { ...candidates, candidates: [] });
  render(<ActivityFitnessTestCard exerciseEntryId="entry-1" unit="km" />);
  expect(screen.queryByTestId('activity-fitness-test-card')).toBeNull();
});

it('does not ask for candidates for anything but a run', () => {
  given({ ...run, activity_sport: 'cycling' }, undefined);
  render(<ActivityFitnessTestCard exerciseEntryId="entry-1" unit="km" />);
  expect(useFitnessTestCandidates).toHaveBeenCalledWith('entry-1', false);
  expect(screen.queryByTestId('activity-fitness-test-card')).toBeNull();
});
