import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { GymResponse } from '@workspace/shared';

import GymFitNotice from '../../src/components/GymFitNotice';
import WorkoutGymBar from '../../src/components/WorkoutGymBar';
import { useActiveWorkoutStore } from '../../src/stores/activeWorkoutStore';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import { initializeI18n } from '../../src/localization/i18n';
import { startingGymId } from '../../src/utils/gyms';

let mockGyms: GymResponse[] = [];
jest.mock('../../src/hooks/useGyms', () => ({
  useGyms: () => ({ gyms: mockGyms }),
}));

const gym = (over: Partial<GymResponse> = {}): GymResponse => ({
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Home',
  equipment: ['dumbbell'],
  features: [],
  max_dumbbell_kg: null,
  is_default: true,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  ...over,
});

const startSession = (createdByLiveStart = true) =>
  useActiveWorkoutStore.setState({
    sessionId: 's1',
    createdByLiveStart,
    session: {
      id: 's1',
      type: 'preset',
      location: null,
      exercises: [],
    } as unknown as ReturnType<
      typeof useActiveWorkoutStore.getState
    >['session'],
  });

const session = () => useActiveWorkoutStore.getState().session;

beforeAll(async () => {
  await initializeI18n();
});

beforeEach(() => {
  mockGyms = [
    gym(),
    gym({
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Work',
      is_default: false,
    }),
  ];
  useAppPreferencesStore.setState({ workoutGymChoice: null, gymKeptKeys: [] });
  startSession();
});

describe('startingGymId', () => {
  it('takes the last choice, else the default, else nothing', () => {
    expect(startingGymId(mockGyms[1].id, mockGyms)).toBe(mockGyms[1].id);
    expect(startingGymId('gone', mockGyms)).toBe(mockGyms[0].id);
    expect(startingGymId('none', mockGyms)).toBeNull();
    expect(startingGymId(null, [])).toBeNull();
  });
});

describe('WorkoutGymBar', () => {
  it('starts a new workout at the default gym and names its location', () => {
    render(<WorkoutGymBar />);
    expect(session()?.location).toBe('Home');
    fireEvent.press(screen.getByText('Work'));
    expect(session()?.location).toBe('Work');
    expect(useAppPreferencesStore.getState().workoutGymChoice).toBe(
      mockGyms[1].id
    );
  });

  it('leaves a resumed workout as it was saved', () => {
    startSession(false);
    render(<WorkoutGymBar />);
    expect(session()?.location).toBeNull();
  });

  it('shows nothing when no gym is saved', () => {
    mockGyms = [];
    render(<WorkoutGymBar />);
    expect(screen.queryByText('At:')).toBeNull();
  });
});

describe('GymFitNotice', () => {
  const show = (name: string, equipment: string[], onSwap = jest.fn()) => {
    render(<WorkoutGymBar />);
    render(
      <GymFitNotice
        entryId="e1"
        exerciseName={name}
        equipment={equipment}
        onSwap={onSwap}
      />
    );
    return onSwap;
  };

  it('marks an exercise the gym cannot do, until Keep it', () => {
    const onSwap = show('Barbell Bench Press', ['barbell']);
    expect(screen.getByText(/Not at Home: needs/)).toBeTruthy();
    fireEvent.press(screen.getByText('Swap for today'));
    expect(onSwap).toHaveBeenCalled();
    fireEvent.press(screen.getByText('Keep it'));
    expect(screen.queryByText(/Not at Home/)).toBeNull();
  });

  it('says nothing about an exercise the gym can do', () => {
    show('Dumbbell Floor Press', ['dumbbell']);
    expect(screen.queryByText(/Not at/)).toBeNull();
  });
});
