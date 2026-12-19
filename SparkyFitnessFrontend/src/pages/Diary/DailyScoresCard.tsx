import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { sourceDisplayName, type DailyScoresResponse } from '@workspace/shared';
import {
  Activity,
  ArrowRight,
  CalendarDays,
  Check,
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
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useDailyScores } from '@/hooks/Reports/useReports';
import {
  SCORE_TONES,
  recoveryWords,
  sleepWords,
  strainWords,
  type ScoreTone,
} from './dailyScoreCopy';
import DailyScoresDialog from './DailyScoresDialog';
import { visibleScores } from './dailyScoresVisibility';

interface DailyScoresCardProps {
  date: string;
  userId?: string | null;
}

/** One contributor to a score: an icon with its number, and the words in a tooltip. */
interface Chip {
  icon: LucideIcon;
  label: string;
  /** What is shown beside the icon. */
  short: string;
  /** What the tooltip says under the label, e.g. "100 / 100" or "110 load points". */
  detail: string;
}

const ContributorChip = ({ chip, tone }: { chip: Chip; tone: ScoreTone }) => {
  const [open, setOpen] = useState(false);
  const Icon = chip.icon;
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        {/* Click toggles it too, since a phone has no hover. */}
        <button
          type="button"
          aria-label={`${chip.label}: ${chip.detail}`}
          onClick={() => setOpen((o) => !o)}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Icon className={cn('h-3.5 w-3.5', SCORE_TONES[tone].accent)} />
          {chip.short}
        </button>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        className="bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
      >
        <p className="text-[11px] opacity-80">{chip.label}</p>
        <p className="text-xs font-semibold">{chip.detail}</p>
      </TooltipContent>
    </Tooltip>
  );
};

interface ScoreCardProps {
  tone: ScoreTone;
  icon: LucideIcon;
  title: string;
  chip: string;
  value: number | null;
  label: string;
  tagline: string;
  heading: string;
  chips: Chip[];
  onOpen: () => void;
}

