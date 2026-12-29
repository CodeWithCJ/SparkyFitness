import {
  useId,
  useRef,
  useState,
  type MouseEventHandler,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  sourceDisplayName,
  morningNeedsSevenNightFallback,
  todayInZone,
  dailyScoreStage,
  type DailyScoresResponse,
} from '@workspace/shared';
import {
  Activity,
  ArrowRight,
  CalendarDays,
  Clock,
  Dumbbell,
  Footprints,
  Heart,
  HeartPulse,
  Moon,
  TimerReset,
  Waves,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { ScoreRing } from '@/components/ui/score-ring';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useDailyScores } from '@/hooks/Reports/useReports';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useRecoveryV4,
  type RecoveryMeasurements,
} from '@/hooks/Reports/useRecoveryV4';
import {
  SCORE_TONES,
  recoveryWords,
  morningRecoveryAssessment,
  sleepAssessment,
  strainWords,
  type ScoreTone,
} from './dailyScoreCopy';
import DailyScoresDialog from './DailyScoresDialog';
import { DailyScoreMetric, DailyScoreMetricList } from './DailyScoreMetrics';
import RecoveryVitals from './RecoveryMeasurements';
import { hasRecoveryReadings, visibleScores } from './dailyScoresVisibility';

interface MorningRecovery {
  score: number | null;
  state?: 'provisional' | 'fixed' | 'historical';
  status?: 'ok' | 'learning' | 'noData';
  loading: boolean;
  failed?: boolean;
  future?: boolean;
  useWeeklyIfAvailable?: boolean;
  inputs?: RecoveryMeasurements;
  latest?: RecoveryMeasurements;
  temperatureDeviation?: number;
}

interface DailyScoresCardProps {
  date: string;
  userId?: string | null;
}

interface ScoreMetric {
  icon: LucideIcon;
  label: string;
  shortLabel?: string;
  shortValue?: string;
  value: string;
  missing: boolean;
}

interface ScoreCardProps {
  tone: ScoreTone;
  icon: LucideIcon;
  title: string;
  value: number | null;
  label: string;
  shortLabel?: string;
  qualifier?: string;
  heading: string;
  metrics: ScoreMetric[];
  shortTitle?: string;
  showStage: boolean;
  onOpen: MouseEventHandler<HTMLButtonElement>;
}

