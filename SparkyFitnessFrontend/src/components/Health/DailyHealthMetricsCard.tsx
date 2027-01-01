import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type DailyHealthMetrics,
  formatRaceTime,
  sourceDisplayName,
} from '@workspace/shared';
import {
  Activity,
  BatteryCharging,
  ChevronDown,
  Flame,
  Footprints,
  Heart,
  Watch,
  Wind,
  Zap,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import {
  bodyBattery,
  supplementalWearableReadings,
  trainingLoad,
  wearableLevel,
} from '@/utils/dailyHealthMetrics';

interface DailyHealthMetricsCardProps {
  metrics?: DailyHealthMetrics;
  isLoading?: boolean;
}

function BatterySummary({
  battery: { high, low, charged, drained },
  format,
}: {
  battery: NonNullable<ReturnType<typeof bodyBattery>>;
  format: (value: number) => string;
}) {
  const { t } = useTranslation();
  const heading = useId();
  const levels = [
    { label: t('dailyHealthMetrics.lowLabel', 'Low'), value: low },
    { label: t('dailyHealthMetrics.peak', 'Peak'), value: high },
  ];
  const changes = [
    {
      label: t('dailyHealthMetrics.charged', 'Charged'),
      value: charged,
      sign: '+',
    },
    {
      label: t('dailyHealthMetrics.drained', 'Drained'),
      value: drained,
      sign: '−',
    },
  ];
  return (
    <section
      aria-labelledby={heading}
      className="flex min-w-0 flex-col justify-center gap-2 rounded-xl bg-teal-500/8 p-3 @min-[48rem]/wearable:gap-3 @min-[48rem]/wearable:p-4 dark:bg-teal-400/10"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 @min-[48rem]/wearable:flex-col @min-[48rem]/wearable:items-stretch">
        <h4
          id={heading}
          className="flex items-center gap-2 text-sm font-semibold"
        >
          <BatteryCharging
            aria-hidden="true"
            className="size-5 shrink-0 text-teal-700 dark:text-teal-300"
          />
          {t('dailyHealthMetrics.bodyBattery', 'Body Battery')}
        </h4>
        {(low != null || high != null) && (
          <dl className="flex flex-wrap justify-between gap-4">
            {levels.map(
              ({ label, value }) =>
                value != null && (
                  <div key={label} className="last:text-end only:text-start">
                    <dt className="text-xs text-foreground/70">{label}</dt>
                    <dd className="text-xl leading-tight font-semibold tracking-tight @min-[48rem]/wearable:text-3xl">
                      {format(value)}
                    </dd>
                  </div>
                )
            )}
          </dl>
        )}
      </div>
      {/* This is the day's range, never a live battery level. */}
      {low != null && high != null && high >= low && (
        <div
          aria-hidden="true"
          className="hidden items-center gap-2 text-xs text-foreground/70 @min-[13rem]/wearable:flex"
        >
          {format(0)}
          <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-teal-700/15 dark:bg-teal-300/15">
            <div
              className="absolute inset-y-0 -mx-0.5 rounded-full bg-teal-600 dark:bg-teal-300"
              style={{
                insetInlineStart: `${low}%`,
                insetInlineEnd: `${100 - high}%`,
              }}
            />
          </div>
          {format(100)}
        </div>
      )}
      {(charged != null || drained != null) && (
        <dl className="flex flex-wrap justify-between gap-2 text-sm">
          {changes.map(
            ({ label, value, sign }) =>
              value != null && (
                <div
                  key={sign}
                  className="flex flex-wrap items-baseline gap-x-1.5"
                >
                  <dt className="text-xs text-foreground/70">{label}</dt>
                  <dd
                    dir="ltr"
                    className={cn(
                      'font-semibold',
                      sign === '+' && 'text-teal-700 dark:text-teal-300'
                    )}
                  >
                    {value === 0 ? format(0) : sign + format(Math.abs(value))}
                  </dd>
                </div>
              )
          )}
        </dl>
      )}
    </section>
  );
}

export function DailyHealthMetricsCard({
  metrics,
  isLoading,
}: DailyHealthMetricsCardProps) {
  const { t, i18n } = useTranslation();
  const { format } = new Intl.NumberFormat(i18n?.language || undefined);
  const bpm = t('dailyHealthMetrics.bpmUnit', 'bpm');
  const avgStress = wearableLevel(metrics?.avg_stress_level);
  const readiness = wearableLevel(metrics?.training_readiness_score);
  const battery = metrics && bodyBattery(metrics);
  const { maxStress, heartRateRecovery, fitnessAge, recoveryTime } =
    supplementalWearableReadings(metrics);
  const load = metrics && trainingLoad(metrics);
  const loadUnits = {
    acute: t('dailyHealthMetrics.acute', 'acute'),
    weekly: t('dailyHealthMetrics.weekly', 'weekly'),
    chronic: t('dailyHealthMetrics.chronicLabel', 'chronic'),
    ratio: t('dailyHealthMetrics.ratioLabel', 'ratio'),
  };
  const loadDetails = [
    load?.weekly != null && (
      <span key="weekly">
        {t('dailyHealthMetrics.weeklyDetail', 'Weekly: {{val}}', {
          val: format(load.weekly),
        })}
      </span>
    ),
    load?.chronic != null && (
      <span key="chronic">
        {t('dailyHealthMetrics.chronic', 'Chronic: {{val}}', {
          val: format(load.chronic),
        })}
      </span>
    ),
    load?.ratio != null && (
      <span key="ratio">
        {t('dailyHealthMetrics.ratio', 'Ratio: {{val}}', {
          val: format(load.ratio),
        })}
      </span>
    ),
  ].filter(Boolean);
  const running = [
    {
      id: 'endurance',
      label: t('dailyHealthMetrics.enduranceScore', 'Endurance'),
      value: metrics?.endurance_score,
    },
    {
      id: 'hill',
      label: t('dailyHealthMetrics.hillScore', 'Hill'),
      value: metrics?.hill_score,
    },
    {
      id: 'lactate',
      label: t('dailyHealthMetrics.lactateThreshold', 'Lactate threshold'),
      value: metrics?.lactate_threshold_bpm,
      unit: bpm,
    },
  ].filter(
    (item): item is typeof item & { value: number } => item.value != null
  );
  const readings = [
    {
      id: 'stress',
      icon: Activity,
      tone: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
      name:
        avgStress != null
          ? t('dailyHealthMetrics.avgStress', 'Avg Stress')
          : t('dailyHealthMetrics.maxStress', 'Max Stress'),
      value: avgStress ?? maxStress,
      unit: `/ ${format(100)}`,
      detail:
        avgStress != null &&
        maxStress != null &&
        t('dailyHealthMetrics.max', 'Max: {{val}}', {
          val: format(maxStress),
        }),
    },
    {
      id: 'heart',
      icon: Heart,
      tone: 'bg-rose-500/10 text-rose-700 dark:text-rose-300',
      name:
        metrics?.resting_heart_rate != null
          ? t('dailyHealthMetrics.restingHr', 'Resting HR')
          : t('dailyHealthMetrics.heartRateRecoveryTitle', '1-min HR recovery'),
      value: metrics?.resting_heart_rate ?? heartRateRecovery,
      unit: bpm,
      detail:
        metrics?.resting_heart_rate != null &&
        heartRateRecovery != null &&
        t('dailyHealthMetrics.heartRateRecovery', '1 min recovery: {{val}}', {
          val: `${format(heartRateRecovery)} ${bpm}`,
        }),
    },
    {
      id: 'vo2',
      icon: Wind,
      tone: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
      name:
        metrics?.vo2_max != null
          ? t('dailyHealthMetrics.vo2Max', 'VO₂ Max')
          : t('dailyHealthMetrics.fitnessAgeTitle', 'Fitness age'),
      value: metrics?.vo2_max ?? fitnessAge,
      unit:
        metrics?.vo2_max != null
          ? t('vo2MaxTrend.unit', 'ml/kg/min')
          : t('dailyHealthMetrics.yearsUnit', 'years'),
      detail:
        metrics?.vo2_max != null &&
        fitnessAge != null &&
        t('dailyHealthMetrics.fitnessAge', 'Fitness age: {{val}}', {
          val: format(fitnessAge),
        }),
    },
    {
      id: 'readiness',
      icon: Zap,
      tone: 'bg-teal-500/10 text-teal-700 dark:text-teal-300',
      name:
        readiness != null
          ? t('dailyHealthMetrics.readiness', 'Readiness')
          : t('dailyHealthMetrics.recoveryTimeTitle', 'Recovery time'),
      value: readiness ?? recoveryTime,
      unit:
        readiness != null
          ? `/ ${format(100)}`
          : t('dailyHealthMetrics.hoursUnit', 'h'),
      detail:
        readiness != null &&
        recoveryTime != null &&
        t('dailyHealthMetrics.recoveryTime', 'Recovery: {{val}} h', {
          val: format(recoveryTime),
        }),
    },
    {
      id: 'load',
      icon: Flame,
      tone: 'bg-orange-500/10 text-orange-700 dark:text-orange-300',
      name: t('dailyHealthMetrics.trainingLoad', 'Training Load'),
      value: load?.value,
      unit: load && loadUnits[load.kind],
      detail: loadDetails.length > 0 && loadDetails,
    },
    {
      id: 'running',
      icon: Footprints,
      tone: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
      name: t('dailyHealthMetrics.runningFitness', 'Running fitness'),
      value: running[0]?.value,
      unit: running[0]?.unit,
      detail: running[0]?.label,
    },
  ].filter(
    (item): item is typeof item & { value: number } => item.value != null
  );
  const predictions = [
    {
      id: '5k',
      label: t('dailyHealthMetrics.race5k', '5K'),
      seconds: metrics?.race_prediction_5k_seconds,
    },
    {
      id: '10k',
      label: t('dailyHealthMetrics.race10k', '10K'),
      seconds: metrics?.race_prediction_10k_seconds,
    },
    {
      id: 'half',
      label: t('dailyHealthMetrics.raceHalf', 'Half'),
      seconds: metrics?.race_prediction_half_marathon_seconds,
    },
    {
      id: 'marathon',
      label: t('dailyHealthMetrics.raceMarathon', 'Marathon'),
      seconds: metrics?.race_prediction_marathon_seconds,
    },
  ].filter(
    (item): item is typeof item & { seconds: number } => item.seconds != null
  );
  const runningDetails = [
    ...running.slice(1).map(({ id, label, value, unit }) => ({
      id,
      label,
      value: format(value),
      unit,
    })),
    ...predictions.map(({ id, label, seconds }) => ({
      id,
      label,
      value: formatRaceTime(seconds),
      unit: undefined,
    })),
  ];
  const runningTitle =
    running.length > 1
      ? t('dailyHealthMetrics.runningDetails', 'Running details')
      : t('dailyHealthMetrics.racePredictions', 'Race predictions');
  const runningList = (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] gap-x-4 gap-y-2">
      {runningDetails.map(({ id, label, value, unit }) => (
        <div key={id} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-lg font-semibold">
            <span>{value}</span>
            {unit && (
              <span className="ms-1 text-xs font-normal text-muted-foreground">
                {unit}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
  const summary = !!battery || readings.length > 0;
  const hasContent = summary || runningDetails.length > 0;
  return (
    <Card
      lang={i18n?.language}
      className="@container/wearable w-full wrap-anywhere tabular-nums"
    >
      <CardHeader className="p-4 pb-3 @min-[40rem]/wearable:p-5 @min-[40rem]/wearable:pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base leading-tight">
            {t('dailyHealthMetrics.title', 'Wearable summary')}
          </CardTitle>
          {!isLoading && hasContent && metrics?.source_provider && (
            <Badge
              variant="secondary"
              className="max-w-full gap-1.5 font-medium"
            >
              <Watch aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="min-w-0">
                {sourceDisplayName(metrics.source_provider)}
              </span>
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent
        className="space-y-4 px-4 pb-4 @min-[40rem]/wearable:px-5 @min-[40rem]/wearable:pb-5"
        aria-busy={isLoading || undefined}
      >
        {isLoading ? (
          <Skeleton className="h-28 w-full rounded-xl" />
        ) : !hasContent ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'dailyHealthMetrics.empty',
              'No wearable data synced for this day.'
            )}
          </p>
        ) : (
          <>
            {summary && (
              <div
                className={cn(
                  'grid gap-4 @min-[40rem]/wearable:gap-6',
                  battery &&
                    readings.length > 0 &&
                    '@min-[48rem]/wearable:grid-cols-[minmax(15rem,1fr)_2.6fr]'
                )}
              >
                {battery && (
                  <BatterySummary battery={battery} format={format} />
                )}
                {readings.length > 0 && (
                  <dl
                    className={cn(
                      'grid min-w-0 gap-x-4 gap-y-3 @min-[40rem]/wearable:gap-y-5',
                      readings.length > 1 &&
                        '@min-[17rem]/wearable:grid-cols-2',
                      readings.length >= 3 &&
                        readings.length !== 4 &&
                        '@min-[36rem]/wearable:grid-cols-3'
                    )}
                  >
                    {readings.map(
                      ({ id, icon: Icon, tone, name, value, unit, detail }) => (
                        <div
                          key={id}
                          data-testid={
                            id === 'running' ? 'running-fitness' : undefined
                          }
                          className="row-span-3 grid min-w-0 grid-rows-subgrid items-start gap-y-0"
                        >
                          <dt className="flex items-center gap-2 text-sm font-medium hyphens-auto [hyphenate-limit-chars:7_3_3]">
                            <Icon
                              aria-hidden="true"
                              className={cn(
                                'size-6 shrink-0 rounded-lg p-1',
                                tone
                              )}
                            />
                            {name}
                          </dt>
                          <dd className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
                            <span className="text-xl font-semibold tracking-tight text-foreground @min-[40rem]/wearable:text-2xl">
                              {format(value)}
                            </span>
                            {unit && <span>{unit}</span>}
                          </dd>
                          {detail && (
                            <dd className="flex flex-col text-xs text-muted-foreground">
                              {detail}
                            </dd>
                          )}
                        </div>
                      )
                    )}
                  </dl>
                )}
              </div>
            )}
            {runningDetails.length > 0 &&
              (summary ? (
                <details className="group border-t" key={metrics?.entry_date}>
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                    {runningTitle}
                    <ChevronDown
                      aria-hidden="true"
                      className="ms-auto size-4 shrink-0 text-muted-foreground group-open:rotate-180"
                    />
                  </summary>
                  {runningList}
                </details>
              ) : (
                <section>
                  <h4 className="mb-2 text-sm font-medium">{runningTitle}</h4>
                  {runningList}
                </section>
              ))}
          </>
        )}
      </CardContent>
    </Card>
  );
}