const ScoreColumn = ({
  tone,
  icon: Icon,
  title,
  chip,
  value,
  label,
  tagline,
  heading,
  chips,
  onOpen,
}: ScoreCardProps) => {
  const { t } = useTranslation();
  const colors = SCORE_TONES[tone];
  return (
    <section
      data-testid={`score-card-${tone}`}
      className="flex min-w-0 flex-col px-4 py-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Icon className={cn('h-4 w-4', colors.accent)} />
          {title}
        </h3>
        <span
          className={cn(
            'rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider',
            colors.chip
          )}
        >
          {chip}
        </span>
      </div>
      {/* The ring and its words open this score's breakdown. */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={t('dailyScores.openBreakdown', {
          defaultValue: 'View {{title}} breakdown',
          title,
        })}
        className="mt-1 flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ScoreRing
          value={value}
          color={colors.ring}
          size={132}
          strokeWidth={8}
          ticks
          caption={t('dailyScores.outOf100', 'Out of 100')}
          ariaLabel={`${title}: ${value === null ? label : Math.round(value)}`}
        />
        <p
          className={cn(
            'mt-1 flex items-center justify-center gap-1.5 text-xs font-semibold',
            colors.accent
          )}
        >
          {value !== null && tone === 'recovery' && (
            <Check className="h-3.5 w-3.5" />
          )}
          {label}
        </p>
        <p className="mt-0.5 text-center text-xs text-muted-foreground">
          {tagline}
        </p>
      </button>
      <div
        role="group"
        aria-label={heading}
        className="mt-3 flex items-center divide-x border-t pt-2"
      >
        {chips.map((chip) => (
          <ContributorChip key={chip.label} chip={chip} tone={tone} />
        ))}
      </div>
    </section>
  );
};

const COLUMNS: Record<number, string> = {
  1: 'md:grid-cols-1',
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-3',
};

const outOf100 = (value: number | undefined) =>
  value === undefined ? '–' : `${Math.round(value)}/100`;

/** The part of the card that draws a response; split out so it can be tested without the query. */
export const DailyScoresView = ({
  data,
  userId,
}: {
  data: DailyScoresResponse;
  /** Whose scores these are, for the history chart in the breakdown. */
  userId?: string | null;
}) => {
  const { t } = useTranslation();
  const [tab, setTab] = useState<ScoreTone | null>(null);
  const { recovery, strain, sleep } = data;
  const sourceName = sleep.source ? sourceDisplayName(sleep.source) : null;

  const score = (
    value: number | undefined
  ): { short: string; detail: string } => ({
    short: value === undefined ? '–' : String(Math.round(value)),
    detail: outOf100(value),
  });
  const load = (value: number): { short: string; detail: string } => ({
    short: strain.score === null ? '–' : String(value),
    detail:
      strain.score === null
        ? '–'
        : t('dailyScores.loadPoints', {
            count: value,
            defaultValue: '{{count}} load points',
          }),
  });

  const recoveryChips: Chip[] = [
    {
      icon: Waves,
      label: t('dailyScores.hrv', 'Heart rate variability'),
      ...score(recovery.readiness.factors.hrv),
    },
    {
      icon: HeartPulse,
      label: t('dailyScores.restingHeartRate', 'Resting heart rate'),
      ...score(recovery.readiness.factors.restingHeartRate),
    },
    {
      icon: Moon,
      label: t('dailyScores.sleepContribution', 'Sleep contribution'),
      ...score(recovery.readiness.factors.sleep),
    },
  ];
  const strainChips: Chip[] = [
    {
      icon: Activity,
      label: t('dailyScores.strainCardio', 'Cardio workouts'),
      ...load(strain.components.cardio),
    },
    {
      icon: Dumbbell,
      label: t('dailyScores.strainLifting', 'Lifting'),
      ...load(strain.components.muscular),
    },
    {
      icon: Footprints,
      label: t('dailyScores.strainOutside', 'Outside workouts'),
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
  const sleepChips: Chip[] = (
    ['duration', 'regularity', 'interruptions'] as const
  ).map((key) => ({
    icon: partIcons[key],
    label: partLabels[key],
    ...score(sleep.parts.find((p) => p.key === key)?.score ?? undefined),
  }));

  const visible = visibleScores(data);
  const rw = recoveryWords(t, recovery);
  const sw = strainWords(t, strain);
  const slw = sleepWords(t, sleep, sourceName);

  const cards: {
    tone: ScoreTone;
    icon: LucideIcon;
    title: string;
    value: number | null;
    words: { chip: string; label: string; tagline: string };
    heading: string;
    chips: Chip[];
  }[] = [
    {
      tone: 'recovery',
      icon: Heart,
      title: t('dailyScores.recovery', 'Recovery'),
      value: recovery.score,
      words: rw,
      heading: t('dailyScores.recoveryContributors', 'Recovery contributors'),
      chips: recoveryChips,
    },
    {
      tone: 'strain',
      icon: Zap,
      title: t('dailyScores.strain', 'Strain'),
      value: strain.score,
      words: sw,
      heading: t('dailyScores.strainContributors', "Today's activity load"),
      chips: strainChips,
    },
    {
      tone: 'sleep',
      icon: Moon,
      title: t('dailyScores.sleep', 'Sleep'),
      value: sleep.score,
      words: slw,
      heading: t('dailyScores.sleepContributors', 'Your sleep contributors'),
      chips: sleepChips,
    },
  ];

  if (visible.length === 0) return null;

  return (
    <TooltipProvider delayDuration={150}>
      <div className="flex h-full flex-col gap-3">
        <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <div className="flex items-center justify-between px-4 pt-3">
            <h2 className="text-sm font-semibold">
              {t('dailyScores.title', 'Daily scores')}
            </h2>
            <button
              type="button"
              onClick={() => setTab(visible[0] ?? 'recovery')}
              className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              {t('dailyScores.viewBreakdown', 'View breakdown')}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div
            className={cn(
              'grid grid-cols-1 divide-y md:divide-x md:divide-y-0',
              COLUMNS[visible.length]
            )}
          >
            {cards
              .filter((c) => visible.includes(c.tone))
              .map((c) => (
                <ScoreColumn
                  key={c.tone}
                  tone={c.tone}
                  icon={c.icon}
                  title={c.title}
                  chip={c.words.chip}
                  value={c.value}
                  label={c.words.label}
                  tagline={c.words.tagline}
                  heading={c.heading}
                  chips={c.chips}
                  onOpen={() => setTab(c.tone)}
                />
              ))}
          </div>
        </section>
        <DailyScoresDialog
          data={data}
          tab={tab}
          onTabChange={(next) => setTab(next)}
          onClose={() => setTab(null)}
          sourceName={sourceName}
          visible={visible}
          userId={userId}
        />
      </div>
    </TooltipProvider>
  );
};

const DailyScoresCard = ({ date, userId }: DailyScoresCardProps): ReactNode => {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useDailyScores(date, userId);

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
  return <DailyScoresView data={data} userId={userId} />;
};

export default DailyScoresCard;
