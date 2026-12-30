import { useTranslation } from 'react-i18next';
import {
  AWARD_EVENT_COLOR_HEX,
  daysBetween,
  type AchievementEvent,
} from '@workspace/shared';
import { Progress } from '@/components/ui/progress';
import { BadgeArt } from './BadgeArt';
import { eventAmount } from './achievementCopy';
import { useAchievementFormat } from './useAchievementFormat';

/** A running event, with its progress and the days left. */
export const EventBanner = ({
  event,
  today,
}: {
  event: AchievementEvent;
  today: string;
}) => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const left = daysBetween(today, event.ends);
  return (
    <section
      className="flex items-center gap-4 rounded-lg border-l-4 bg-card p-4 shadow-sm"
      style={{ borderLeftColor: AWARD_EVENT_COLOR_HEX[event.color] }}
      aria-label={event.title}
    >
      <BadgeArt
        badge={event.id}
        tier={1}
        event={event}
        locked={event.earned_on === null}
      />
      <div className="min-w-0 flex-1 space-y-1.5">
        <h3 className="font-semibold">{event.title}</h3>
        <p className="text-sm text-muted-foreground">{event.description}</p>
        <Progress
          value={Math.min(100, (event.progress / event.target) * 100)}
          className="h-2"
          aria-label={event.title}
        />
        <p className="flex flex-wrap justify-between gap-x-3 text-sm tabular-nums">
          <span>
            {event.earned_on
              ? t('achievements.events.earned', 'Badge earned')
              : eventAmount(
                  t,
                  event.goal,
                  event.progress,
                  event.target,
                  format
                )}
          </span>
          <span className="text-muted-foreground">
            {left === 0
              ? t('achievements.events.lastDay', 'Last day')
              : t('achievements.events.daysLeft', {
                  count: left,
                  defaultValue_one: '{{count}} day left',
                  defaultValue_other: '{{count}} days left',
                })}
          </span>
        </p>
      </div>
    </section>
  );
};
