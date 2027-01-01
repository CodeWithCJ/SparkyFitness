import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DailyHealthMetrics } from '@workspace/shared';
import { DailyHealthMetricsCard } from '@/components/Health/DailyHealthMetricsCard';

// The card calls t(key, defaultValue, options); interpolate so assertions can
// check the rendered value rather than the raw {{val}} template.
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, defaultValue?: unknown, options?: unknown) => {
      const opts = (
        typeof defaultValue === 'object' && defaultValue !== null
          ? defaultValue
          : options
      ) as Record<string, unknown> | undefined;
      const template =
        typeof defaultValue === 'string'
          ? defaultValue
          : ((opts?.['defaultValue'] as string) ?? key);
      return template.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) =>
        String(opts?.[name] ?? '')
      );
    },
  }),
}));

const metrics = (overrides: Partial<DailyHealthMetrics>): DailyHealthMetrics =>
  ({
    source_provider: 'polar',
    body_battery_highest: null,
    body_battery_lowest: null,
    body_battery_charged: null,
    body_battery_drained: null,
    avg_stress_level: null,
    max_stress_level: null,
    resting_heart_rate: null,
    heart_rate_recovery_1min: null,
    vo2_max: null,
    fitness_age: null,
    training_readiness_score: null,
    recovery_time_hours: null,
    acute_training_load: null,
    chronic_training_load: null,
    weekly_training_load: null,
    acwr_ratio: null,
    ...overrides,
  }) as DailyHealthMetrics;

