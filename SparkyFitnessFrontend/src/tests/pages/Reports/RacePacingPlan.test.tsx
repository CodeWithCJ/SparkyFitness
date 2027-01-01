import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import type { Race, RoutePoint } from '@workspace/shared';
import { RacePacingPlan } from '@/pages/Reports/Races/RacePacingPlan';

let mockPoints: RoutePoint[] | undefined;
let mockUnit = 'km';
jest.mock('@/hooks/Reports/useRaces', () => ({
  useRaceMutations: () => ({ update: { mutate: jest.fn() } }),
}));
jest.mock('@/hooks/Reports/useSavedRoutes', () => ({
  useSavedRoutes: () => ({
    data: [
      { id: 'r1', name: 'City course', distanceM: 10_050 },
      { id: 'r2', name: 'Short loop', distanceM: 3000 },
    ],
  }),
  useSavedRoute: () => ({
    data: mockPoints ? { points: mockPoints } : undefined,
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    distanceUnit: mockUnit,
    formatDate: (day: string) => day,
  }),
}));

const race = (over: Partial<Race> = {}): Race => ({
  id: 'coming',
  name: 'City 10K',
  race_date: '2027-05-01',
  distance_km: 10,
  surface: 'road',
  goal_seconds: 3000,
  official_seconds: null,
  place: null,
  field_size: null,
  category: null,
  notes: null,
  exercise_entry_id: null,
  run: null,
  is_countdown: true,
  pacing_strategy: null,
  pacing_route_id: null,
  ...over,
});
const cells = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.textContent);

beforeEach(() => {
  mockPoints = undefined;
  mockUnit = 'km';
});

describe('RacePacingPlan', () => {
  it('gives a time for every split, ending on the goal', () => {
    render(<RacePacingPlan race={race()} />);
    expect(cells()).toHaveLength(10);
    expect(cells()[0]).toBe('15:00 /km5:00');
    expect(cells()[9]).toBe('105:00 /km50:00');
  });

  it('uses miles when the person does', () => {
    mockUnit = 'miles';
    render(<RacePacingPlan race={race()} />);
    expect(cells()).toHaveLength(7);
    expect(cells()[6]).toMatch(/^6\.21.*50:00$/);
  });

  it('asks for a goal time when there is none', () => {
    render(<RacePacingPlan race={race({ goal_seconds: null })} />);
    expect(screen.getByText(/Add a distance and a goal time/)).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says so when the chosen course is not loaded, or has no heights', () => {
    const chosen = race({ pacing_route_id: 'r1' });
    const { rerender } = render(<RacePacingPlan race={chosen} />);
    expect(screen.getByText(/has not loaded/)).toBeVisible();
    mockPoints = [
      { lat: 50, lon: 5 },
      { lat: 50 + 10_000 / 111_195, lon: 5 },
    ];
    rerender(<RacePacingPlan race={chosen} />);
    expect(screen.getByText(/has no heights/)).toBeVisible();
  });
});