const ScoreColumn = ({
  tone,
  icon: Icon,
  title,
  value,
  label,
  shortLabel,
  qualifier,
  heading,
  metrics,
  shortTitle,
  showStage,
  onOpen,
}: ScoreCardProps) => {
  const { t, i18n } = useTranslation();
  const colors = SCORE_TONES[tone];
  const stage = showStage ? dailyScoreStage(value, tone) : null;
  const formatStage = new Intl.NumberFormat(i18n?.language);
  const stageText =
    stage === null
      ? null
      : `${formatStage.format(stage)}/${formatStage.format(5)}`;
  const scoreDescriptionId = useId();
  const metricsHeadingId = useId();
  return (
    <section
      data-testid={`score-card-${tone}`}
      className="min-w-0 @min-[40rem]/scores:row-span-2 @min-[40rem]/scores:grid @min-[40rem]/scores:grid-rows-subgrid"
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={t('dailyScores.openBreakdown', {
          defaultValue: 'View {{title}} breakdown',
          title,
        })}
        aria-describedby={scoreDescriptionId}
        className={cn(
          'group relative flex h-full min-h-11 w-full min-w-0 flex-col items-center justify-start gap-1 rounded-xl border px-1.5 py-3 text-center transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[40rem]/scores:gap-1.5 @min-[40rem]/scores:px-4',
          colors.hero
        )}
      >
        <ScoreRing
          value={value}
          color={colors.ring}
          highlight={colors.highlight}
          size={96}
          strokeWidth={8}
          className="size-[clamp(2rem,100%,4.5rem)] @min-[40rem]/scores:size-[5.5rem]"
          center={
            value === null
              ? undefined
              : new Intl.NumberFormat(i18n?.language).format(Math.round(value))
          }
        />
        <span className="flex min-w-0 items-center justify-center gap-1.5 text-sm font-semibold wrap-anywhere">
          <Icon
            aria-hidden="true"
            className={cn(
              'hidden size-4 shrink-0 @min-[40rem]/scores:block',
              colors.accent
            )}
          />
          {shortTitle ? (
            <>
              <span className="@min-[40rem]/scores:hidden">{shortTitle}</span>
              <span className="hidden @min-[40rem]/scores:inline">{title}</span>
            </>
          ) : (
            title
          )}
        </span>
        {value !== null && (
          <span id={scoreDescriptionId} className="sr-only">
            {t('dailyScores.accessibleScore', {
              defaultValue: '{{score}} out of 100. {{status}}',
              score: Math.round(value),
              status: label,
            })}
            {qualifier && (
              <span>
                {' · '}
                {qualifier}
              </span>
            )}
            {stage !== null && (
              <span>
                {' · '}
                {t('dailyScores.stageOutOfFive', {
                  defaultValue: 'Level {{stage}} of 5',
                  stage: formatStage.format(stage),
                })}
              </span>
            )}
          </span>
        )}
        <span
          id={value === null ? scoreDescriptionId : undefined}
          className={cn(
            'max-w-full text-xs font-medium wrap-anywhere',
            colors.accent
          )}
        >
          {shortLabel && value !== null ? (
            <>
              <span className="@min-[40rem]/scores:hidden">{shortLabel}</span>
              <span className="hidden @min-[40rem]/scores:inline">{label}</span>
            </>
          ) : (
            label
          )}
          {qualifier && (
            <span className="text-muted-foreground">
              {' · '}
              <span>{qualifier}</span>
            </span>
          )}
        </span>
        {stage !== null && (
          <span
            aria-hidden="true"
            className={cn(
              'mt-auto flex flex-wrap items-center justify-center gap-1 pt-1.5',
              colors.accent
            )}
          >
            <span className="flex gap-0.5">
              {[1, 2, 3, 4, 5].map((segment) => (
                <span
                  key={segment}
                  className={cn(
                    'h-1 w-2 rounded-full bg-current',
                    segment > stage && 'opacity-20'
                  )}
                />
              ))}
            </span>
            <span className="text-xs tabular-nums">{stageText}</span>
          </span>
        )}
        <ArrowRight
          aria-hidden="true"
          className="absolute end-3 top-3 hidden size-4 text-muted-foreground group-hover:text-foreground @min-[40rem]/scores:block"
        />
      </button>
      {metrics.length > 0 && (
        <div
          data-testid="score-card-footer"
          className="hidden px-1 py-2 @min-[48rem]/scores:block"
        >
          <section aria-labelledby={metricsHeadingId} className="space-y-2">
            <h4
              id={metricsHeadingId}
              className="text-xs font-medium text-muted-foreground"
            >
              {heading}
            </h4>
            <DailyScoreMetricList
              compact
              className={metrics.length === 1 ? 'grid-cols-1' : undefined}
            >
              {metrics.map((metric) => (
                <DailyScoreMetric key={metric.label} compact {...metric} />
              ))}
            </DailyScoreMetricList>
          </section>
        </div>
      )}
    </section>
  );
};

