import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import type { BodyBatteryStressDay } from '@workspace/shared';
import BodyBatteryStressCard from '@/pages/Diary/BodyBatteryStressCard';

jest.mock('@/hooks/useKineticsClock', () => ({
  useKineticsClock: () => ({
    timeZone: 'UTC',
    time: () => '21:00',
    shortDate: () => '',
  }),
}));

const DAY: BodyBatteryStressDay = {
  bodyBattery: {
    source: 'garmin',
    latest: { value: 13, atMs: 0 },
    highest: 39,
    lowest: 5,
    charged: 34,
    drained: 26,
  },
  stress: {
    source: 'garmin',
    average: 46,
    highest: 95,
    bandSeconds: { rest: 19_500, low: 3600, medium: 1800, high: 60 },
  },
  points: [{ startMs: 0, bodyBattery: 13, stress: 46 }],
  events: [
    {
      id: 'night',
      kind: 'sleep',
      name: null,
      startMs: 0,
      endMs: 1,
      seconds: 31_680,
      change: 76,
      endsLater: false,
    },
    {
      id: 'run',
      kind: 'workout',
      name: 'Easy run',
      startMs: 2,
      endMs: 3,
      seconds: 2580,
      change: -12,
      endsLater: false,
    },
    {
      id: 'tonight',
      kind: 'nap',
      name: null,
      startMs: 4,
      endMs: 5,
      seconds: 60,
      change: 5,
      endsLater: true,
    },
  ],
};

describe('BodyBatteryStressCard', () => {
  it('shows both measures over one chart, with the time in each band', () => {
    render(<BodyBatteryStressCard day={DAY} />);
    expect(screen.getByText('13')).toBeInTheDocument();
    expect(screen.getByText('46')).toBeInTheDocument();
    expect(screen.getByText('At 21:00 · +34 / -26')).toBeInTheDocument();
    expect(screen.getByText('Rest 5h 25m')).toBeInTheDocument();
    expect(screen.getByText('High 1m')).toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });

  it('lists what charged and drained it, without the coming night', () => {
    render(<BodyBatteryStressCard day={DAY} />);
    const rows = screen.getAllByRole('listitem').map((row) => row.textContent);
    expect(rows).toEqual(['Sleep8h 48m+76', 'Easy run43m-12']);
  });

  it('colors the Body Battery dot by its level', () => {
    const dot = (value: number) => {
      const { unmount } = render(
        <BodyBatteryStressCard
          day={{
            ...DAY,
            stress: null,
            bodyBattery: { ...DAY.bodyBattery!, latest: { value, atMs: 0 } },
          }}
        />
      );
      const color = (
        screen.getByText(String(value)).nextElementSibling
          ?.firstElementChild as HTMLElement
      ).style.backgroundColor;
      unmount();
      return color;
    };
    expect(dot(13)).toBe('rgb(239, 68, 68)');
    expect(dot(90)).toBe('rgb(34, 197, 94)');
  });

  it('leaves out the chart when only daily totals were sent', () => {
    render(
      <BodyBatteryStressCard
        day={{
          bodyBattery: null,
          stress: { ...DAY.stress!, bandSeconds: null },
          points: [],
          events: [],
        }}
      />
    );
    expect(screen.queryByText('Body Battery')).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
});
