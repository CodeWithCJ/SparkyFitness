import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type DailyHealthMetrics,
  formatRaceTime,
  sourceDisplayName,
} from '@workspace/shared';
import {
  Activity,
  BatteryCharging,
  Flame,
  Footprints,
  Heart,
  ShieldAlert,
  TrendingUp,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { hasValidTrainingLoad } from '@/utils/dailyHealthMetrics';

interface DailyHealthMetricsCardProps {
  metrics?: DailyHealthMetrics;
  isLoading?: boolean;
}

const tileClass =
  'min-w-0 border-b border-border/60 px-1 py-2 @min-[40rem]/wearable:px-3';

function TileHeading({
  icon: Icon,
  tone,
  children,
}: {
  icon: LucideIcon;
  tone: string;
  children: ReactNode;
}) {
  return (
    <h4 className="flex items-center gap-2 text-sm leading-tight font-medium">
      <Icon aria-hidden="true" className={cn('size-4 shrink-0', tone)} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </h4>
  );
}

function Reading({ value, unit }: { value: string; unit?: string }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
      <span className="text-xl leading-none font-semibold tracking-tight tabular-nums @min-[40rem]/wearable:text-2xl">
        {value}
      </span>
      {unit && <span className="text-xs text-muted-foreground">{unit}</span>}
    </p>
  );
}

function BatteryRange({ low, high }: { low?: number; high: number }) {
  if (!Number.isFinite(high) || high < 0 || high > 100) return null;
  const start = low != null && low >= 0 && low <= high ? low : high;

  return (
    <div aria-hidden="true" className="mt-3 space-y-1.5">
      <div className="relative mx-1 h-2 rounded-full bg-emerald-500/15">
        <div
          className="absolute inset-y-0 rounded-full bg-emerald-500"
          style={{ insetInlineStart: `${start}%`, width: `${high - start}%` }}
        />
        {start !== high && (
          <span
            className="absolute top-1/2 size-2.5 -translate-y-1/2 rounded-full border border-emerald-600 bg-card ltr:-translate-x-1/2 rtl:translate-x-1/2 dark:border-emerald-400"
            style={{ insetInlineStart: `${start}%` }}
          />
        )}
        <span
          className="absolute top-1/2 size-2.5 -translate-y-1/2 rounded-full bg-emerald-600 ring-2 ring-card ltr:-translate-x-1/2 rtl:translate-x-1/2 dark:bg-emerald-400"
          style={{ insetInlineStart: `${high}%` }}
        />
      </div>
      <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
        <span>0</span>
        <span>100</span>
      </div>
    </div>
  );
}