describe('DailyHealthMetricsCard section visibility', () => {
  // Polar reports a resting HR but no body battery, stress, VO2 max or
  // readiness. Those tiles used to render as a wall of "--" (issue #2471).
  it('renders only the tiles the provider actually reported', () => {
    render(
      <DailyHealthMetricsCard metrics={metrics({ resting_heart_rate: 54 })} />
    );

    expect(screen.getByText('Resting HR').closest('[lang]')).toHaveAttribute(
      'lang',
      'en'
    );
    expect(screen.getByText('54')).toBeInTheDocument();

    expect(screen.queryByText('Body Battery')).not.toBeInTheDocument();
    expect(screen.queryByText('Avg Stress')).not.toBeInTheDocument();
    expect(screen.queryByText('VO₂ Max')).not.toBeInTheDocument();
    expect(screen.queryByText('Readiness')).not.toBeInTheDocument();
    expect(screen.queryByText('Training Load')).not.toBeInTheDocument();
  });

  it('keeps available training load details under the acute reading', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({
          acute_training_load: 45.2,
          weekly_training_load: 0,
          chronic_training_load: 38.5,
          acwr_ratio: 1.17,
        })}
      />
    );

    expect(screen.getByText('Training Load')).toBeInTheDocument();
    expect(screen.getByText('45.2')).toBeInTheDocument();
    expect(screen.getByText('acute')).toBeInTheDocument();
    expect(screen.getByText('Weekly: 0')).toBeInTheDocument();
    expect(screen.getByText('Chronic: 38.5')).toBeInTheDocument();
    expect(screen.getByText('Ratio: 1.17')).toBeInTheDocument();
  });

  it('renders every tile when a provider reports everything', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({
          source_provider: 'garmin',
          body_battery_highest: 80,
          avg_stress_level: 30,
          resting_heart_rate: 48,
          vo2_max: 47,
          training_readiness_score: 72,
          acute_training_load: 50,
        })}
      />
    );

    [
      'Body Battery',
      'Avg Stress',
      'Resting HR',
      'VO₂ Max',
      'Readiness',
      'Training Load',
    ].forEach((label) => expect(screen.getByText(label)).toBeInTheDocument());
  });

  it('treats a zero reading as real data, not a missing tile', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({ body_battery_highest: 0, avg_stress_level: 0 })}
      />
    );

    expect(screen.getByText('Body Battery')).toBeInTheDocument();
    expect(screen.getByText('Avg Stress')).toBeInTheDocument();
  });

  it('renders zero-valued recovery readings instead of dashes', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({
          resting_heart_rate: 54,
          heart_rate_recovery_1min: 0,
          training_readiness_score: 60,
          recovery_time_hours: 0,
        })}
      />
    );

    expect(screen.getByText('1 min recovery: 0 bpm')).toBeInTheDocument();
    expect(screen.getByText('Recovery: 0 h')).toBeInTheDocument();
  });

  it.each([
    [{ max_stress_level: 0 }, 'Max Stress', '0', '/ 100', 'Avg Stress'],
    [
      { heart_rate_recovery_1min: 0 },
      '1-min HR recovery',
      '0',
      'bpm',
      'Resting HR',
    ],
    [{ fitness_age: 34 }, 'Fitness age', '34', 'years', 'VO₂ Max'],
    [{ recovery_time_hours: 0 }, 'Recovery time', '0', 'h', 'Readiness'],
  ] as const)(
    'shows an isolated supplemental reading (%j) with its own label and unit',
    (reported, title, value, unit, primaryTitle) => {
      render(<DailyHealthMetricsCard metrics={metrics(reported)} />);

      expect(screen.getByText(title)).toBeVisible();
      expect(screen.getByText(value)).toBeVisible();
      expect(screen.getByText(unit)).toBeVisible();
      expect(screen.queryByText(primaryTitle)).not.toBeInTheDocument();
    }
  );

  it('omits unavailable supplemental readings from the details', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({
          resting_heart_rate: 54,
          heart_rate_recovery_1min: -1,
          vo2_max: 46,
          fitness_age: -1,
          training_readiness_score: 80,
          recovery_time_hours: -1,
        })}
      />
    );

    expect(screen.queryByText(/1 min recovery:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Fitness age:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Recovery:/)).not.toBeInTheDocument();
  });

  it('labels the battery readings as daily extremes and only shows reported changes', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({
          source_provider: 'garmin',
          body_battery_highest: 85,
          body_battery_lowest: 35,
          body_battery_charged: 0,
        })}
      />
    );
    const battery = within(
      screen.getByRole('region', { name: 'Body Battery' })
    );
    expect(screen.getByText('Garmin')).toBeInTheDocument();
    expect(battery.getByText('85')).toBeInTheDocument();
    expect(battery.getByText('Peak')).toBeInTheDocument();
    expect(battery.getByText('Low')).toBeInTheDocument();
    expect(battery.getByText('35')).toBeInTheDocument();
    expect(battery.getByText('0')).toBeInTheDocument();
    expect(battery.queryByText('Drained')).not.toBeInTheDocument();
  });

  it.each([
    [{ body_battery_lowest: 0 }, '0'],
    [{ body_battery_charged: 12 }, '+12'],
    [{ body_battery_drained: 0 }, '0'],
    [{ body_battery_drained: 21 }, '−21'],
    [{ body_battery_drained: -11 }, '−11'],
  ] as const)(
    'shows a partial Body Battery summary (%j)',
    (reported, reading) => {
      render(
        <DailyHealthMetricsCard
          metrics={metrics({ source_provider: 'garmin', ...reported })}
        />
      );

      const battery = within(
        screen.getByRole('region', { name: 'Body Battery' })
      );
      expect(screen.getByText('Garmin')).toBeInTheDocument();
      expect(battery.getByText(reading)).toBeInTheDocument();
      expect(battery.queryByText('Peak')).not.toBeInTheDocument();
      expect(battery.queryByText('100')).not.toBeInTheDocument();
    }
  );

  it('ignores negative sentinel values on Training Load', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({
          acute_training_load: 0,
          chronic_training_load: -1,
          acwr_ratio: -1,
        })}
      />
    );

    expect(screen.queryByText('Training Load')).not.toBeInTheDocument();
    expect(screen.queryByText('Ratio: -1')).not.toBeInTheDocument();
    expect(screen.queryByText('Polar')).not.toBeInTheDocument();
    expect(
      screen.getByText('No wearable data synced for this day.')
    ).toBeVisible();
  });

  it('omits unavailable stress and battery levels but keeps valid readings', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({
          source_provider: 'garmin',
          avg_stress_level: -1,
          max_stress_level: -2,
          body_battery_lowest: -1,
          body_battery_highest: 101,
          body_battery_charged: -1,
          body_battery_drained: -14,
        })}
      />
    );
    expect(screen.queryByText('Avg Stress')).not.toBeInTheDocument();
    expect(screen.queryByText('Charged')).not.toBeInTheDocument();
    expect(screen.queryByText('Low')).not.toBeInTheDocument();
    expect(screen.queryByText('Peak')).not.toBeInTheDocument();
    expect(screen.getByText('−14')).toBeVisible();
  });

  it('omits an unavailable daily maximum without hiding average stress', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({ avg_stress_level: 27, max_stress_level: -2 })}
      />
    );
    expect(screen.getByText('27')).toBeVisible();
    expect(screen.queryByText(/Max:/)).not.toBeInTheDocument();
  });

  it('renders an empty state when mounted without metrics', () => {
    render(<DailyHealthMetricsCard />);

    expect(
      screen.getByText('No wearable data synced for this day.')
    ).toBeInTheDocument();
    expect(screen.getByText('Wearable summary')).toBeInTheDocument();
  });

  it('uses the weekly load when acute zero accompanies unavailability sentinels', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({
          acute_training_load: 0,
          chronic_training_load: -1,
          acwr_ratio: -1,
          weekly_training_load: 174,
        })}
      />
    );
    expect(screen.getByText('174')).toBeInTheDocument();
    expect(screen.getByText('weekly')).toBeInTheDocument();
    expect(screen.queryByText('acute')).not.toBeInTheDocument();
  });
});

