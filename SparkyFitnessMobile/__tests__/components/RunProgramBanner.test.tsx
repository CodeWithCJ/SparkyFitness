import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  programStatus,
  type ExerciseSessionResponse,
  type RunProgramResponse,
} from '@workspace/shared';
import RunProgramBanner from '../../src/components/recording/RunProgramBanner';
import {
  adjustProgramRunning,
  completeProgramWorkout,
  useRunProgram,
} from '../../src/services/runProgramService';
import { useTrainingLoad } from '../../src/hooks/useTrainingLoad';
import { useFitnessFatigue } from '../../src/hooks/useFitnessFatigue';
import { addDays, toLocalDateString } from '../../src/utils/dateUtils';

jest.mock('../../src/services/runProgramService', () => ({
  useRunProgram: jest.fn(),
  completeProgramWorkout: jest.fn(() => Promise.resolve()),
  adjustProgramRunning: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../src/hooks/useTrainingLoad', () => ({
  useTrainingLoad: jest.fn(() => ({
    load: undefined,
    isLoading: false,
    isError: false,
  })),
}));
jest.mock('../../src/hooks/useFitnessFatigue', () => ({
  useFitnessFatigue: jest.fn(() => ({
    data: undefined,
    isLoading: false,
    isError: false,
  })),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
const mockSendToGarmin = jest.fn();
const mockSendWeekToGarmin = jest.fn();
let mockGarminLinked = false;
jest.mock('../../src/hooks/useGarminWorkoutPush', () => ({
  useGarminLinked: () => mockGarminLinked,
  useSendRunWeekToGarmin: () => ({
    mutate: mockSendWeekToGarmin,
    isPending: false,
  }),
  useSendRunWorkoutToGarmin: () => ({
    mutate: mockSendToGarmin,
    isPending: false,
  }),
}));

let mockSentThrough: string | null = null;
jest.mock('../../src/hooks/useGarminProgramSent', () => ({
  useGarminProgramSentThrough: () => mockSentThrough,
}));

const mockedProgram = jest.mocked(useRunProgram);
const today = toLocalDateString(new Date());

const program = (
  over: Partial<ReturnType<typeof useRunProgram>> = {}
): ReturnType<typeof useRunProgram> => ({
  status: programStatus({ programId: 'beginner5k', next: 4 })!,
  enabled: true,
  lastAdjustment: null,
  schedule: { days: [], startDay: null, endDay: null },
  doneDay: null,
  pendingEffort: null,
  loaded: true,
  refetch: jest.fn(() => Promise.resolve()),
  ...over,
});

beforeEach(() => {
  mockGarminLinked = false;
  mockSentThrough = null;
  mockSendToGarmin.mockClear();
  mockedProgram.mockReturnValue(program());
  jest.mocked(useTrainingLoad).mockReturnValue({
    load: undefined,
    isLoading: false,
    isError: false,
  });
  jest.mocked(useFitnessFatigue).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
  });
});

test("offers today's workout with a Start button", () => {
  const onStart = jest.fn();
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={onStart} />
  );
  expect(screen.getByText(/Beginner 5K •/)).toBeTruthy();
  expect(screen.getByText(/Week 2, run 2 ·/)).toBeTruthy();
  fireEvent.press(screen.getByText('Start'));
  expect(onStart).toHaveBeenCalled();
});

test('a Zone 2 program names its workout and notes the zone check on the check run only', () => {
  // Week 4, run 2 is the first zone check.
  mockedProgram.mockReturnValue(
    program({ status: programStatus({ programId: 'zone2Base', next: 10 })! })
  );
  const { rerender } = render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.getByText(/Zone 2 base •/)).toBeTruthy();
  expect(screen.getByText(/Week 4, run 2 ·/)).toBeTruthy();
  expect(screen.getByTestId('zone-check-note')).toBeTruthy();

  mockedProgram.mockReturnValue(
    program({ status: programStatus({ programId: 'zone2Base', next: 9 })! })
  );
  rerender(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.getByText(/Week 4, run 1 ·/)).toBeTruthy();
  expect(screen.queryByTestId('zone-check-note')).toBeNull();
});