/** The part of the card that draws a response; split out so it can be tested without the query. */
export const DailyScoresView = ({
  data,
  userId,
  morningRecovery,
}: {
  data: DailyScoresResponse;
  morningRecovery?: MorningRecovery;
  /** Whose scores these are, for the history chart in the breakdown. */
  userId?: string | null;
}) => {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<ScoreTone | null>(null);
  const breakdownTrigger = useRef<HTMLButtonElement>(null);
  const { recovery, strain, sleep } = data;
  const sourceName = sleep.source ? sourceDisplayName(sleep.source) : null;

  const number = new Intl.NumberFormat(i18n?.language);
  const empty = {
    value: t('dailyScores.noData', 'No data'),
    shortValue: '—',
    missing: true,
  };
  const score = (value: number | null | undefined) =>
    value == null
      ? empty
      : {
          value: t('dailyScores.componentScore', {
            defaultValue: '{{score}} / 100',
            score: number.format(Math.round(value)),
          }),
          missing: false,
        };
  const load = (value: number) =>
    strain.score === null
      ? empty
      : {
          value: t('dailyScores.loadPoints', {
            count: value,
            defaultValue: '{{count}} load points',
          }),
          shortValue: t('dailyScores.summaryPoints', {
            defaultValue: '{{value}} pts',
            value: number.format(value),
          }),
          missing: false,
        };

  const recoveryMetrics: ScoreMetric[] = [
    {
      icon: Waves,
      label: t('dailyScores.hrv', 'Heart rate variability'),
      shortLabel: 'HRV',
      ...score(recovery.readiness.factors.hrv),
    },
    {
      icon: HeartPulse,
      label: t('dailyScores.restingHeartRate', 'Resting heart rate'),
      shortLabel: t(
        'dailyScores.morningRecovery.restingPulseShort',
        'Resting HR'
      ),
      ...score(recovery.readiness.factors.restingHeartRate),
    },
    {
      icon: Moon,
      label: t('dailyScores.sleepContribution', 'Sleep contribution'),
      shortLabel: t('dailyScores.sleep', 'Sleep'),
      ...score(recovery.readiness.factors.sleep),
    },
  ];
  const strainMetrics: ScoreMetric[] = [
    {
      icon: Activity,
      label: t('dailyScores.strainCardio', 'Cardio workouts'),
      shortLabel: t('dailyScores.summaryCardio', 'Cardio'),
      ...load(strain.components.cardio),
    },
    {
      icon: Dumbbell,
      label: t('dailyScores.strainLifting', 'Lifting'),
      shortLabel: t('dailyScores.summaryStrength', 'Strength'),
      ...load(strain.components.muscular),
    },
    {
      icon: Footprints,
      label: t('dailyScores.strainOutside', 'Outside workouts'),
      shortLabel: t('dailyScores.summaryDaily', 'Daily activity'),
      ...load(strain.components.allDay),
    },
  ];
  const partLabels = {
    duration: t('dailyScores.sleepPart.duration', 'Time asleep'),
    regularity: t('dailyScores.sleepPart.regularity', 'Regular schedule'),
    interruptions: t('dailyScores.sleepPart.interruptions', 'Interruptions'),
  } as const;
  const partIcons = {
    duration: Clock,
    regularity: CalendarDays,
    interruptions: TimerReset,
  } as const;
  const partShortLabels = {
    duration: t('dailyScores.summaryDuration', 'Duration'),
    regularity: t('dailyScores.summaryRhythm', 'Rhythm'),
    interruptions: t('dailyScores.summaryAwake', 'Awake'),
  };
  const sleepMetrics: ScoreMetric[] = (
    ['duration', 'regularity', 'interruptions'] as const
  ).map((key) => ({
    icon: partIcons[key],
    label: partLabels[key],
    shortLabel: partShortLabels[key],
    ...score(sleep.parts.find((part) => part.key === key)?.score),
  }));

  const hasScores =
    visibleScores(data).length > 0 ||
    morningRecovery?.score != null ||
    morningRecovery?.status === 'learning' ||
    hasRecoveryReadings(morningRecovery?.inputs);
  const showMorning =
    morningRecovery != null &&
    !morningRecovery.future &&
    !(
      recovery.score !== null &&
      (morningRecovery.useWeeklyIfAvailable ||
        (morningRecovery.failed && morningRecovery.score === null))
    );
  const sleepMinutes = morningRecovery?.inputs?.sleepMinutes;
  const rw = recoveryWords(t, recovery);
  const sw = strainWords(t, strain);
  const morningLabel = () => {
    if (morningRecovery?.loading) return t('common.loading', 'Loading…');
    if (morningRecovery?.failed && morningRecovery.score === null)
      return t(
        'dailyScores.morningRecovery.loadFailed',
        'Could not load morning recovery'
      );
    if (morningRecovery?.score != null)
      return morningRecoveryAssessment(t, morningRecovery.score);
    if (morningRecovery?.status === 'learning')
      return t(
        'dailyScores.morningRecovery.learningShort',
        'Building baseline'
      );
    return morningRecovery?.state === 'historical'
      ? t('dailyScores.noData', 'No data')
      : t('dailyScores.morningRecovery.unavailable', 'Morning score pending');
  };

  const cards: {
    tone: ScoreTone;
    icon: LucideIcon;
    title: string;
    value: number | null;
    label: string;
    shortLabel?: string;
    qualifier?: string;
    heading: string;
    metrics: ScoreMetric[];
  }[] = [
    {
      tone: 'recovery',
      icon: Heart,
      title: showMorning
        ? t('dailyScores.morningRecovery.title', 'Morning recovery')
        : t('dailyScores.recovery', 'Recovery'),
      value: showMorning ? morningRecovery.score : recovery.score,
      label: showMorning ? morningLabel() : rw.label,
      qualifier: showMorning
        ? morningRecovery.state === 'provisional' &&
          morningRecovery.score !== null
          ? t('dailyScores.morningRecovery.provisional', 'Provisional')
          : undefined
        : recovery.score !== null
          ? t('dailyScores.weeklyRecovery.shortTitle', '7-night score')
          : undefined,
      heading: t('dailyScores.recoveryContributors', 'Recovery contributors'),
      metrics: !showMorning
        ? recoveryMetrics
        : sleepMinutes != null
          ? [
              {
                icon: Moon,
                label: t('dailyScores.sleepPart.duration', 'Time asleep'),
                value:
                  sleepMinutes < 60
                    ? t('dailyScores.overviewSleepMinutes', '{{value}} min', {
                        value: number.format(sleepMinutes),
                      })
                    : t(
                        'dailyScores.morningRecovery.sleepDurationCompact',
                        '{{hours}}h {{minutes}}m',
                        {
                          hours: number.format(Math.floor(sleepMinutes / 60)),
                          minutes: number.format(Math.floor(sleepMinutes % 60)),
                        }
                      ),
                missing: false,
              },
            ]
          : [],
    },
    {
      tone: 'strain',
      icon: Zap,
      title: t('dailyScores.strain', 'Strain'),
      value: strain.score,
      label: sw.label,
      shortLabel: sw.chip,
      heading: t('dailyScores.strainContributors', "Today's activity load"),
      metrics: strainMetrics,
    },
    {
      tone: 'sleep',
      icon: Moon,
      title: t('dailyScores.sleep', 'Sleep'),
      value: sleep.score,
      label: sleepAssessment(t, sleep.score),
      heading:
        sleep.scoreSource === 'device'
          ? t('dailyScores.sparkySleepContributors', 'Sparky sleep breakdown')
          : t('dailyScores.sleepContributors', 'Your sleep contributors'),
      qualifier:
        sleep.score != null && sleep.scoreSource
          ? sleep.scoreSource === 'device'
            ? t('dailyScores.sleepDeviceShort', 'Device score')
            : t('dailyScores.sparkyScore', 'Sparky score')
          : undefined,
      metrics: sleep.parts.length > 0 ? sleepMetrics : [],
    },
  ];

  if (!hasScores) return null;

  return (
    <div className="flex h-full flex-col gap-3">
      <section className="@container/scores space-y-2 rounded-2xl border border-border/70 bg-card px-3 pb-3 @min-[40rem]/scores:px-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <h2 className="text-sm font-semibold">
            {t('dailyScores.title', 'Daily scores')}
          </h2>
          <button
            type="button"
            onClick={(event) => {
              breakdownTrigger.current = event.currentTarget;
              setTab('recovery');
            }}
            className="flex min-h-11 items-center gap-1 rounded-md px-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('dailyScores.detailsShort', 'Details')}
            <ArrowRight aria-hidden="true" className="size-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-x-1.5 gap-y-1 @min-[40rem]/scores:gap-x-3">
          {cards.map((c) => (
            <ScoreColumn
              key={c.tone}
              tone={c.tone}
              icon={c.icon}
              title={c.title}
              value={c.value}
              label={c.label}
              shortLabel={c.shortLabel}
              qualifier={c.qualifier}
              showStage={c.tone !== 'recovery' || showMorning}
              heading={c.heading}
              metrics={c.metrics}
              shortTitle={
                c.tone === 'recovery' && showMorning
                  ? t('dailyScores.recovery', 'Recovery')
                  : undefined
              }
              onOpen={(event) => {
                breakdownTrigger.current = event.currentTarget;
                setTab(c.tone);
              }}
            />
          ))}
        </div>
        {showMorning && morningRecovery.inputs && (
          <RecoveryVitals
            overview
            inputs={morningRecovery.inputs}
            latest={morningRecovery.latest}
            temperatureDeviation={morningRecovery.temperatureDeviation}
            onOpen={(event) => {
              breakdownTrigger.current = event.currentTarget;
              setTab('recovery');
            }}
          />
        )}
      </section>
      <DailyScoresDialog
        data={data}
        tab={tab}
        onTabChange={(next) => setTab(next)}
        onClose={() => setTab(null)}
        onCloseAutoFocus={(event) => {
          if (!breakdownTrigger.current?.isConnected) return;
          event.preventDefault();
          breakdownTrigger.current.focus();
        }}
        sourceName={sourceName}
        prioritizeMorning={showMorning}
        visible={cards.map(({ tone }) => tone)}
        userId={userId}
      />
    </div>
  );
};

