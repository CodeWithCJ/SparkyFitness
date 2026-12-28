import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { FitnessFatigueResponse } from '@workspace/shared';
import FitnessFatigueCard from '@/pages/Reports/FitnessFatigueCard';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      options?: string | ({ defaultValue?: string } & Record<string, unknown>)
    ) => {
      if (typeof options === 'string') return options;
      return (options?.defaultValue ?? key).replace(
        /\{\{(\w+)\}\}/g,
        (_, name: string) => String(options?.[name])
      );
    },
  }),
}));

const points = Array.from({ length: 40 }, (_, i) => ({
  day: `2026-09-${String((i % 28) + 1).padStart(2, '0')}-${i}`,
  load: 50,
  fitness: 40,
  fatigue: 30,
  form: i % 2 === 0 ? 10 : -10,
}));

const response = (
  readiness: Partial<FitnessFatigueResponse['readiness']> = {},
  fitnessFatigue: Partial<FitnessFatigueResponse['fitnessFatigue']> = {}
): FitnessFatigueResponse => ({
  fitnessFatigue: {
    points,
    today: points[points.length - 1] ?? null,
    status: 'fresh',
    ...fitnessFatigue,
  },
  readiness: {
    score: 82,
    level: 'high',
    factors: { hrv: 90, sleep: 75 },
    weakest: null,
    ...readiness,
  },
});

describe('FitnessFatigueCard', () => {
  it('shows the score, verdict, factors and the last four weeks of form', () => {
    render(<FitnessFatigueCard data={response()} />);
    expect(screen.getByText('82')).toBeInTheDocument();
    expect(
      screen.getByText('7-night recovery trend and training form')
    ).toBeInTheDocument();
    expect(screen.getByText('High 7-night score')).toBeInTheDocument();
    expect(
      screen.queryByText('Ready for a hard session.')
    ).not.toBeInTheDocument();
    expect(screen.getByText('HRV')).toBeInTheDocument();
    expect(screen.getByText('Sleep')).toBeInTheDocument();
    expect(screen.getByText(/not a medical measurement/)).toBeInTheDocument();
    expect(screen.getAllByTestId('form-bar')).toHaveLength(28);
    expect(screen.getByText(/Fresh:/)).toBeInTheDocument();
  });

  it('shows a low weekly trend beside tired training form', () => {
    render(
      <FitnessFatigueCard
        data={response(
          { score: 30, level: 'low', weakest: 'sleep' },
          { status: 'tired' }
        )}
      />
    );
    expect(screen.getByText('Low 7-night score')).toBeInTheDocument();
    expect(screen.getByText(/Tired:/)).toBeInTheDocument();
  });

  it('asks for a watch or ring when there is no HRV or resting heart rate', () => {
    render(
      <FitnessFatigueCard
        data={response(
          { score: null, level: 'noData', factors: { sleep: 90 } },
          { points: [], today: null, status: 'noData' }
        )}
      />
    );
    expect(screen.getByText('–')).toBeInTheDocument();
    expect(screen.getByText(/needs overnight HRV/)).toBeInTheDocument();
    expect(screen.queryAllByTestId('form-bar')).toHaveLength(0);
  });

  it('says it is learning the usual range, and lists the learning measure', () => {
    render(
      <FitnessFatigueCard
        data={response({
          score: null,
          level: 'noData',
          factors: {},
          learning: ['hrv'],
          vitals: {
            hrv: { current: 52, baseline: 60, nights: 9, recentNights: 4 },
          },
        })}
      />
    );
    expect(screen.getByText(/Learning your usual range/)).toBeInTheDocument();
    expect(screen.getByText('Learning')).toBeInTheDocument();
    expect(
      screen.getByText(
        '52 ms over the last 4 nights; your usual so far is 60 ms (from 9 nights)'
      )
    ).toBeInTheDocument();
  });

  it('explains a warning cap and the overreaching pattern', () => {
    render(
      <FitnessFatigueCard
        data={response({
          score: 69,
          level: 'moderate',
          warnings: ['respiration'],
          overreachingPattern: true,
        })}
      />
    );
    expect(
      screen.getByText(/breathing rate last night.*limits the 7-night score/)
    ).toBeInTheDocument();
    expect(screen.getByText(/sign of overreaching/)).toBeInTheDocument();
  });

  it('renders nothing before the data loads', () => {
    const { container } = render(<FitnessFatigueCard data={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the 7-night HRV against the usual range and last night, and nothing without it', () => {
    const { rerender } = render(
      <FitnessFatigueCard
        data={response({
          factors: { hrv: 0 },
          vitals: {
            hrv: {
              current: 41,
              baseline: 68,
              nights: 40,
              recentNights: 6,
              lastNight: 38,
              usualLow: 64.7,
              usualHigh: 71.5,
            },
          },
        })}
      />
    );
    expect(
      screen.getByText(
        '41 ms over the last 6 nights; your usual is 64.7 to 71.5 ms (from 40 nights) · last night 38 ms'
      )
    ).toBeInTheDocument();

    rerender(<FitnessFatigueCard data={response({ factors: { hrv: 0 } })} />);
    expect(screen.queryByText(/ms over the last/)).not.toBeInTheDocument();
  });
});