test('waits for the start day', () => {
  mockedProgram.mockReturnValue(
    program({ schedule: { days: [], startDay: '2999-01-01', endDay: null } })
  );
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.queryByTestId('run-program-banner')).toBeNull();
});

test('says scheduled on a run day', () => {
  mockedProgram.mockReturnValue(
    program({
      schedule: { days: [0, 1, 2, 3, 4, 5, 6], startDay: null, endDay: null },
    })
  );
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.getByText(/Scheduled Today/)).toBeTruthy();
});

test('is not shown for another day, after a workout today, or with the program off', () => {
  const { rerender } = render(
    <RunProgramBanner
      date="2020-01-01"
      exerciseEntries={[]}
      onStart={jest.fn()}
    />
  );
  expect(screen.queryByTestId('run-program-banner')).toBeNull();

  mockedProgram.mockReturnValue(program({ doneDay: today }));
  rerender(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.queryByTestId('run-program-banner')).toBeNull();

  mockedProgram.mockReturnValue(program({ enabled: false }));
  rerender(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.queryByTestId('run-program-banner')).toBeNull();
});

test('shows what is scheduled on a later run day, without a Start button', () => {
  mockedProgram.mockReturnValue(
    program({
      schedule: { days: [0, 1, 2, 3, 4, 5, 6], startDay: null, endDay: null },
    })
  );
  const tomorrow = addDays(today, 1);
  render(
    <RunProgramBanner
      date={tomorrow}
      exerciseEntries={[]}
      onStart={jest.fn()}
    />
  );
  expect(screen.getByText(/• Scheduled$/)).toBeTruthy();
  expect(screen.queryByText('Start')).toBeNull();
});

test('offers to count a run logged some other way', () => {
  const run = {
    type: 'individual',
    id: 'entry-3',
    name: 'Running',
    duration_minutes: 40,
  } as unknown as ExerciseSessionResponse;
  render(
    <RunProgramBanner
      date={today}
      exerciseEntries={[run]}
      onStart={jest.fn()}
    />
  );
  fireEvent.press(screen.getByText('Count it'));
  // The entry is passed along so it shows as part of the program.
  expect(completeProgramWorkout).toHaveBeenCalledWith(
    'beginner5k',
    4,
    undefined,
    'entry-3'
  );
});

const daysAgo = (n: number) =>
  toLocalDateString(new Date(Date.now() - n * 86_400_000));

test('offers to ease back in after two weeks away, and applies it', async () => {
  mockedProgram.mockReturnValue(program({ doneDay: daysAgo(15) }));
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.getByText(/15 days since your last workout/)).toBeTruthy();
  await act(async () => {
    fireEvent.press(screen.getByText('Ease back in'));
  });
  expect(adjustProgramRunning).toHaveBeenCalledWith(-15, 2);
});

test('reloads the program when an ease fails, so a saved edit is not offered again', async () => {
  const refetch = jest.fn(() => Promise.resolve());
  mockedProgram.mockReturnValue(program({ doneDay: daysAgo(15), refetch }));
  jest.mocked(adjustProgramRunning).mockRejectedValueOnce(new Error('lost'));
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  await act(async () => {
    fireEvent.press(screen.getByText('Ease back in'));
  });
  expect(refetch).toHaveBeenCalled();
});

test('withdraws the ease offer when the reload after a failure fails too', async () => {
  const refetch = jest.fn(() => Promise.resolve({ isError: true }));
  mockedProgram.mockReturnValue(program({ doneDay: daysAgo(15), refetch }));
  jest.mocked(adjustProgramRunning).mockRejectedValueOnce(new Error('lost'));
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  await act(async () => {
    fireEvent.press(screen.getByText('Ease back in'));
  });
  expect(screen.queryByText('Ease back in')).toBeNull();
});

test('keeps the ease offer disabled until the reload after a failure finishes', async () => {
  let finishReload: () => void = () => undefined;
  const refetch = jest.fn(
    () => new Promise<void>((resolve) => (finishReload = resolve))
  );
  mockedProgram.mockReturnValue(program({ doneDay: daysAgo(15), refetch }));
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  jest.mocked(adjustProgramRunning).mockClear();
  jest.mocked(adjustProgramRunning).mockRejectedValueOnce(new Error('lost'));
  await act(async () => {
    fireEvent.press(screen.getByText('Ease back in'));
  });
  expect(adjustProgramRunning).toHaveBeenCalledTimes(1);
  await act(async () => {
    fireEvent.press(screen.getByText('Ease back in'));
  });
  expect(adjustProgramRunning).toHaveBeenCalledTimes(1);
  await act(async () => {
    finishReload();
  });
});