describe('DailyHealthMetricsCard running fitness', () => {
  it('shows race predictions and running scores when Garmin reported them', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({
          race_prediction_5k_seconds: 1325,
          race_prediction_marathon_seconds: 11820,
          endurance_score: 6400,
          hill_score: 0,
          lactate_threshold_bpm: 168,
        })}
      />
    );

    expect(screen.getByText('Running fitness')).toBeInTheDocument();
    const disclosure = screen.getByText('Running details');
    expect(screen.getByText('22:05')).not.toBeVisible();
    fireEvent.click(disclosure);
    expect(screen.getByText('22:05')).toBeVisible();
    expect(screen.getByText('3:17:00')).toBeInTheDocument();
    expect(screen.queryByText('10K')).not.toBeInTheDocument();
    expect(screen.getByText('6,400')).toBeInTheDocument();
    // 0 is a real hill score, not a missing one.
    expect(screen.getByText('Hill')).toBeInTheDocument();
    expect(screen.getByText('168')).toBeInTheDocument();
  });

  it('shows race predictions immediately when they are the only reading', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({ race_prediction_5k_seconds: 1325 })}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Race predictions' })
    ).toBeVisible();
    expect(screen.getByText('22:05').closest('details')).toBeNull();
    expect(screen.getByText('22:05')).toBeVisible();
  });

  it('does not show stale readings or a provider while refreshing', () => {
    render(
      <DailyHealthMetricsCard
        isLoading
        metrics={metrics({ source_provider: 'garmin', resting_heart_rate: 54 })}
      />
    );
    expect(screen.queryByText('Garmin')).not.toBeInTheDocument();
    expect(screen.queryByText('54')).not.toBeInTheDocument();
  });

  it.each([
    [{ chronic_training_load: 77 }, '77', 'chronic'],
    [{ acwr_ratio: 1.04 }, '1.04', 'ratio'],
    [{ acute_training_load: -1, weekly_training_load: 0 }, '0', 'weekly'],
  ] as const)(
    'labels a standalone training load (%j) once',
    (input, value, label) => {
      render(<DailyHealthMetricsCard metrics={metrics(input)} />);
      expect(screen.getByText(value)).toBeInTheDocument();
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.queryByText(/^(Weekly|Ratio|Chronic):/)).toBeNull();
    }
  );

  it('leaves the running block out when nothing was reported', () => {
    render(
      <DailyHealthMetricsCard metrics={metrics({ resting_heart_rate: 54 })} />
    );
    expect(screen.queryByTestId('running-fitness')).not.toBeInTheDocument();
  });
});