const DailyScoresCard = ({ date, userId }: DailyScoresCardProps): ReactNode => {
  const { t } = useTranslation();
  const { timezone } = usePreferences();
  const { data, isLoading, isError } = useDailyScores(date, userId);
  const today = todayInZone(timezone);
  const hasMorning = date <= today;
  const morning = useRecoveryV4(date, 7, userId, Boolean(data) && hasMorning, {
    watchMorning: date === today,
    hasWeeklyScore: data?.recovery.score != null,
  });
  const overnight = morning.data?.rows.find((row) => row.date === date);
  const state = overnight?.morning?.state;
  const value =
    state === 'fixed' ? overnight?.morning?.score : overnight?.score;
  const useWeeklyIfAvailable = morningNeedsSevenNightFallback(overnight, value);

  if (isLoading) {
    return <Skeleton className="h-96 w-full" />;
  }
  if (isError || !data) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('dailyScores.loadFailed', 'Failed to load daily scores.')}
      </p>
    );
  }
  return (
    <DailyScoresView
      data={data}
      userId={userId}
      morningRecovery={
        hasMorning
          ? morning.data === null
            ? undefined
            : {
                score: value ?? null,
                state,
                status: overnight?.status,
                useWeeklyIfAvailable,
                loading: morning.isLoading,
                failed: morning.isError,
                inputs:
                  state === 'fixed'
                    ? overnight?.morning?.point?.nightInputs
                    : overnight?.nightInputs,
                latest:
                  state === 'fixed' &&
                  overnight?.source &&
                  overnight.morning?.point?.source === overnight.source
                    ? overnight.nightInputs
                    : undefined,
                temperatureDeviation:
                  state !== 'fixed' ||
                  overnight?.morning?.point?.source === overnight?.source
                    ? overnight?.skinTempDeviationC
                    : undefined,
              }
          : { score: null, loading: false, future: true }
      }
    />
  );
};

export default DailyScoresCard;
