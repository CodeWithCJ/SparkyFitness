import { useTranslation } from 'react-i18next';
import { daysBetween } from '@workspace/shared';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useAchievementEvents } from '@/hooks/Achievements/useAchievements';
import { BadgeArt } from './BadgeArt';
import { EventBanner } from './EventBanner';
import { LoadFailed } from './LoadFailed';

export const EventsTab = ({ today }: { today: string }) => {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const { data, isLoading, refetch } = useAchievementEvents();
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (!data) return <LoadFailed onRetry={() => void refetch()} />;
  const of = (state: string) => data.events.filter((e) => e.state === state);
  const running = of('running');
  const upcoming = of('upcoming');
  const ended = of('ended');
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        {t(
          'achievements.events.intro',
          'Events run for a short time and give a badge, not XP. Reach the goal between the two dates and the badge is yours for good.'
        )}
      </p>
      {running.map((e) => (
        <EventBanner key={e.id} event={e} today={today} />
      ))}
      {running.length + upcoming.length === 0 && (
        <Card>
          <CardContent className="p-4 text-sm text-muted-foreground">
            {t('achievements.events.none', 'No event is planned right now.')}
          </CardContent>
        </Card>
      )}
      {upcoming.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">
            {t('achievements.events.upcoming', 'Coming up')}
          </h2>
          <Card>
            <CardContent className="px-4 py-1">
              <ul className="divide-y">
                {upcoming.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 py-3">
                    <BadgeArt
                      badge={e.id}
                      tier={1}
                      event={e}
                      locked
                      className="h-12 w-11"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{e.title}</p>
                      <p className="text-sm text-muted-foreground">
                        {e.description}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {formatDate(e.starts)} – {formatDate(e.ends)}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm text-muted-foreground">
                      {t('achievements.events.startsIn', {
                        count: daysBetween(today, e.starts),
                        defaultValue_one: 'In {{count}} day',
                        defaultValue_other: 'In {{count}} days',
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>
      )}
      {ended.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">
            {t('achievements.events.past', 'Past events')}
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {ended.map((e) => (
              <Card key={e.id}>
                <CardContent className="flex flex-col items-center gap-1.5 p-4 text-center">
                  <BadgeArt
                    badge={e.id}
                    tier={1}
                    event={e}
                    locked={e.earned_on === null}
                  />
                  <p className="font-medium">{e.title}</p>
                  <p className="text-sm text-muted-foreground">
                    {e.earned_on
                      ? t('achievements.badges.earnedOn', 'Earned {{date}}', {
                          date: formatDate(e.earned_on),
                        })
                      : t('achievements.events.missed', 'Ended')}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
