import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { programStatus } from '@workspace/shared';
import RunProgramCalendar from '../../src/components/recording/RunProgramCalendar';

const mockGarminLinked = jest.fn(() => false);
const mockSendProgram = jest.fn();
jest.mock('../../src/hooks/useGarminWorkoutPush', () => ({
  useGarminLinked: () => mockGarminLinked(),
  useSendRunWeekToGarmin: () => ({ mutate: mockSendProgram, isPending: false }),
}));

let mockSentThrough: string | null = null;
jest.mock('../../src/hooks/useGarminProgramSent', () => ({
  useGarminProgramSentThrough: () => mockSentThrough,
}));

beforeEach(() => {
  mockGarminLinked.mockReturnValue(false);
  mockSentThrough = null;
  mockSendProgram.mockClear();
});

const status = programStatus({ programId: 'beginner5k', next: 0 })!;
// 2026-10-12 is a Monday.
const today = '2026-10-12';
const days = { days: [1, 3, 5], startDay: null, endDay: null };

test('asks for run days when none are chosen', () => {
  render(
    <RunProgramCalendar
      status={status}
      schedule={{ days: [], startDay: null, endDay: null }}
      doneDay={null}
      today={today}
    />
  );
  expect(screen.getByText(/Pick your workout days/)).toBeTruthy();
});

test('lists the next runs with their dates and the finish day, and shows them all on request', () => {
  render(
    <RunProgramCalendar
      status={status}
      schedule={days}
      doneDay={null}
      today={today}
    />
  );
  expect(screen.getAllByText(/Week \d, run \d/).length).toBe(4);
  expect(screen.getByText(/Finishes on/)).toBeTruthy();
  fireEvent.press(screen.getByText('Show all 27'));
  expect(screen.getAllByText(/Week \d, run \d/).length).toBe(27);
});

test('says whether the program fits before the goal date', () => {
  const { rerender } = render(
    <RunProgramCalendar
      status={status}
      schedule={{ ...days, endDay: '2027-03-01' }}
      doneDay={null}
      today={today}
    />
  );
  expect(screen.getByTestId('run-program-fit-badge')).toHaveTextContent(
    /^On track \(\+\d+ days?\)$/
  );
  expect(screen.queryByText(/On track: you finish on/)).toBeNull();

  rerender(
    <RunProgramCalendar
      status={status}
      schedule={{ ...days, endDay: '2026-11-01' }}
      doneDay={null}
      today={today}
    />
  );
  expect(
    screen.getByText(/after your goal date. Add a workout day/)
  ).toBeTruthy();
  expect(
    screen.getByText(/workouts do not fit before your goal date/)
  ).toBeTruthy();
});

test('shows nothing once the program is finished', () => {
  render(
    <RunProgramCalendar
      status={programStatus({ programId: 'beginner5k', next: 27 })!}
      schedule={days}
      doneDay={null}
      today={today}
    />
  );
  expect(screen.queryByTestId('run-program-calendar')).toBeNull();
});

test('draws a timeline with the next workout highlighted', () => {
  render(
    <RunProgramCalendar
      status={status}
      schedule={days}
      doneDay={null}
      today={today}
    />
  );
  expect(screen.getByText('Workout timeline')).toBeTruthy();
  const first = screen.getByTestId(`run-program-timeline-${status.done}`);
  expect(first).toHaveTextContent(/Week \d, run \d/);
  expect(first).toHaveTextContent(/\d+ min/);
});

test('offers to send every remaining run to Garmin when linked', () => {
  mockGarminLinked.mockReturnValue(true);
  render(
    <RunProgramCalendar
      status={status}
      schedule={days}
      doneDay={null}
      today={today}
    />
  );
  fireEvent.press(screen.getByTestId('run-program-send-all-to-garmin'));
  expect(mockSendProgram).toHaveBeenCalledWith(false);
  fireEvent.press(
    screen.getByTestId('run-program-send-all-to-garmin-treadmill')
  );
  expect(mockSendProgram).toHaveBeenCalledWith(true);
});

test('hides the send buttons when Garmin is not linked', () => {
  render(
    <RunProgramCalendar
      status={status}
      schedule={days}
      doneDay={null}
      today={today}
    />
  );
  expect(screen.queryByTestId('run-program-send-all-to-garmin')).toBeNull();
});

test('leaves the send buttons out while the program is switched off', () => {
  mockGarminLinked.mockReturnValue(true);
  render(
    <RunProgramCalendar
      status={status}
      schedule={days}
      doneDay={null}
      today={today}
      enabled={false}
    />
  );
  expect(screen.queryByTestId('run-program-send-all-to-garmin')).toBeNull();
});

test('says when the program was already sent to Garmin', () => {
  mockGarminLinked.mockReturnValue(true);
  mockSentThrough = '2026-11-20';
  render(
    <RunProgramCalendar
      status={status}
      schedule={days}
      doneDay={null}
      today={today}
    />
  );
  expect(screen.getByTestId('run-program-sent-through')).toBeTruthy();
  expect(screen.getByTestId('run-program-send-all-to-garmin')).toBeTruthy();
});
