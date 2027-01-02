import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import RunProgramCard from '../../src/components/recording/RunProgramCard';
import { programStatus } from '@workspace/shared';

jest.mock('../../src/components/CalendarSheet', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ReactModule.forwardRef(
      (_props: unknown, ref: React.Ref<unknown>) => {
        ReactModule.useImperativeHandle(ref, () => ({
          present: jest.fn(),
          dismiss: jest.fn(),
        }));
        return <View testID="calendar-sheet" />;
      }
    ),
  };
});

const handlers = () => ({
  programId: 'beginner5k',
  onChooseProgram: jest.fn(),
  now: Date.now(),
  schedule: {
    days: [] as number[],
    startDay: null as string | null,
    endDay: null as string | null,
  },
  onSchedule: jest.fn(),
  onToggle: jest.fn(),
  onSelect: jest.fn(),
  onRestart: jest.fn(),
});

const active = (next: number) =>
  programStatus({ programId: 'beginner5k', next })!;

describe('RunProgramCard', () => {
  it('is off by default and offers a switch, with the program described', () => {
    const h = handlers();
    render(
      <RunProgramCard
        status={null}
        loaded
        selected={false}
        enabled={false}
        {...h}
      />
    );
    expect(screen.getByText(/nine weeks, three runs a week/)).toBeTruthy();
    expect(
      screen.getByText(
        /Week 1: workouts of .* minutes\. Builds to \d+ minutes of effort/
      )
    ).toBeTruthy();
    expect(screen.queryByText('Do this workout')).toBeNull();
    fireEvent(
      screen.getByLabelText('Use a training program'),
      'valueChange',
      true
    );
    expect(h.onToggle).toHaveBeenCalledWith(true);
  });

  it('shows nothing until the stored place has loaded', () => {
    render(
      <RunProgramCard
        status={null}
        loaded={false}
        selected={false}
        enabled={false}
        {...handlers()}
      />
    );
    expect(screen.queryByLabelText('Use a training program')).toBeNull();
  });

  it('keeps the place when switched off and says where it is paused', () => {
    render(
      <RunProgramCard
        status={active(4)}
        loaded
        selected={false}
        enabled={false}
        {...handlers()}
      />
    );
    expect(screen.getByText(/paused at 4 of 27 workouts/)).toBeTruthy();
    expect(screen.queryByText('Skip')).toBeNull();
  });

  it('shows the workout that is due with its stats and lets it be chosen', () => {
    const h = handlers();
    render(
      <RunProgramCard
        status={active(4)}
        loaded
        selected={false}
        enabled
        {...h}
      />
    );
    expect(screen.getByText('Active program')).toBeTruthy();
    expect(screen.getByText('Beginner 5K')).toBeTruthy();
    expect(screen.getByText('Week 2, run 2')).toBeTruthy();
    expect(screen.getByText('Week 2 of 9')).toBeTruthy();
    expect(screen.getByTestId('run-program-stat-done')).toHaveTextContent(
      'Completed4 / 27'
    );
    expect(screen.getByTestId('run-program-stat-focus')).toHaveTextContent(
      /Zone \d/
    );
    expect(screen.getByTestId('run-program-completion')).toHaveTextContent(
      '14% (23 left)'
    );
    // Every day is a workout day while none are picked.
    expect(screen.getByText("Today's workout")).toBeTruthy();
    expect(screen.getByText('Every day')).toBeTruthy();
    fireEvent.press(screen.getByText('Do this workout'));
    expect(h.onSelect).toHaveBeenCalled();
    // Skip and Start over live in the Tools card now.
    expect(screen.queryByText('Start over')).toBeNull();
  });

  it('says Next workout on a day that is not a workout day', () => {
    const today = new Date().getDay();
    render(
      <RunProgramCard
        status={active(4)}
        loaded
        selected={false}
        enabled
        {...handlers()}
        schedule={{ days: [(today + 1) % 7], startDay: null, endDay: null }}
      />
    );
    expect(screen.getByText('Next workout')).toBeTruthy();
    expect(screen.getByText('1 day a week')).toBeTruthy();
  });

  it('says so when chosen and when the program is finished', () => {
    const { rerender } = render(
      <RunProgramCard
        status={active(4)}
        loaded
        selected
        enabled
        {...handlers()}
      />
    );
    expect(screen.getByText('Using this workout')).toBeTruthy();
    rerender(
      <RunProgramCard
        status={active(27)}
        loaded
        selected={false}
        enabled
        {...handlers()}
      />
    );
    expect(screen.getByText('Beginner 5K complete')).toBeTruthy();
    expect(screen.getByText('Start again')).toBeTruthy();
  });
});

