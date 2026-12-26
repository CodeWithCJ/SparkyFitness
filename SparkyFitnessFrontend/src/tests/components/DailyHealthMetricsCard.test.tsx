import { render, screen, within } from '@testing-library/react';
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

    expect(screen.getByText('Resting HR')).toBeInTheDocument();
    expect(screen.getByText('54')).toBeInTheDocument();

    expect(screen.queryByText('Body Battery')).not.toBeInTheDocument();
    expect(screen.queryByText('Avg Stress')).not.toBeInTheDocument();
    expect(screen.queryByText('VO₂ Max')).not.toBeInTheDocument();
    expect(screen.queryByText('Readiness')).not.toBeInTheDocument();
    expect(screen.queryByText('Training Load')).not.toBeInTheDocument();
  });

  it('renders Training Load tile when acute training load is present', () => {
    render(
      <DailyHealthMetricsCard
        metrics={metrics({
          acute_training_load: 45.2,
          chronic_training_load: 38.5,
          acwr_ratio: 1.17,
        })}
      />
    );

    expect(screen.getByText('Training Load')).toBeInTheDocument();
    expect(screen.getByText('45.2')).toBeInTheDocument();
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

    expect(
      screen.getByText('HR recovery after 1 min: 0 bpm')
    ).toBeInTheDocument();
    expect(screen.getByText('Recovery time: 0 h')).toBeInTheDocument();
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
    expect(battery.getByText('peak')).toBeInTheDocument();
    expect(battery.getByText('low: 35')).toBeInTheDocument();
    expect(battery.getByText('+0')).toBeInTheDocument();
    expect(battery.queryByText('Drained')).not.toBeInTheDocument();
  });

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
  });

  it('reports an empty day rather than collapsing the tile', () => {
    // The Diary grid is user-arranged and persistent: the card stays put and
    // says the day has no sync, instead of vanishing and reflowing the layout.
    render(<DailyHealthMetricsCard />);

    expect(
      screen.getByText('No wearable data synced for this day.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Daily Wearable Health Summary')
    ).toBeInTheDocument();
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
    expect(screen.getByText('22:05')).toBeInTheDocument();
    expect(screen.getByText('3:17:00')).toBeInTheDocument();
    expect(screen.queryByText('10K')).not.toBeInTheDocument();
    expect(screen.getByText('6,400')).toBeInTheDocument();
    // 0 is a real hill score, not a missing one.
    expect(screen.getByText('Hill')).toBeInTheDocument();
    expect(screen.getByText('168')).toBeInTheDocument();
  });

  it('leaves the running block out when nothing was reported', () => {
    render(
      <DailyHealthMetricsCard metrics={metrics({ resting_heart_rate: 54 })} />
    );
    expect(screen.queryByTestId('running-fitness')).not.toBeInTheDocument();
  });
});