export function DailyHealthMetricsCard({
  metrics,
  isLoading,
}: DailyHealthMetricsCardProps) {
  const { t, i18n } = useTranslation();
  const batteryHeading = useId();
  const number = new Intl.NumberFormat(i18n?.language);
  const title = t('dailyHealthMetrics.title', 'Daily Wearable Health Summary');
  const bpm = t('dailyHealthMetrics.bpmUnit', 'bpm');
  const batteryHigh = metrics?.body_battery_highest;
  const batteryLow = metrics?.body_battery_lowest;
  const charged = metrics?.body_battery_charged;
  const drained = metrics?.body_battery_drained;
  const reportedAcute = metrics?.acute_training_load;
  const weekly = metrics?.weekly_training_load;
  const ratio = metrics?.acwr_ratio;
  const chronic = metrics?.chronic_training_load;
  const validRatio = ratio != null && ratio >= 0 ? ratio : null;
  const validChronic = chronic != null && chronic >= 0 ? chronic : null;
  // Polar's zero strain plus a negative sentinel does not take precedence over a weekly reading.
  const acute =
    reportedAcute === 0 &&
    validRatio == null &&
    validChronic == null &&
    ((ratio != null && ratio < 0) || (chronic != null && chronic < 0))
      ? null
      : reportedAcute;

  const readings = metrics
    ? [
        {
          key: 'stress',
          icon: ShieldAlert,
          tone: 'text-amber-700 dark:text-amber-400',
          name: t('dailyHealthMetrics.avgStress', 'Avg Stress'),
          value: metrics.avg_stress_level,
          unit: '/ 100',
          detail:
            metrics.max_stress_level != null
              ? t('dailyHealthMetrics.max', 'Max: {{val}}', {
                  val: number.format(metrics.max_stress_level),
                })
              : undefined,
        },
        {
          key: 'heart',
          icon: Heart,
          tone: 'text-rose-700 dark:text-rose-400',
          name: t('dailyHealthMetrics.restingHr', 'Resting HR'),
          value: metrics.resting_heart_rate,
          unit: bpm,
          detail:
            metrics.heart_rate_recovery_1min != null
              ? t(
                  'dailyHealthMetrics.heartRateRecovery',
                  'HR recovery after 1 min: {{val}}',
                  {
                    val: `${number.format(metrics.heart_rate_recovery_1min)} ${bpm}`,
                  }
                )
              : undefined,
        },
        {
          key: 'vo2',
          icon: TrendingUp,
          tone: 'text-cyan-700 dark:text-cyan-400',
          name: t('dailyHealthMetrics.vo2Max', 'VO₂ Max'),
          value: metrics.vo2_max,
          unit: 'ml/kg/min',
          detail:
            metrics.fitness_age != null
              ? t('dailyHealthMetrics.fitnessAge', 'Fit Age: {{val}}', {
                  val: number.format(metrics.fitness_age),
                })
              : undefined,
        },
        {
          key: 'readiness',
          icon: Zap,
          tone: 'text-amber-700 dark:text-yellow-400',
          name: t('dailyHealthMetrics.readiness', 'Readiness'),
          value: metrics.training_readiness_score,
          unit: '/ 100',
          detail:
            metrics.recovery_time_hours != null
              ? t('dailyHealthMetrics.recoveryTime', 'Recovery time: {{val}}', {
                  val: t('dailyHealthMetrics.hoursShort', '{{val}} h', {
                    val: number.format(metrics.recovery_time_hours),
                  }),
                })
              : undefined,
        },
        {
          key: 'load',
          icon: Flame,
          tone: 'text-orange-700 dark:text-orange-400',
          name: t('dailyHealthMetrics.trainingLoad', 'Training Load'),
          value: hasValidTrainingLoad(metrics)
            ? (acute ?? weekly ?? validChronic ?? validRatio)
            : null,
          unit:
            acute != null
              ? t('dailyHealthMetrics.acute', 'acute')
              : weekly != null
                ? t('dailyHealthMetrics.weekly', 'weekly')
                : validChronic != null
                  ? t('dailyHealthMetrics.chronicLabel', 'chronic')
                  : t('dailyHealthMetrics.ratioLabel', 'ratio'),
          detail:
            validRatio != null &&
            (acute != null || weekly != null || validChronic != null)
              ? t('dailyHealthMetrics.ratio', 'Ratio: {{val}}', {
                  val: number.format(validRatio),
                })
              : validChronic != null && (acute != null || weekly != null)
                ? t('dailyHealthMetrics.chronic', 'Chronic: {{val}}', {
                    val: number.format(validChronic),
                  })
                : undefined,
        },
      ].filter(
        (reading): reading is typeof reading & { value: number } =>
          reading.value != null
      )
    : [];
  const runningScores = [
    {
      key: 'endurance',
      label: t('dailyHealthMetrics.enduranceScore', 'Endurance'),
      value: metrics?.endurance_score,
    },
    {
      key: 'hill',
      label: t('dailyHealthMetrics.hillScore', 'Hill'),
      value: metrics?.hill_score,
    },
    {
      key: 'lactate',
      label: t('dailyHealthMetrics.lactateThreshold', 'Lactate threshold'),
      value: metrics?.lactate_threshold_bpm,
      unit: bpm,
    },
  ].filter(
    (score): score is typeof score & { value: number } => score.value != null
  );
  const predictions = [
    {
      key: '5k',
      label: t('dailyHealthMetrics.race5k', '5K'),
      seconds: metrics?.race_prediction_5k_seconds,
    },
    {
      key: '10k',
      label: t('dailyHealthMetrics.race10k', '10K'),
      seconds: metrics?.race_prediction_10k_seconds,
    },
    {
      key: 'half',
      label: t('dailyHealthMetrics.raceHalf', 'Half'),
      seconds: metrics?.race_prediction_half_marathon_seconds,
    },
    {
      key: 'marathon',
      label: t('dailyHealthMetrics.raceMarathon', 'Marathon'),
      seconds: metrics?.race_prediction_marathon_seconds,
    },
  ].filter(
    (prediction): prediction is typeof prediction & { seconds: number } =>
      prediction.seconds != null
  );
  const showRunning = runningScores.length > 0;
  const cardCount = readings.length + Number(showRunning);

  return (
    <Card className="@container/wearable w-full rounded-2xl shadow-none">
      <CardHeader className="p-4 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex min-w-0 items-center gap-2 text-base leading-tight">
            <Activity
              aria-hidden="true"
              className="size-5 shrink-0 text-teal-700 dark:text-teal-400"
            />
            <span>{title}</span>
          </CardTitle>
          {!isLoading && metrics?.source_provider && (
            <Badge
              variant="outline"
              className="max-w-full wrap-anywhere font-medium"
            >
              {sourceDisplayName(metrics.source_provider)}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent
        className="space-y-3 px-4 pb-4"
        aria-busy={isLoading || undefined}
      >
        {isLoading ? (
          <Skeleton className="h-28 w-full rounded-xl" />
        ) : !cardCount && batteryHigh == null && !predictions.length ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'dailyHealthMetrics.empty',
              'No wearable data synced for this day.'
            )}
          </p>
        ) : (
          <>
            {batteryHigh != null && (
              <section
                aria-labelledby={batteryHeading}
                className="min-w-0 rounded-xl bg-emerald-500/7 p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                  <div className="space-y-1.5">
                    <h4
                      id={batteryHeading}
                      className="flex items-center gap-2 text-sm font-medium"
                    >
                      <BatteryCharging
                        aria-hidden="true"
                        className="size-4 shrink-0 text-emerald-700 dark:text-emerald-400"
                      />
                      {t('dailyHealthMetrics.bodyBattery', 'Body Battery')}
                    </h4>
                    <Reading
                      value={number.format(batteryHigh)}
                      unit={t('dailyHealthMetrics.peak', 'peak')}
                    />
                    {batteryLow != null && (
                      <p className="text-xs text-muted-foreground">
                        {t('dailyHealthMetrics.low', 'low: {{val}}', {
                          val: number.format(batteryLow),
                        })}
                      </p>
                    )}
                  </div>
                  {(charged != null || drained != null) && (
                    <dl className="flex flex-wrap gap-3 text-xs">
                      {charged != null && (
                        <div>
                          <dt className="text-muted-foreground">
                            {t('dailyHealthMetrics.charged', 'Charged')}
                          </dt>
                          <dd className="mt-0.5 font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                            +{number.format(charged)}
                          </dd>
                        </div>
                      )}
                      {drained != null && (
                        <div>
                          <dt className="text-muted-foreground">
                            {t('dailyHealthMetrics.drained', 'Drained')}
                          </dt>
                          <dd className="mt-0.5 font-semibold tabular-nums">
                            −{number.format(drained)}
                          </dd>
                        </div>
                      )}
                    </dl>
                  )}
                </div>
                <BatteryRange
                  low={batteryLow ?? undefined}
                  high={batteryHigh}
                />
              </section>
            )}
            {cardCount > 0 && (
              <div
                className={cn(
                  'grid grid-cols-1 gap-x-3 @min-[16rem]/wearable:grid-cols-2 @min-[42rem]/wearable:grid-cols-3',
                  cardCount % 2 === 1 &&
                    '@min-[16rem]/wearable:[&>*:last-child]:col-span-full',
                  cardCount % 3 === 1
                    ? '@min-[42rem]/wearable:[&>*:last-child]:col-span-full'
                    : '@min-[42rem]/wearable:[&>*:last-child]:col-auto',
                  cardCount === 2 && '@min-[42rem]/wearable:grid-cols-2'
                )}
              >
                {readings.map(
                  ({ key, icon, tone, name, value, unit, detail }) => (
                    <section key={key} className={cn(tileClass, 'space-y-1.5')}>
                      <TileHeading icon={icon} tone={tone}>
                        {name}
                      </TileHeading>
                      <Reading value={number.format(value)} unit={unit} />
                      {detail && (
                        <p className="text-xs tabular-nums text-muted-foreground">
                          {detail}
                        </p>
                      )}
                    </section>
                  )
                )}
                {showRunning && (
                  <section
                    data-testid="running-fitness"
                    className={cn(tileClass, 'space-y-1.5')}
                  >
                    <TileHeading
                      icon={Footprints}
                      tone="text-indigo-700 dark:text-indigo-400"
                    >
                      {t(
                        'dailyHealthMetrics.runningFitness',
                        'Running fitness'
                      )}
                    </TileHeading>
                    <dl className="flex flex-wrap gap-x-5 gap-y-2">
                      {runningScores.map(({ key, label, value, unit }) => (
                        <div key={key} className="space-y-1">
                          <dt className="text-xs text-muted-foreground">
                            {label}
                          </dt>
                          <dd>
                            <Reading value={number.format(value)} unit={unit} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                )}
              </div>
            )}
            {predictions.length > 0 && (
              <details className="group border-t border-border/70">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <Footprints
                    aria-hidden="true"
                    className="size-4 shrink-0 text-indigo-700 dark:text-indigo-400"
                  />
                  {t('dailyHealthMetrics.racePredictions', 'Race predictions')}
                  <span
                    aria-hidden="true"
                    className="ms-auto text-muted-foreground group-open:rotate-90"
                  >
                    ›
                  </span>
                </summary>
                <dl className="grid grid-cols-2 gap-2 @min-[40rem]/wearable:grid-cols-4">
                  {predictions.map(({ key, label, seconds }) => (
                    <div
                      key={key}
                      className="rounded-lg bg-card/60 px-2.5 py-2"
                    >
                      <dt className="text-xs wrap-anywhere text-muted-foreground">
                        {label}
                      </dt>
                      <dd className="mt-1 text-lg font-semibold tabular-nums">
                        {formatRaceTime(seconds)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