test('lets the person dismiss the ease-back offer', () => {
  mockedProgram.mockReturnValue(program({ doneDay: daysAgo(30) }));
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  fireEvent.press(screen.getByText('Not now'));
  expect(screen.queryByText('Ease back in')).toBeNull();
});

test('does not offer to ease back in after a short break', () => {
  mockedProgram.mockReturnValue(program({ doneDay: daysAgo(5) }));
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.queryByText('Ease back in')).toBeNull();
});

const spike = () =>
  jest.mocked(useTrainingLoad).mockReturnValue({
    load: { status: 'spike' } as never,
    isLoading: false,
    isError: false,
  });

test('offers to ease the next workouts after a training load spike', async () => {
  spike();
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.getByText(/jumped well above your usual/)).toBeTruthy();
  await act(async () => {
    fireEvent.press(screen.getByText('Ease back in'));
  });
  expect(adjustProgramRunning).toHaveBeenCalledWith(-15, 2);
});

test('lets a break offer take the place of the load offer', () => {
  spike();
  mockedProgram.mockReturnValue(program({ doneDay: daysAgo(20) }));
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.getByText(/20 days since your last workout/)).toBeTruthy();
  expect(screen.queryByText(/jumped well above/)).toBeNull();
});

test('does not repeat the load offer right after the plan was changed', () => {
  spike();
  mockedProgram.mockReturnValue(
    program({
      lastAdjustment: {
        at: new Date().toISOString(),
        summary: 'Eased',
        source: 'user',
      },
    })
  );
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.queryByText(/jumped well above/)).toBeNull();
});

// The beginner 5K's run steps are all easy effort, which the offer skips.
const zone2Program = () =>
  mockedProgram.mockReturnValue(
    program({ status: programStatus({ programId: 'zone2Base', next: 1 })! })
  );

const readiness = (
  value: Partial<
    NonNullable<ReturnType<typeof useFitnessFatigue>['data']>['readiness']
  >
) =>
  jest.mocked(useFitnessFatigue).mockReturnValue({
    data: {
      fitnessFatigue: { points: [], today: null, status: 'noData' },
      readiness: {
        score: 41,
        level: 'low',
        factors: { sleep: 65, form: 30 },
        weakest: 'sleep',
        ...value,
      },
    },
    isLoading: false,
    isError: false,
  });

describe('readiness offer', () => {
  beforeEach(zone2Program);

  test("offers to ease today's run when readiness is low, naming short sleep", async () => {
    readiness({
      factors: { sleep: 30, form: 50 },
      sleep: { hours: 5 + 10 / 60, needHours: 8 },
    });
    render(
      <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
    );
    expect(
      screen.getByText(
        "Readiness is low today (41): your recent sleep averaged 5h 10m, under your 8h. Make today's run 20% shorter?"
      )
    ).toBeTruthy();
    expect(screen.getByText('Keep the plan')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('Ease today'));
    });
    expect(adjustProgramRunning).toHaveBeenCalledWith(-20, 1);
  });

  test('eases by 10% when readiness is moderate with a low HRV', () => {
    readiness({
      score: 60,
      level: 'moderate',
      factors: { form: 90, hrv: 30 },
      vitals: { hrv: { current: 41, baseline: 68 } },
      weakest: 'hrv',
    });
    render(
      <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
    );
    expect(
      screen.getByText(
        /your HRV is 41 ms against your usual 68 ms\. .*10% shorter/
      )
    ).toBeTruthy();
  });

  test('lets the person keep the plan', () => {
    readiness({});
    render(
      <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
    );
    fireEvent.press(screen.getByText('Keep the plan'));
    expect(screen.queryByText('Ease today')).toBeNull();
  });

  test('does not offer the readiness ease on form alone, or when a load offer shows', () => {
    readiness({ factors: { form: 10 }, weakest: 'form' });
    const { rerender } = render(
      <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
    );
    expect(screen.queryByText(/Readiness is/)).toBeNull();

    readiness({});
    spike();
    rerender(
      <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
    );
    expect(screen.getByText(/jumped well above/)).toBeTruthy();
    expect(screen.queryByText(/Readiness is/)).toBeNull();
  });

  test('does not offer the readiness ease for a workout that is all easy running', () => {
    readiness({});
    mockedProgram.mockReturnValue(program());
    render(
      <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
    );
    expect(screen.queryByText(/Readiness is/)).toBeNull();
  });

  test('does not offer the readiness ease on a later scheduled day', () => {
    readiness({});
    mockedProgram.mockReturnValue(
      program({
        status: programStatus({ programId: 'zone2Base', next: 1 })!,
        schedule: { days: [0, 1, 2, 3, 4, 5, 6], startDay: null, endDay: null },
      })
    );
    render(
      <RunProgramBanner
        date={addDays(today, 1)}
        exerciseEntries={[]}
        onStart={jest.fn()}
      />
    );
    expect(screen.queryByText(/Readiness is/)).toBeNull();
  });
});

