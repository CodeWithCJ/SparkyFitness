import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type {
  FitnessFatigueResponse,
  FormStatus,
  ReadinessFactor,
  ReadinessLevel,
  ReadinessVital,
} from '@workspace/shared';

/** Days of form drawn as bars. */
const FORM_DAYS = 28;
const BAR_AREA_HEIGHT = 64;

interface FitnessFatigueCardProps {
  data: FitnessFatigueResponse | undefined;
}

const LEVEL_COLOR: Record<ReadinessLevel, string> = {
  noData: 'text-muted-foreground',
  low: 'text-red-500',
  moderate: 'text-yellow-600',
  high: 'text-green-600',
};

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="text-center">
    <div className="text-xs text-muted-foreground">{label}</div>
    <div className="text-lg font-bold">{value}</div>
  </div>
);

type VitalFactor = 'hrv' | 'restingHeartRate';
const VITAL_FACTORS: VitalFactor[] = ['hrv', 'restingHeartRate'];

/**
 * The 7-night recovery trend and the fitness / fatigue / form numbers, with
 * the last four weeks of form. The trend uses the last seven nights of
 * HRV and resting heart rate against the person's usual, and recent sleep;
 * form is shown for context and not scored. A guide, not a measurement.
 */
const FitnessFatigueCard = ({ data }: FitnessFatigueCardProps) => {
  const { t } = useTranslation();
  if (!data) return null;

  const { readiness, fitnessFatigue } = data;
  const today = fitnessFatigue.today;
  const recent = fitnessFatigue.points.slice(-FORM_DAYS);
  const peak = Math.max(1, ...recent.map((point) => Math.abs(point.form)));
  const half = BAR_AREA_HEIGHT / 2;
  // Scored factors (a newer server never sends form), then any watch
  // measure still learning its usual range.
  const factors: [ReadinessFactor, number | null][] = [
    ...(Object.entries(readiness.factors) as [ReadinessFactor, number][]),
    ...(readiness.learning ?? []).map(
      (factor) => [factor, null] as [ReadinessFactor, null]
    ),
  ];
  const learning = (readiness.learning ?? []).length > 0;
  const number = (value: number, digits = 0) =>
    new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(
      value
    );
  const statusKey: Record<FormStatus, string | null> = {
    noData: null,
    learning: 'learning',
    fresh: 'fresh',
    neutral: 'neutral',
    tired: 'tired',
  };
  const status = statusKey[fitnessFatigue.status];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {t(
            'fitnessFatigue.trendTitle',
            '7-night recovery trend and training form'
          )}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          {t(
            'fitnessFatigue.trendDescription',
            'Compares overnight HRV, resting heart rate and sleep over the last 7 nights with your usual range.'
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <div className="flex items-end gap-2">
            <span className="text-3xl font-bold">
              {readiness.score === null ? '–' : number(readiness.score)}
            </span>
            <span className="text-sm text-muted-foreground mb-1">
              {t(
                'dailyScores.weeklyRecovery.outOf100',
                'Seven-night score · out of 100'
              )}
            </span>
          </div>
          <p className={`text-sm ${LEVEL_COLOR[readiness.level]}`}>
            {readiness.level === 'noData'
              ? learning
                ? t(
                    'fitnessFatigue.level.learningUsual',
                    'Learning your usual range. Keep wearing your watch or ring at night: a score appears after 14 nights, with at least 3 of the last 7.'
                  )
                : t(
                    'fitnessFatigue.level.noVitals',
                    'Recovery needs overnight HRV or resting heart rate from a watch or ring. Sync one to see your score.'
                  )
              : t(`fitnessFatigue.trendLevel.${readiness.level}`, {
                  defaultValue: {
                    high: 'High 7-night score',
                    moderate: 'Moderate 7-night score',
                    low: 'Low 7-night score',
                  }[readiness.level],
                })}
          </p>
          {(readiness.warnings ?? []).map((warning) => (
            <p key={warning} className="text-sm text-orange-600">
              {warning === 'respiration'
                ? t(
                    'fitnessFatigue.trendWarning.respiration',
                    'Your breathing rate last night was well above your usual. This limits the 7-night score.'
                  )
                : t(
                    'fitnessFatigue.trendWarning.skinTemperature',
                    'Your skin temperature has been well above your usual two nights running. This limits the 7-night score.'
                  )}{' '}
              {t(
                'fitnessFatigue.trendWarningDisclaimer',
                'It is not a diagnosis.'
              )}
            </p>
          ))}
          {readiness.overreachingPattern ? (
            <p className="text-sm text-orange-600">
              {t(
                'fitnessFatigue.overreaching',
                'HRV is above and resting heart rate below your usual while training is heavy. That can also be a sign of overreaching, so a high score is not an all-clear.'
              )}
            </p>
          ) : null}
        </div>

        {factors.length > 0 ? (
          <ul className="space-y-1 text-sm">
            {factors.map(([factor, score]) => {
              const vital = VITAL_FACTORS.includes(factor as VitalFactor)
                ? readiness.vitals?.[factor as VitalFactor]
                : undefined;
              return (
                <li key={factor}>
                  <div className="flex justify-between">
                    <span
                      className={
                        factor === readiness.weakest
                          ? 'font-semibold'
                          : 'text-muted-foreground'
                      }
                    >
                      {t(`fitnessFatigue.factor.${factor}`, {
                        defaultValue: {
                          form: 'Training form',
                          sleep: 'Sleep',
                          restingHeartRate: 'Resting heart rate',
                          hrv: 'HRV',
                        }[factor],
                      })}
                    </span>
                    <span className="text-muted-foreground">
                      {score === null
                        ? t('fitnessFatigue.learningShort', 'Learning')
                        : number(score)}
                    </span>
                  </div>
                  {vital ? (
                    <VitalLine
                      factor={factor as VitalFactor}
                      vital={vital}
                      number={number}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}

        <p className="text-xs text-muted-foreground">
          {t(
            'fitnessFatigue.disclaimer',
            'A guide from your own data, not a medical measurement. If how you feel disagrees, go by how you feel.'
          )}
        </p>

        {today ? (
          <>
            <div className="grid grid-cols-3 gap-2">
              <Stat
                label={t('fitnessFatigue.fitness', 'Fitness')}
                value={number(today.fitness)}
              />
              <Stat
                label={t('fitnessFatigue.fatigue', 'Fatigue')}
                value={number(today.fatigue)}
              />
              <Stat
                label={t('fitnessFatigue.form', 'Form')}
                value={number(today.form)}
              />
            </div>
            <div
              className="relative flex items-center gap-0.5"
              style={{ height: BAR_AREA_HEIGHT }}
              role="img"
              aria-label={t(
                'fitnessFatigue.chartLabel',
                'Form over the last four weeks'
              )}
            >
              {recent.map((point) => {
                const size = Math.max(
                  2,
                  Math.round((Math.abs(point.form) / peak) * half)
                );
                return (
                  <div
                    key={point.day}
                    data-testid="form-bar"
                    className="relative flex-1 h-full"
                    title={`${point.day}: ${number(point.form)}`}
                  >
                    <div
                      className={`absolute inset-x-0 rounded-sm ${
                        point.form >= 0 ? 'bg-green-500' : 'bg-orange-500'
                      }`}
                      style={{
                        height: size,
                        top: point.form >= 0 ? half - size : half,
                      }}
                    />
                  </div>
                );
              })}
            </div>
            {status ? (
              <p className="text-xs text-muted-foreground">
                {t(`fitnessFatigue.status.${status}`, {
                  defaultValue: {
                    fresh:
                      'Fresh: recent training is light against what you have built.',
                    tired:
                      'Tired: recent training is heavy against what you have built.',
                    neutral:
                      'Balanced: recent training matches what you have built.',
                    learning: 'Still learning your normal. Keep logging.',
                  }[status],
                })}
              </p>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
};

/** The numbers behind an HRV or resting heart rate factor. */
const VitalLine = ({
  factor,
  vital,
  number,
}: {
  factor: VitalFactor;
  vital: ReadinessVital;
  number: (value: number, digits?: number) => string;
}) => {
  const { t } = useTranslation();
  const unit = factor === 'hrv' ? 'ms' : 'bpm';
  const values = {
    current: number(vital.current, 1),
    baseline: number(vital.baseline, 1),
    low: vital.usualLow === undefined ? '' : number(vital.usualLow, 1),
    high: vital.usualHigh === undefined ? '' : number(vital.usualHigh, 1),
    recent: vital.recentNights ?? 0,
    count: vital.nights ?? 0,
    unit,
  };
  return (
    <p className="text-xs text-muted-foreground">
      {vital.usualLow !== undefined && vital.usualHigh !== undefined
        ? t('fitnessFatigue.vital.weekRange', {
            ...values,
            defaultValue:
              '{{current}} {{unit}} over the last {{recent}} nights; your usual is {{low}} to {{high}} {{unit}} (from {{count}} nights)',
          })
        : t('fitnessFatigue.vital.weekLearning', {
            ...values,
            defaultValue:
              '{{current}} {{unit}} over the last {{recent}} nights; your usual so far is {{baseline}} {{unit}} (from {{count}} nights)',
          })}
      {vital.lastNight !== undefined
        ? ` · ${t('fitnessFatigue.vital.lastNight', {
            value: number(vital.lastNight, 1),
            unit,
            defaultValue: 'last night {{value}} {{unit}}',
          })}`
        : ''}
    </p>
  );
};

export default FitnessFatigueCard;
