import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { buildPaceByZone, type PaceByZoneActivity } from '@workspace/shared';
import { PaceByZoneCard } from '@/components/ExerciseCharts/PaceByZoneCard';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (_key: string, options: string | Record<string, unknown>) =>
      typeof options === 'string'
        ? options
        : String(
            options[
              options['count'] === 1 ? 'defaultValue_one' : 'defaultValue_other'
            ]
          ).replace(/{{(\w+)}}/g, (_m, name) => String(options[name])),
  }),
}));

const run = (
  entryDate: string,
  paceSecondsPerKm: number
): PaceByZoneActivity => ({
  exerciseName: 'Morning Run',
  category: 'running',
  entryDate,
  durationMinutes: (5 * paceSecondsPerKm) / 60,
  distanceMeters: 5000,
  avgHeartRate: 120,
});
// Zone 2 of a max heart rate of 190 starts at 114 bpm, zone 3 at 133.
const zones = buildPaceByZone(
  [run('2026-02-10', 360), run('2026-04-10', 340)],
  [95, 114, 133, 152, 171],
  { today: '2026-04-27' }
);

describe('PaceByZoneCard', () => {
  it('shows each month, the change and the verdict', () => {
    render(<PaceByZoneCard zones={zones} distanceUnit="km" />);
    const zone2 = screen.getByTestId('pace-zone-2');
    expect(zone2).toHaveTextContent('Jan—');
    expect(zone2).toHaveTextContent('Feb6:00 min/km');
    expect(zone2).toHaveTextContent('Apr5:40 min/km-20s');
    expect(zone2).toHaveTextContent(
      'Getting faster at the same effort (-20s over 2 months)'
    );
    // No runs in zone 3: no verdict.
    expect(screen.getByTestId('pace-zone-3')).not.toHaveTextContent('over');
  });

  it('converts to miles', () => {
    render(<PaceByZoneCard zones={zones} distanceUnit="miles" />);
    expect(screen.getByTestId('pace-zone-2')).toHaveTextContent(
      'Apr9:07 min/mi-32s'
    );
  });
});
