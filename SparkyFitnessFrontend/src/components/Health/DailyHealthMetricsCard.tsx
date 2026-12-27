import React from 'react';
import { useTranslation } from 'react-i18next';
import { DailyHealthMetrics, formatRaceTime } from '@workspace/shared';
import {
  Activity,
  BatteryCharging,
  Heart,
  ShieldAlert,
  Zap,
  TrendingUp,
  RefreshCw,
  Flame,
  Footprints,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { hasValidTrainingLoad } from '@/utils/dailyHealthMetrics';

interface DailyHealthMetricsCardProps {
  metrics?: DailyHealthMetrics;
  isLoading?: boolean;
}

export const DailyHealthMetricsCard: React.FC<DailyHealthMetricsCardProps> = ({
  metrics,
  isLoading,
}) => {
  const { t } = useTranslation();
  if (isLoading) {
    return (
      <Card className="w-full animate-pulse p-6">
        <div className="h-6 bg-muted rounded w-1/3 mb-4"></div>
        <div className="grid grid-cols-2 gap-3">
          <div className="h-20 bg-muted rounded-xl"></div>
          <div className="h-20 bg-muted rounded-xl"></div>
          <div className="h-20 bg-muted rounded-xl"></div>
          <div className="h-20 bg-muted rounded-xl"></div>
        </div>
      </Card>
    );
  }

  // The Diary grid is user-arranged and persistent, so this widget always
  // renders once placed: a card that vanished on days with no sync made the
  // layout reflow as you paged between dates, and left you guessing whether
  // the watch had failed to sync or the card had been removed. Say so instead.
  // Users who never want it can drop it in the layout editor.
  if (!metrics) {
    return (
      <Card className="w-full overflow-hidden">
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-teal-500 shrink-0" />
            <CardTitle className="text-base font-bold">
              {t('dailyHealthMetrics.title', 'Daily Wearable Health Summary')}
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <p className="text-sm text-muted-foreground">
            {t(
              'dailyHealthMetrics.empty',
              'No wearable data synced for this day.'
            )}
          </p>
        </CardContent>
      </Card>
    );
  }

  // `== null` rather than a falsy test: 0 is a real reading (a fully drained
  // body battery, a stress level of zero) and must not render as "no data".
  const getBodyBatteryColor = (level?: number | null) => {
    if (level == null) return 'bg-muted-foreground/40';
    if (level >= 75) return 'bg-emerald-500';
    if (level >= 40) return 'bg-amber-500';
    return 'bg-rose-500';
  };

  const getStressColor = (stress?: number | null) => {
    if (stress == null) return 'text-muted-foreground';
    if (stress <= 25) return 'text-emerald-500';
    if (stress <= 50) return 'text-blue-500';
    if (stress <= 75) return 'text-amber-500';
    return 'text-rose-500';
  };

  // Each tile is gated on its own headline value: a provider that reports only
  // some of these (Polar gives resting HR but no body battery or stress) used to
  // render the rest as a wall of "--". These are the same fields the card's
  // own visibility keys on, so the card shows exactly when a tile would.
  const showBodyBattery = metrics.body_battery_highest != null;
  const showStress = metrics.avg_stress_level != null;
  const showRestingHr = metrics.resting_heart_rate != null;
  const showVo2Max = metrics.vo2_max != null;
  const showReadiness = metrics.training_readiness_score != null;
  const showTrainingLoad = hasValidTrainingLoad(metrics);
  const validAcwrRatio =
    metrics.acwr_ratio != null && metrics.acwr_ratio >= 0
      ? metrics.acwr_ratio
      : null;
  const validChronicLoad =
    metrics.chronic_training_load != null && metrics.chronic_training_load >= 0
      ? metrics.chronic_training_load
      : null;

  // Garmin's running fitness figures. Each reading is shown only when present
  // (a watch without the feature leaves it null), and 0 is a real score.
  const racePredictions = [
    {
      key: '5k',
      label: t('dailyHealthMetrics.race5k', '5K'),
      seconds: metrics.race_prediction_5k_seconds,
    },
    {
      key: '10k',
      label: t('dailyHealthMetrics.race10k', '10K'),
      seconds: metrics.race_prediction_10k_seconds,
    },
    {
      key: 'half',
      label: t('dailyHealthMetrics.raceHalf', 'Half'),
      seconds: metrics.race_prediction_half_marathon_seconds,
    },
    {
      key: 'marathon',
      label: t('dailyHealthMetrics.raceMarathon', 'Marathon'),
      seconds: metrics.race_prediction_marathon_seconds,
    },
  ].filter(
    (prediction): prediction is typeof prediction & { seconds: number } =>
      prediction.seconds != null
  );
  const runningScores = [
    {
      key: 'endurance',
      label: t('dailyHealthMetrics.enduranceScore', 'Endurance'),
      value: metrics.endurance_score,
      unit: '',
    },
    {
      key: 'hill',
      label: t('dailyHealthMetrics.hillScore', 'Hill'),
      value: metrics.hill_score,
      unit: '',
    },
    {
      key: 'lactate',
      label: t('dailyHealthMetrics.lactateThreshold', 'Lactate threshold'),
      value: metrics.lactate_threshold_bpm,
      unit: t('dailyHealthMetrics.bpmUnit', 'bpm'),
    },
  ].filter((score) => score.value != null);
  const showRunning = racePredictions.length > 0 || runningScores.length > 0;

  // A single surviving tile in a 2-column grid leaves a dead half-row; let it
  // span the full width instead.
  const loneTile =
    [
      showStress,
      showRestingHr,
      showVo2Max,
      showReadiness,
      showTrainingLoad,
    ].filter(Boolean).length === 1
      ? 'col-span-2 '
      : '';

  return (
    <Card className="w-full overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-teal-500 shrink-0" />
            <CardTitle className="text-base font-bold">
              {t('dailyHealthMetrics.title', 'Daily Wearable Health Summary')}
            </CardTitle>
          </div>
          {metrics.source_provider && (
            <Badge variant="secondary" className="capitalize shrink-0">
              {metrics.source_provider}
            </Badge>
          )}
        </div>
      </CardHeader>

      {/* Fixed 2-column layout: this card lives in a narrow sidebar slot (see
          DailyProgress.tsx), so it must not rely on viewport-width breakpoints
          (sm:/lg:) — those measure the page, not this container, and cause
          overlap/truncation here. */}
      <CardContent className="pt-0 grid grid-cols-2 gap-3">
        {/* Body Battery */}
        {showBodyBattery && (
          <div className="col-span-2 p-3.5 rounded-xl bg-muted/50 border flex flex-col justify-between">
            <div className="flex items-center justify-between mb-2 gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <BatteryCharging className="h-4 w-4 text-emerald-500 shrink-0" />
                <span>
                  {t('dailyHealthMetrics.bodyBattery', 'Body Battery')}
                </span>
              </div>
              <span className="text-xs font-bold text-emerald-500 whitespace-nowrap">
                +{metrics.body_battery_charged ?? 0} / -
                {metrics.body_battery_drained ?? 0}
              </span>
            </div>
            <div className="flex items-baseline gap-2 mb-2 flex-wrap">
              <span className="text-2xl font-black">
                {metrics.body_battery_highest ?? '--'}
              </span>
              <span className="text-xs text-muted-foreground font-medium">
                {t('dailyHealthMetrics.peak', 'peak')}
              </span>
              <span className="text-xs text-muted-foreground font-mono">
                {t('dailyHealthMetrics.low2', '(low: {{val}})', {
                  val: metrics.body_battery_lowest ?? '--',
                })}
              </span>
            </div>
            {metrics.body_battery_highest != null && (
              <div className="w-full bg-muted rounded-full h-2 overflow-hidden">
                <div
                  className={`h-full ${getBodyBatteryColor(metrics.body_battery_highest)}`}
                  style={{
                    width: `${Math.min(100, Math.max(0, metrics.body_battery_highest))}%`,
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* Stress Level */}
        {showStress && (
          <div
            className={`${loneTile}p-3.5 rounded-xl bg-muted/50 border flex flex-col justify-between`}
          >
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
              <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0" />
              <span>{t('dailyHealthMetrics.avgStress', 'Avg Stress')}</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span
                className={`text-2xl font-black ${getStressColor(metrics.avg_stress_level)}`}
              >
                {metrics.avg_stress_level ?? '--'}
              </span>
              <span className="text-xs text-muted-foreground">/ 100</span>
            </div>
            <span className="text-[11px] text-muted-foreground font-mono">
              {t('dailyHealthMetrics.max', 'Max: {{val}}', {
                val: metrics.max_stress_level ?? '--',
              })}
            </span>
          </div>
        )}

        {/* Resting Heart Rate */}
        {showRestingHr && (
          <div
            className={`${loneTile}p-3.5 rounded-xl bg-muted/50 border flex flex-col justify-between`}
          >
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
              <Heart className="h-4 w-4 text-rose-500 shrink-0" />
              <span>{t('dailyHealthMetrics.restingHr', 'Resting HR')}</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-2xl font-black text-rose-500">
                {metrics.resting_heart_rate ?? '--'}
              </span>
              <span className="text-xs text-muted-foreground">bpm</span>
            </div>
            <span className="text-[11px] text-muted-foreground truncate">
              {t('dailyHealthMetrics.recovery', 'Recovery: {{val}}', {
                // `!= null` rather than truthy: a 1-minute HR recovery of 0
                // is a real reading and must not render as "no data".
                val:
                  metrics.heart_rate_recovery_1min != null
                    ? `${metrics.heart_rate_recovery_1min} bpm`
                    : '--',
              })}
            </span>
          </div>
        )}

        {/* VO2 Max */}
        {showVo2Max && (
          <div
            className={`${loneTile}p-3.5 rounded-xl bg-muted/50 border flex flex-col justify-between`}
          >
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
              <TrendingUp className="h-4 w-4 text-cyan-500 shrink-0" />
              <span>{t('dailyHealthMetrics.vo2Max', 'VO2 Max')}</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-2xl font-black text-cyan-500">
                {metrics.vo2_max ?? '--'}
              </span>
              <span className="text-xs text-muted-foreground">ml/kg/min</span>
            </div>
            <span className="text-[11px] text-muted-foreground truncate">
              {t('dailyHealthMetrics.fitnessAge', 'Fit Age: {{val}}', {
                val: metrics.fitness_age ?? '--',
              })}
            </span>
          </div>
        )}

        {/* Training Readiness / Recovery */}
        {showReadiness && (
          <div
            className={`${loneTile}p-3.5 rounded-xl bg-muted/50 border flex flex-col justify-between`}
          >
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
              <Zap className="h-4 w-4 text-yellow-500 shrink-0" />
              <span>{t('dailyHealthMetrics.readiness', 'Readiness')}</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-2xl font-black text-yellow-500">
                {metrics.training_readiness_score ?? '--'}
              </span>
              <span className="text-xs text-muted-foreground">/ 100</span>
            </div>
            <span className="text-[11px] text-muted-foreground font-mono truncate">
              <RefreshCw className="inline h-3 w-3 mr-0.5 text-muted-foreground" />
              {t('dailyHealthMetrics.recHours', 'Rec: {{val}}', {
                // `!= null` rather than truthy: 0h means fully recovered,
                // not missing.
                val:
                  metrics.recovery_time_hours != null
                    ? `${metrics.recovery_time_hours}h`
                    : '--',
              })}
            </span>
          </div>
        )}

        {/* Training Load */}
        {showTrainingLoad && (
          <div
            className={`${loneTile}p-3.5 rounded-xl bg-muted/50 border flex flex-col justify-between`}
          >
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
              <Flame className="h-4 w-4 text-orange-500 shrink-0" />
              <span>
                {t('dailyHealthMetrics.trainingLoad', 'Training Load')}
              </span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-2xl font-black text-orange-500">
                {metrics.acute_training_load ??
                  metrics.weekly_training_load ??
                  '--'}
              </span>
              {/* Label which period the number is: the value falls back to the
                  weekly load when acute is absent, and an unlabelled figure
                  reads as an acute load. */}
              {metrics.acute_training_load != null ? (
                <span className="text-xs text-muted-foreground">
                  {t('dailyHealthMetrics.acute', 'acute')}
                </span>
              ) : metrics.weekly_training_load != null ? (
                <span className="text-xs text-muted-foreground">
                  {t('dailyHealthMetrics.weekly', 'weekly')}
                </span>
              ) : null}
            </div>
            <span className="text-[11px] text-muted-foreground font-mono truncate">
              {validAcwrRatio != null
                ? t('dailyHealthMetrics.ratio', 'Ratio: {{val}}', {
                    val: validAcwrRatio,
                  })
                : validChronicLoad != null
                  ? t('dailyHealthMetrics.chronic', 'Chronic: {{val}}', {
                      val: validChronicLoad,
                    })
                  : '--'}
            </span>
          </div>
        )}

        {/* Running fitness (Garmin race predictions and scores) */}
        {showRunning && (
          <div
            data-testid="running-fitness"
            className="col-span-2 p-3.5 rounded-xl bg-muted/50 border flex flex-col gap-3"
          >
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Footprints className="h-4 w-4 text-indigo-500 shrink-0" />
              <span>
                {t('dailyHealthMetrics.runningFitness', 'Running fitness')}
              </span>
            </div>
            {racePredictions.length > 0 && (
              <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                {racePredictions.map((prediction) => (
                  <div
                    key={prediction.key}
                    className="flex items-baseline justify-between gap-2"
                  >
                    <span className="text-xs text-muted-foreground">
                      {prediction.label}
                    </span>
                    <span className="text-sm font-bold font-mono">
                      {formatRaceTime(prediction.seconds)}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {runningScores.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {runningScores.map((score) => (
                  <div key={score.key} className="flex flex-col">
                    <span className="text-[11px] text-muted-foreground truncate">
                      {score.label}
                    </span>
                    <span className="text-lg font-black text-indigo-500">
                      {score.value}
                      {score.unit && (
                        <span className="ml-0.5 text-xs font-normal text-muted-foreground">
                          {score.unit}
                        </span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
