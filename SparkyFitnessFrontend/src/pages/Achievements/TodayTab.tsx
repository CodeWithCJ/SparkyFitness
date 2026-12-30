import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  Beef,
  Brain,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  Footprints,
  GlassWater,
  ListChecks,
  Moon,
  Salad,
  Smile,
  Sparkles,
  Trophy,
  type LucideIcon,
} from 'lucide-react';
import {
  achievementRules,
  addDays,
  type AchievementsOverview,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useAchievementEvents,
  useAchievementHistory,
} from '@/hooks/Achievements/useAchievements';
import { cn } from '@/lib/utils';
import { EventBanner } from './EventBanner';
import { LoadFailed } from './LoadFailed';
import {
  partDetail,
  questName,
  ruleName,
  type DayPart,
  type Quest,
} from './achievementCopy';
import { useAchievementFormat } from './useAchievementFormat';

const RULE_ICONS: Record<DayPart['rule'], LucideIcon> = {
  workout: Activity,
  record: Trophy,
  steps: Footprints,
  food: Salad,
  protein: Beef,
  water: GlassWater,
  sleep: Moon,
  routine: ListChecks,
  mood: Smile,
  mindfulness: Brain,
};
const QUEST_ICONS: Partial<Record<Quest['kind'], LucideIcon>> = {
  active_days: CalendarCheck,
  minutes: Activity,
  steps: Footprints,
  logged_days: Salad,
  sleep_nights: Moon,
  water_days: GlassWater,
  wellbeing_days: Smile,
};

/** How far back the day arrows go. */
const DAYS_BACK = 13;

const Line = ({
  icon: Icon,
  title,
  detail,
  xp,
  earned,
  progress,
}: {
  icon: LucideIcon;
  title: string;
  detail?: ReactNode;
  xp: number;
  earned: boolean;
  progress?: number;
}) => {
  const { t } = useTranslation();
  return (
    <li className="flex items-center gap-3 py-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
        {progress !== undefined && (
          <Progress
            value={progress * 100}
            className="mt-2 h-2"
            aria-label={title}
          />
        )}
      </div>
      <span
        className={cn(
          'shrink-0 font-semibold tabular-nums',
          earned
            ? 'text-green-700 dark:text-green-400'
            : 'text-muted-foreground'
        )}
      >
        {earned
          ? t('achievements.xpEarned', '+{{xp}} XP', { xp })
          : t('achievements.xp', '{{xp}} XP', { xp })}
      </span>
    </li>
  );
};

export const TodayTab = ({ overview }: { overview: AchievementsOverview }) => {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const format = useAchievementFormat();
  const today = overview.today.day;
  const [back, setBack] = useState(0);
  const day = addDays(today, -back);
  const first = addDays(today, -DAYS_BACK);
  const history = useAchievementHistory(first, today);
  const events = useAchievementEvents();
  const shown =
    back === 0 ? overview.today : history.data?.days.find((d) => d.day === day);
  const canGoBack =
    back < DAYS_BACK && overview.start_day !== null && day > overview.start_day;
  const limit = achievementRules().dailyCap;
  // An earlier day is unknown, not empty, until the history has answered.
  const unknown = back > 0 && !history.data;
  return (
    <div className="space-y-5">
      {(events.data?.events ?? [])
        .filter((e) => e.state === 'running')
        .map((e) => (
          <EventBanner key={e.id} event={e} today={today} />
        ))}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              disabled={!canGoBack}
              onClick={() => setBack(back + 1)}
              aria-label={t('achievements.today.previous', 'Previous day')}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <h2 className="font-semibold">
              {back === 0
                ? t('achievements.today.title', 'Today')
                : formatDate(day)}
            </h2>
            <Button
              variant="ghost"
              size="icon"
              disabled={back === 0}
              onClick={() => setBack(back - 1)}
              aria-label={t('achievements.today.next', 'Next day')}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
          {!unknown && (
            <span className="text-sm text-muted-foreground tabular-nums">
              {t('achievements.today.limit', '{{xp}} of up to {{limit}} XP', {
                xp: shown?.xp ?? 0,
                limit,
              })}
            </span>
          )}
        </div>
        <Card>
          <CardContent className="px-4 py-1">
            {unknown ? (
              history.isError ? (
                <div className="py-4">
                  <LoadFailed onRetry={() => void history.refetch()} />
                </div>
              ) : (
                <Skeleton className="my-3 h-12 w-full" />
              )
            ) : shown && (shown.parts.length > 0 || shown.quest_xp > 0) ? (
              <ul className="divide-y">
                {shown.parts.map((part) => (
                  <Line
                    key={part.rule}
                    icon={RULE_ICONS[part.rule]}
                    title={ruleName(t, part.rule)}
                    detail={partDetail(t, part, format)}
                    xp={part.xp}
                    earned
                  />
                ))}
                {shown.quest_xp > 0 && (
                  <Line
                    icon={Sparkles}
                    title={t('achievements.today.quests', 'Weekly quests')}
                    xp={shown.quest_xp}
                    earned
                  />
                )}
              </ul>
            ) : (
              <p className="py-4 text-sm text-muted-foreground">
                {back === 0
                  ? t(
                      'achievements.today.empty',
                      'No XP yet today. Whatever you log or sync counts by itself, usually within a minute or two.'
                    )
                  : t('achievements.today.emptyPast', 'No XP on this day.')}
              </p>
            )}
          </CardContent>
        </Card>
        {shown?.capped && (
          <p className="text-sm text-muted-foreground">
            {t(
              'achievements.today.capped',
              'You reached the daily limit of {{limit}} XP.',
              { limit }
            )}
          </p>
        )}
      </section>
      <section className="space-y-2">
        <div>
          <h2 className="font-semibold">
            {t('achievements.quests.title', 'Your quests this week')}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t(
              'achievements.quests.hint',
              'Set from your last 4 weeks. A new set starts every Monday.'
            )}
          </p>
        </div>
        <Card>
          <CardContent className="px-4 py-1">
            {overview.week.quests.length > 0 ? (
              <ul className="divide-y">
                {overview.week.quests.map((quest) => (
                  <Line
                    key={quest.kind}
                    icon={QUEST_ICONS[quest.kind] ?? Sparkles}
                    title={questName(t, quest, format)}
                    detail={t(
                      'achievements.ofTarget',
                      '{{value}} of {{target}}',
                      {
                        value: format.number(quest.progress),
                        target: format.number(quest.target),
                      }
                    )}
                    xp={quest.xp}
                    earned={quest.completedOn !== null}
                    progress={Math.min(1, quest.progress / quest.target)}
                  />
                ))}
              </ul>
            ) : (
              <p className="py-4 text-sm text-muted-foreground">
                {t(
                  'achievements.quests.empty',
                  'Your first quests start on Monday.'
                )}
              </p>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
};