describe('Zone 2 program', () => {
  const zone2 = (next: number) =>
    programStatus({ programId: 'zone2Base', next })!;

  it('shows the zone check note on the check run only', () => {
    const h = handlers();
    const { rerender } = render(
      <RunProgramCard
        status={zone2(10)}
        loaded
        selected
        enabled
        {...h}
        programId="zone2Base"
      />
    );
    expect(screen.getByText('Zone 2 base')).toBeTruthy();
    expect(screen.getByText('Week 4, run 2')).toBeTruthy();
    expect(screen.getByText(/Zone check: run this one/)).toBeTruthy();
    rerender(
      <RunProgramCard
        status={zone2(11)}
        loaded
        selected
        enabled
        {...h}
        programId="zone2Base"
      />
    );
    expect(screen.queryByText(/Zone check: run this one/)).toBeNull();
  });

  it('describes the program and its four-run version while switched off', () => {
    const h = handlers();
    render(
      <RunProgramCard
        status={null}
        loaded
        selected={false}
        enabled={false}
        {...h}
        programId="zone2Base4"
      />
    );
    expect(
      screen.getByText(/Zone 2 base: ten weeks, four easy runs a week/)
    ).toBeTruthy();
  });
});

describe('diary days and start day', () => {
  const props = () => ({
    ...handlers(),
    status: active(1),
    loaded: true,
    selected: false,
    enabled: true,
  });
  // 2026-10-12 noon local.
  const now = new Date(2026, 9, 12, 12).getTime();

  it('asks to flip a weekday and leaves the arithmetic to the service', () => {
    const onSchedule = jest.fn();
    render(<RunProgramCard {...props()} now={now} onSchedule={onSchedule} />);
    fireEvent.press(screen.getByLabelText('Monday'));
    fireEvent.press(screen.getByLabelText('Wednesday'));
    // Two quick taps are two flips, each applied to the server's days in turn.
    expect(onSchedule).toHaveBeenNthCalledWith(1, { toggleDay: 1 });
    expect(onSchedule).toHaveBeenNthCalledWith(2, { toggleDay: 3 });
  });

  it('starts today until a start date is picked', () => {
    render(<RunProgramCard {...props()} now={now} />);
    expect(screen.getByText(/Starts today/)).toBeTruthy();
    expect(screen.getByText('Change start date')).toBeTruthy();
    expect(screen.queryByText('Tomorrow')).toBeNull();
    expect(screen.queryByText('Start today')).toBeNull();
  });

  it('goes back to starting today from a later date', () => {
    const onSchedule = jest.fn();
    render(
      <RunProgramCard
        {...props()}
        now={now}
        schedule={{ days: [], startDay: '2026-10-13', endDay: null }}
        onSchedule={onSchedule}
      />
    );
    expect(screen.getByText('Change start date')).toBeTruthy();
    fireEvent.press(screen.getByText('Start today'));
    expect(onSchedule).toHaveBeenCalledWith({ startDay: null });
  });

  it('keeps a start date picked on or before today and shows it', () => {
    const onSchedule = jest.fn();
    render(
      <RunProgramCard
        {...props()}
        now={now}
        schedule={{ days: [], startDay: '2026-10-10', endDay: null }}
        onSchedule={onSchedule}
      />
    );
    expect(screen.getByText(/Started .*Oct 10/)).toBeTruthy();
    expect(screen.queryByText(/Starts today/)).toBeNull();
    fireEvent.press(screen.getByText('Start today'));
    expect(onSchedule).toHaveBeenCalledWith({ startDay: null });
  });

  it('shows the goal date and can clear it', () => {
    const onSchedule = jest.fn();
    render(
      <RunProgramCard
        {...props()}
        now={now}
        schedule={{ days: [], startDay: null, endDay: '2026-12-06' }}
        onSchedule={onSchedule}
      />
    );
    expect(screen.getByText(/Nothing is scheduled after .*Dec 6/)).toBeTruthy();
    fireEvent.press(screen.getByText('Clear'));
    expect(onSchedule).toHaveBeenCalledWith({ endDay: null });
  });

  it('shows a date picked further out', () => {
    render(
      <RunProgramCard
        {...props()}
        now={now}
        schedule={{ days: [], startDay: '2026-10-20', endDay: null }}
      />
    );
    expect(screen.getByText(/Starts .*Oct 20/)).toBeTruthy();
  });
});

