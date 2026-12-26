import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { READINESS_WEIGHTS, type DailyScoresResponse } from '@workspace/shared';
import {
  Activity,
  Brain,
  CalendarDays,
  Clock,
  Dumbbell,
  ExternalLink,
  Footprints,
  Heart,
  HeartPulse,
  Info,
  Moon,
  TimerReset,
  Waves,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import {
  SCORE_TONES,
  recoveryWords,
  sleepAssessment,
  strainWords,
  type ScoreTone,
} from './dailyScoreCopy';
import DailyScoresTrend from './DailyScoresTrend';
import DailyScoreSummary from './DailyScoreSummary';
import RecoveryV4Panel from './RecoveryV4Panel';

interface DailyScoresDialogProps {
  data: DailyScoresResponse;
  /** The open tab; null while the dialog is closed. */
  tab: ScoreTone | null;
  onTabChange: (tab: ScoreTone) => void;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  sourceName: string | null;
  /** The scores that have something to show; the others get no tab. */
  visible: ScoreTone[];
  prioritizeMorning?: boolean;
  /** Whose scores these are, for the history chart. */
  userId?: string | null;
}

const tabClass =
  'min-h-11 min-w-0 gap-1.5 px-1.5 text-xs leading-tight whitespace-normal wrap-break-word sm:px-3 sm:text-sm';

interface BarRowProps {
  tone: ScoreTone;
  icon: LucideIcon;
  label: string;
  valueText: string;
  percent: number | null;
  hint?: string;
  /** In plain words, how this number is worked out. */
  explain: string;
}

const BarRow = ({
  tone,
  icon: Icon,
  label,
  valueText,
  percent,
  hint,
  explain,
}: BarRowProps) => (
  <li className="border-b border-border/70 pb-2">
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md py-1 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-start gap-2 text-sm font-medium">
          <Icon
            aria-hidden="true"
            className={cn('h-4 w-4 shrink-0', SCORE_TONES[tone].accent)}
          />
          <span>
            {label}
            {hint && (
              <span className="block text-xs font-normal text-muted-foreground">
                {hint}
              </span>
            )}
          </span>
        </span>
        <span className="flex items-center gap-2 text-sm font-semibold tabular-nums">
          {valueText}
          <span
            aria-hidden="true"
            className="text-muted-foreground group-open:rotate-90"
          >
            ›
          </span>
        </span>
      </summary>
      <p className="pb-2 text-sm leading-relaxed text-muted-foreground">
        {explain}
      </p>
    </details>
    {percent !== null && (
      <div
        aria-hidden="true"
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn('h-full rounded-full', SCORE_TONES[tone].bar)}
          style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
        />
      </div>
    )}
  </li>
);

const Note = ({ children }: { children: React.ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);

const WeeklyRecoveryDetails = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  return (
    <details
      className="rounded-xl border bg-card p-4"
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t(
          'dailyScores.weeklyRecovery.title',
          'Recovery over the last 7 nights'
        )}
      </summary>
      {opened && (
        <>
          <p className="my-3 text-sm text-muted-foreground">
            {t(
              'dailyScores.weeklyRecovery.description',
              'This compares the last seven nights with your usual range. It provides context for your morning score.'
            )}
          </p>
          {children}
        </>
      )}
    </details>
  );
};

