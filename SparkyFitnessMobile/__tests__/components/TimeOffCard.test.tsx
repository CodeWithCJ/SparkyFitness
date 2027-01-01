import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type {
  TrainingBreak,
  TrainingBreaksResponse,
  TrainingBreakStatus,
} from '@workspace/shared';
import TimeOffCard from '../../src/components/timeOff/TimeOffCard';

const mockNavigate = jest.fn();
const mockMutate = jest.fn();
let mockData: TrainingBreaksResponse | undefined;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/hooks/useTrainingBreaks', () => ({
  useTrainingBreaks: () => ({ data: mockData, refetch: jest.fn() }),
  useTrainingBreakMutation: () => ({ mutate: mockMutate, isPending: false }),
}));
jest.mock('../../src/services/runProgramService', () => ({
  useRunProgram: () => ({ program: null }),
}));

const status = (
  over: Partial<TrainingBreakStatus> = {}
): TrainingBreakStatus => ({
  phase: 'none',
  break_id: null,
  quiet: false,
  check_due: false,
  back_on: null,
  plan: null,
  lift_ease: null,
  handled_on: null,
  ...over,
});
const item = (over: Partial<TrainingBreak> = {}): TrainingBreak => ({
  id: 'b1',
  reason: 'away',
  start_date: '2026-12-10',
  end_date: '2026-12-16',
  activity: 'none',
  checked_on: null,
  cleared_on: null,
  return_choice: null,
  resolved_on: null,
  return_program_id: null,
  return_run_target: null,
  ...over,
});
const data = (over: Partial<TrainingBreaksResponse> = {}) => ({
  today: '2026-12-12',
  breaks: [item()],
  status: status({ phase: 'off', break_id: 'b1', quiet: true }),
  ask_break_for: null,
  ...over,
});

const show = async (variant: 'diary' | 'page' = 'diary', offerStart = true) => {
  render(<TimeOffCard variant={variant} offerStart={offerStart} />);
  await act(async () => {});
};

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockData = data();
});

test('shows nothing before it has loaded, or on a server without it', async () => {
  mockData = undefined;
  await show();
  expect(screen.queryByTestId('time-off-card')).toBeNull();
});

test('one line while off, with a way back and a way to extend', async () => {
  await show();
  expect(screen.getByText(/Time off until .*16/)).toBeTruthy();
  fireEvent.press(screen.getByText("I'm back"));
  expect(mockMutate).toHaveBeenCalledWith({
    type: 'checkIn',
    id: 'b1',
    stillOff: false,
  });
  fireEvent.press(screen.getByText('Extend'));
  expect(mockNavigate).toHaveBeenCalledWith('TimeOff', { breakId: 'b1' });
});

test('asks someone who was sick whether they feel better first', async () => {
  mockData = data({
    today: '2026-12-17',
    breaks: [item({ reason: 'sick' })],
    status: status({ phase: 'askBetter', break_id: 'b1', quiet: true }),
  });
  await show();
  expect(
    screen.getByText('No fever for a day, and feeling better?')
  ).toBeTruthy();
  expect(screen.queryByText('Come back gently')).toBeNull();
  fireEvent.press(screen.getByText('Not yet'));
  expect(mockMutate).toHaveBeenCalledWith({
    type: 'checkIn',
    id: 'b1',
    stillOff: true,
  });
});

test('says what coming back gently changes', async () => {
  mockData = data({
    today: '2026-12-17',
    status: status({
      phase: 'choose',
      break_id: 'b1',
      quiet: true,
      plan: {
        days: 7,
        runs: { count: 1, percent: 0, easy_only: true },
        lifts: { kind: 'oneSetFewer', load_factor: 1, days: 7 },
      },
    }),
  });
  await show();
  expect(
    screen.getByText('Your first strength session has one set fewer.')
  ).toBeTruthy();
  // No run program, so nothing is said about runs.
  expect(screen.queryByText(/next workout/)).toBeNull();
  fireEvent.press(screen.getByText('Come back gently'));
  expect(mockMutate).toHaveBeenCalledWith({
    type: 'return',
    id: 'b1',
    choice: 'ease',
  });
});

test('asks "Taking a break?" once for a quiet spell', async () => {
  mockData = data({
    breaks: [],
    status: status(),
    ask_break_for: '2026-12-07',
  });
  await show();
  fireEvent.press(screen.getByText('No'));
  expect(screen.queryByText('Taking a break?')).toBeNull();
  screen.unmount();
  await show();
  expect(screen.queryByText('Taking a break?')).toBeNull();
});

test('starts time off only where asked to, and removes past time off on a page', async () => {
  mockData = data({ today: '2026-12-30', status: status() });
  await show('diary', false);
  expect(screen.queryByTestId('time-off-card')).toBeNull();
  screen.unmount();
  await show('page');
  fireEvent.press(screen.getByTestId('time-off-start'));
  expect(mockNavigate).toHaveBeenCalledWith('TimeOff');
  fireEvent.press(screen.getByLabelText('Remove this time off'));
  expect(mockMutate).toHaveBeenCalledWith({ type: 'delete', id: 'b1' });
});