const everyDay = { days: [0, 1, 2, 3, 4, 5, 6], startDay: null, endDay: null };

test('offers Send to Garmin only when Garmin is linked', () => {
  mockedProgram.mockReturnValue(program({ schedule: everyDay }));
  const { rerender } = render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.queryByTestId('run-program-send-to-garmin')).toBeNull();

  mockGarminLinked = true;
  rerender(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  fireEvent.press(screen.getByTestId('run-program-send-to-garmin'));
  expect(mockSendToGarmin).toHaveBeenCalledWith({ date: today });
  fireEvent.press(screen.getByTestId('run-program-send-to-garmin-treadmill'));
  expect(mockSendToGarmin).toHaveBeenCalledWith({ date: today, indoor: true });
  fireEvent.press(screen.getByTestId('run-program-send-week-to-garmin'));
  expect(mockSendWeekToGarmin).toHaveBeenCalledWith(false);
});

test('leaves the week button out when no run days are chosen', () => {
  mockGarminLinked = true;
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.getByTestId('run-program-send-to-garmin')).toBeTruthy();
  expect(screen.queryByTestId('run-program-send-week-to-garmin')).toBeNull();
});

test('hides the Garmin buttons once the whole program was sent', () => {
  mockGarminLinked = true;
  mockSentThrough = today;
  mockedProgram.mockReturnValue(program({ schedule: everyDay }));
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.queryByTestId('run-program-send-to-garmin')).toBeNull();
  expect(
    screen.queryByTestId('run-program-send-to-garmin-treadmill')
  ).toBeNull();
  expect(screen.queryByTestId('run-program-send-week-to-garmin')).toBeNull();
  expect(screen.getByTestId('run-program-already-sent')).toBeTruthy();
});

test('keeps every other offer to ease quiet during time off and the way back', () => {
  const longGap = {
    doneDay: addDays(today, -15),
    status: programStatus({ programId: 'beginner5k', next: 8 })!,
  };
  mockedProgram.mockReturnValue(program(longGap));
  const banner = (
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  const { rerender } = render(banner);
  expect(screen.getByText('Ease back in')).toBeTruthy();

  mockedProgram.mockReturnValue(
    program({
      ...longGap,
      program: { time_off_quiet: true } as RunProgramResponse,
    })
  );
  jest.mocked(useTrainingLoad).mockReturnValue({
    load: { status: 'high' },
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useTrainingLoad>);
  rerender(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={() => {}} />
  );
  expect(screen.queryByText('Ease back in')).toBeNull();
  // The workout itself is still there on the way back.
  expect(screen.getByText('Start')).toBeTruthy();
});

test('offers no workout on a day off', () => {
  mockedProgram.mockReturnValue(
    program({
      schedule: {
        days: [],
        startDay: null,
        endDay: null,
        pauses: [{ start: today, end: null }],
      },
    })
  );
  render(
    <RunProgramBanner date={today} exerciseEntries={[]} onStart={jest.fn()} />
  );
  expect(screen.queryByTestId('run-program-banner')).toBeNull();
});