describe('recent changes', () => {
  const base = {
    programId: 'beginner5k',
    onChooseProgram: jest.fn(),
    schedule: {
      days: [] as number[],
      startDay: null as string | null,
      endDay: null as string | null,
    },
    onSchedule: jest.fn(),
    onPickWorkout: jest.fn(),
    onToggle: jest.fn(),
    onSelect: jest.fn(),
    onRestart: jest.fn(),
    onSkip: jest.fn(),
    status: programStatus({ programId: 'beginner5k', next: 2 })!,
    loaded: true,
    selected: false,
    enabled: true,
    now: Date.now(),
  };

  it('says what Sparky changed, while it is recent', () => {
    render(
      <RunProgramCard
        {...base}
        lastAdjustment={{
          at: new Date().toISOString(),
          summary: 'Eased the running in the next 2 workouts by 20%.',
          source: 'assistant',
        }}
      />
    );
    expect(
      screen.getByText(/Sparky changed your plan on .*: Eased the running/)
    ).toBeTruthy();
  });

  it('stays quiet about an old change', () => {
    render(
      <RunProgramCard
        {...base}
        lastAdjustment={{
          at: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(),
          summary: 'Repeating week 2.',
          source: 'assistant',
        }}
      />
    );
    expect(screen.queryByText(/Repeating week 2/)).toBeNull();
  });
});

describe('choosing a program', () => {
  it('describes the program picked while it is switched off', () => {
    render(
      <RunProgramCard
        {...handlers()}
        programId="halfMarathon"
        status={null}
        loaded
        selected={false}
        enabled={false}
      />
    );
    expect(screen.getByText(/Half marathon: twelve weeks/)).toBeTruthy();
  });

  it('names the running program and offers to change it', () => {
    render(
      <RunProgramCard
        {...handlers()}
        status={programStatus({ programId: 'marathon', next: 5 })!}
        programId="marathon"
        loaded
        selected={false}
        enabled
      />
    );
    expect(screen.getByText('Marathon')).toBeTruthy();
    expect(screen.getByText('Week 2, run 2')).toBeTruthy();
  });

  it('does not call for a workout today while time off is on', () => {
    const now = new Date(2026, 9, 14, 12).getTime();
    const card = (pauses: { start: string; end: string | null }[]) => (
      <RunProgramCard
        {...handlers()}
        now={now}
        schedule={{ days: [], startDay: '2026-09-01', endDay: null, pauses }}
        status={active(4)}
        loaded
        selected={false}
        enabled
        prominent
        startLabel="Start today's workout"
      />
    );
    const { rerender } = render(
      card([{ start: '2026-10-12', end: '2026-10-16' }])
    );
    expect(
      screen.getByText('Your next workout waits until your time off ends.')
    ).toBeTruthy();
    expect(screen.queryByText(/scheduled from today/)).toBeNull();
    expect(screen.queryByText("Start today's workout")).toBeNull();
    expect(screen.getByText('Do this workout')).toBeTruthy();

    // Time off that is over changes nothing.
    rerender(card([{ start: '2026-10-05', end: '2026-10-13' }]));
    expect(screen.getByText(/scheduled from today/)).toBeTruthy();
    expect(screen.getByText("Start today's workout")).toBeTruthy();
  });
});
