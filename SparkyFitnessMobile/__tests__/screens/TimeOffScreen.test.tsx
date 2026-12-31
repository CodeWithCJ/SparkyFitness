import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import TimeOffScreen from '../../src/screens/TimeOffScreen';

const mockMutate = jest.fn();
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/components/CalendarSheet', () => () => null);
jest.mock('../../src/hooks/useGarminProgramSent', () => ({
  useGarminProgramSentThrough: () => null,
}));
jest.mock('../../src/services/runProgramService', () => ({
  useRunProgram: () => ({ program: null }),
}));
jest.mock('../../src/hooks/useTrainingBreaks', () => ({
  useTrainingBreakMutation: () => ({ mutate: mockMutate, isPending: false }),
  useTrainingBreaks: () => ({
    data: {
      today: '2026-12-12',
      status: { phase: 'off', break_id: 'b1' },
      ask_break_for: null,
      breaks: [
        {
          id: 'b1',
          reason: 'away',
          start_date: '2026-11-20',
          end_date: '2026-12-16',
          activity: 'easy',
        },
      ],
    },
  }),
}));

const open = (params?: { breakId?: string; startDay?: string }) =>
  render(
    <TimeOffScreen
      navigation={{ goBack: jest.fn() } as never}
      route={{ key: 'k', name: 'TimeOff', params } as never}
    />
  );

beforeEach(() => jest.clearAllMocks());

test('starts a week off from today', () => {
  open();
  fireEvent.press(screen.getByTestId('time-off-save'));
  expect(mockMutate.mock.calls[0][0]).toEqual({
    type: 'start',
    body: {
      reason: 'break',
      start_date: '2026-12-12',
      end_date: '2026-12-18',
      activity: 'none',
    },
  });
});

test('offers no easy training while sick, even when it was picked first', () => {
  open({ startDay: '2026-12-08' });
  fireEvent.press(screen.getByTestId('time-off-activity-easy'));
  fireEvent.press(screen.getByTestId('time-off-reason-sick'));
  expect(screen.queryByTestId('time-off-activity-easy')).toBeNull();
  fireEvent.press(screen.getByTestId('time-off-save'));
  expect(mockMutate.mock.calls[0][0].body).toMatchObject({
    reason: 'sick',
    start_date: '2026-12-08',
    activity: 'none',
  });
});

test('changes time off that started long ago', () => {
  open({ breakId: 'b1' });
  fireEvent.press(screen.getByTestId('time-off-save'));
  expect(mockMutate.mock.calls[0][0]).toMatchObject({
    type: 'update',
    id: 'b1',
    body: { reason: 'away', start_date: '2026-11-20', activity: 'easy' },
  });
});