const DailyScoresDialog = ({
  data,
  tab,
  onTabChange,
  onClose,
  onCloseAutoFocus,
  sourceName,
  visible,
  userId,
  prioritizeMorning = false,
}: DailyScoresDialogProps) => {
  const { t } = useTranslation();
  const { recovery, strain, sleep } = data;

  const factorRows = (
    [
      [
        'hrv',
        Waves,
        t('dailyScores.hrv', 'Heart rate variability'),
        t(
          'dailyScores.explain.hrv',
          "Your last 7 nights' HRV against your usual range from the 60 nights before. At or above your usual scores 100; it falls to 0 when well below it."
        ),
      ],
      [
        'restingHeartRate',
        HeartPulse,
        t('dailyScores.restingHeartRate', 'Resting heart rate'),
        t(
          'dailyScores.explain.restingHeartRate',
          "Your last 7 nights' resting heart rate against your usual. At or below your usual scores 100; it falls to 0 when well above it."
        ),
      ],
      [
        'sleep',
        Moon,
        t('dailyScores.sleepContribution', 'Sleep contribution'),
        t(
          'dailyScores.explain.sleepContribution',
          'How much you slept over the last 7 days compared with the sleep you need. Full at your need, lower the further short you fall.'
        ),
      ],
    ] as const
  ).filter(([key]) => recovery.readiness.factors[key] !== undefined);

  const partLabels = {
    duration: t('dailyScores.sleepPart.duration', 'Time asleep'),
    regularity: t('dailyScores.sleepPart.regularity', 'Regular schedule'),
    interruptions: t('dailyScores.sleepPart.interruptions', 'Interruptions'),
    stages: t('dailyScores.sleepPart.stages', 'Deep and REM'),
  } as const;
  const partIcons = {
    duration: Clock,
    regularity: CalendarDays,
    interruptions: TimerReset,
    stages: Brain,
  } as const;
  const partExplain = {
    duration: t(
      'dailyScores.explain.duration',
      'Time asleep against the sleep you need. Full at your need, zero at half of it. Sleeping longer never costs points.'
    ),
    regularity: t(
      'dailyScores.explain.regularity',
      'How steady the middle of your sleep is over the last week. Full within 30 minutes, zero at 90 minutes or more.'
    ),
    interruptions: t(
      'dailyScores.explain.interruptions',
      'Time awake after falling asleep and how often you woke. If your source does not report those, sleep efficiency is used instead.'
    ),
    stages: t(
      'dailyScores.explain.stages',
      'The share of deep and REM sleep. It counts for little, because wearables measure sleep stages only roughly.'
    ),
  } as const;

  const rw = recoveryWords(t, recovery);
  const sw = strainWords(t, strain);
  const sleepSub =
    sleep.score === null
      ? t('dailyScores.sleepNoData', 'No sleep recorded for last night.')
      : sleep.scoreSource === 'device'
        ? t('dailyScores.sleepReportedBy', {
            defaultValue: 'Daily score reported by {{source}}',
            source: sourceName ?? t('dailyScores.device', 'Your device'),
          })
        : t(
            'dailyScores.sleepSparkyOwn',
            "Sparky's own score, since your source gave none"
          );

  const weeklyRecovery = (
    <div className="space-y-4">
      <DailyScoreSummary
        tone="recovery"
        value={recovery.score}
        label={rw.label}
        context={
          prioritizeMorning
            ? t(
                'dailyScores.weeklyRecovery.outOf100',
                'Seven-night score · out of 100'
              )
            : t('dailyScores.heroSub', 'Your personal daily score · out of 100')
        }
      />
      {recovery.status === 'learning' && (
        <Note>
          {t(
            'dailyScores.learningRange',
            'Learning your usual range. A score appears after 14 nights of watch or ring data.'
          )}
        </Note>
      )}
      {recovery.score === null && recovery.status === 'noData' && (
        <Note>
          {t(
            'fitnessFatigue.level.noVitals',
            'Recovery needs overnight HRV or resting heart rate from a watch or ring. Sync one to see your score.'
          )}
        </Note>
      )}
      <ul className="space-y-4">
        {factorRows.map(([key, icon, label, explain]) => (
          <BarRow
            key={key}
            tone="recovery"
            icon={icon}
            label={label}
            explain={explain}
            hint={t('dailyScores.weight', {
              defaultValue: '{{percent}}% weight',
              percent: Math.round(READINESS_WEIGHTS[key] * 100),
            })}
            valueText={`${Math.round(recovery.readiness.factors[key] ?? 0)} / 100`}
            percent={recovery.readiness.factors[key] ?? 0}
          />
        ))}
      </ul>
      {recovery.readiness.warnings?.map((warning) => (
        <Note key={warning}>
          {t(`fitnessFatigue.trendWarning.${warning}`, warning)}
        </Note>
      ))}
      {recovery.readiness.overreachingPattern && (
        <Note>
          {t(
            'fitnessFatigue.overreaching',
            'HRV is above and resting heart rate below your usual while training is heavy. That can also be a sign of overreaching, so a high score is not an all-clear.'
          )}
        </Note>
      )}
      <Note>
        {t(
          'dailyScores.recoveryExplain',
          'Your recovery combines HRV, resting heart rate, and sleep. Each contribution is measured against your own recent history.'
        )}
      </Note>
    </div>
  );

  return (
    <Dialog open={tab !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] w-[calc(100%-1rem)] gap-3 overflow-y-auto rounded-xl p-3 sm:max-w-xl sm:p-5"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader className="pe-8">
          <DialogTitle className="text-lg">
            {t('dailyScores.dialogTitle', 'What moved your scores')}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t(
              'dailyScores.breakdownDescription',
              'Review the measurements and contributions behind each daily score.'
            )}
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab ?? 'recovery'}
          onValueChange={(value) => onTabChange(value as ScoreTone)}
        >
          <TabsList
            className="grid h-auto w-full items-stretch"
            style={{
              gridTemplateColumns: `repeat(${Math.max(visible.length, 1)}, minmax(0, 1fr))`,
            }}
          >
            {visible.includes('recovery') && (
              <TabsTrigger value="recovery" className={tabClass}>
                <Heart
                  className="hidden size-3.5 shrink-0 min-[360px]:block"
                  aria-hidden="true"
                />
                {t('dailyScores.recovery', 'Recovery')}
              </TabsTrigger>
            )}
            {visible.includes('strain') && (
              <TabsTrigger value="strain" className={tabClass}>
                <Zap
                  className="hidden size-3.5 shrink-0 min-[360px]:block"
                  aria-hidden="true"
                />
                {t('dailyScores.strain', 'Strain')}
              </TabsTrigger>
            )}
            {visible.includes('sleep') && (
              <TabsTrigger value="sleep" className={tabClass}>
                <Moon
                  className="hidden size-3.5 shrink-0 min-[360px]:block"
                  aria-hidden="true"
                />
                {t('dailyScores.sleep', 'Sleep')}
              </TabsTrigger>
            )}
          </TabsList>
          {tab && (
            <TabsContent value={tab} className="space-y-4">
              {tab === 'recovery' && prioritizeMorning && (
                <RecoveryV4Panel
                  key={data.date}
                  end={data.date}
                  userId={userId}
                />
              )}

              {tab === 'recovery' &&
                (prioritizeMorning ? (
                  <WeeklyRecoveryDetails>
                    {weeklyRecovery}
                  </WeeklyRecoveryDetails>
                ) : (
                  weeklyRecovery
                ))}

              {tab === 'strain' && (
                <div className="space-y-4">
                  <DailyScoreSummary
                    tone="strain"
                    value={strain.score}
                    label={sw.label}
                    context={t(
                      'dailyScores.heroSub',
                      'Your personal daily score · out of 100'
                    )}
                  />
                  {strain.score === null ? (
                    <Note>
                      {t(
                        'dailyScores.strainNoData',
                        'No workouts or heart rate recorded for this day.'
                      )}
                    </Note>
                  ) : (
                    <ul className="space-y-4">
                      {(
                        [
                          [
                            Activity,
                            t('dailyScores.strainCardio', 'Cardio workouts'),
                            strain.components.cardio,
                            t(
                              'dailyScores.explain.cardio',
                              'Minutes in each heart rate zone from your workouts, weighted by zone: zone 1 counts 1, zone 5 counts 5.'
                            ),
                          ],
                          [
                            Dumbbell,
                            t('dailyScores.strainLifting', 'Lifting'),
                            strain.components.muscular,
                            t(
                              'dailyScores.explain.lifting',
                              'The average effort of your working sets (RPE, or 10 minus reps in reserve) times minutes times 0.5. Sets with no effort logged count as RPE 8.'
                            ),
                          ],
                          [
                            Footprints,
                            t('dailyScores.strainOutside', 'Outside workouts'),
                            strain.components.allDay,
                            t(
                              'dailyScores.explain.outside',
                              'Heart rate in zone 2 and up, or walking, outside your workouts. Brisk walking (100 or more steps a minute) counts as zone 2 and slower walking like zone 1. Your walking days count toward your hardest day, so a big walking day is judged against your own. Heart rate beyond walking adds at most 15% of your hardest day.'
                            ),
                          ],
                        ] as [LucideIcon, string, number, string][]
                      ).map(([icon, label, load, explain]) => (
                        <BarRow
                          key={label}
                          tone="strain"
                          icon={icon}
                          label={label}
                          explain={explain}
                          valueText={t('dailyScores.loadPoints', {
                            count: load,
                            defaultValue: '{{count}} load points',
                          })}
                          percent={
                            strain.anchor > 0 ? (load / strain.anchor) * 100 : 0
                          }
                        />
                      ))}
                    </ul>
                  )}
                  {strain.score !== null && (
                    <Note>
                      {strain.status === 'learning'
                        ? t(
                            'dailyScores.strainLearning',
                            'Still learning your hardest days, so 100 is set from a typical default for now.'
                          )
                        : t('dailyScores.strainAnchor', {
                            defaultValue:
                              '100 is about {{anchor}} load points, set from your own hardest days.',
                            anchor: strain.anchor,
                          })}{' '}
                      {t(
                        'dailyScores.strainBarsHint',
                        'Bars show each part against that hardest day.'
                      )}
                    </Note>
                  )}
                  {strain.effortAssumed && (
                    <Note>
                      {t(
                        'dailyScores.effortAssumed',
                        'Some lifting sets had no RPE or RIR, so they were counted as hard (RPE 8).'
                      )}
                    </Note>
                  )}
                </div>
              )}

              {tab === 'sleep' && (
                <div className="space-y-4">
                  <DailyScoreSummary
                    tone="sleep"
                    value={sleep.score}
                    label={sleepAssessment(t, sleep.score)}
                    context={sleepSub}
                  />
                  {sleep.score !== null && (
                    <>
                      {sleep.scoreSource === 'device' &&
                        sleep.sparkyScore != null && (
                          <p className="text-sm font-medium">
                            {t('dailyScores.sparkyScoredIt', {
                              defaultValue:
                                'How Sparky scored the night: {{score}}',
                              score: Math.round(sleep.sparkyScore),
                            })}
                          </p>
                        )}
                      {sleep.scoreSource === 'device' && (
                        <Note>
                          {t(
                            'dailyScores.sleepDifferent',
                            'Your device works out its own score its own way, so the two can differ. The parts below explain the Sparky score.'
                          )}
                        </Note>
                      )}
                      <ul className="space-y-4">
                        {sleep.parts.map((part) => (
                          <BarRow
                            key={part.key}
                            tone="sleep"
                            icon={partIcons[part.key]}
                            explain={partExplain[part.key]}
                            label={partLabels[part.key]}
                            hint={t('dailyScores.weight', {
                              defaultValue: '{{percent}}% weight',
                              percent: part.weight,
                            })}
                            valueText={
                              part.score === null
                                ? t('dailyScores.notRecorded', 'not recorded')
                                : `${part.score} / 100`
                            }
                            percent={part.score}
                          />
                        ))}
                      </ul>
                      {sleep.needHours !== null && (
                        <Note>
                          {t('dailyScores.sleepNeed', {
                            defaultValue:
                              'Scored against a need of {{hours}} h.',
                            hours: sleep.needHours,
                          })}
                        </Note>
                      )}
                    </>
                  )}
                </div>
              )}

              {tab && (tab !== 'recovery' || !prioritizeMorning) && (
                <DailyScoresTrend tone={tab} end={data.date} userId={userId} />
              )}
            </TabsContent>
          )}
        </Tabs>

        <a
          href="https://codewithcj.github.io/SparkyFitness/features/daily-scores"
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          {t(
            'dailyScores.howWorkedOut',
            'How these scores are worked out, with every formula'
          )}
        </a>
        <p className="flex items-start gap-2 border-t pt-4 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {t(
            'dailyScores.illness',
            'A normal score does not rule out illness, and a low one does not diagnose it. If how you feel disagrees, go by how you feel.'
          )}
        </p>
      </DialogContent>
    </Dialog>
  );
};

export default DailyScoresDialog;
