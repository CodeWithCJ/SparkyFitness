import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Award } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  useAchievementsOverview,
  useAchievementsStatus,
} from '@/hooks/Achievements/useAchievements';
import { AwardShare, type SharedAward } from './AwardShare';
import { BadgesTab } from './BadgesTab';
import { EventsTab } from './EventsTab';
import { LeaderboardTab } from './LeaderboardTab';
import { LevelCard, StreakCard } from './LevelPanel';
import { LevelsTab } from './LevelsTab';
import { LoadFailed } from './LoadFailed';
import { TodayTab } from './TodayTab';

const Notice = ({ children }: { children: string }) => (
  <Card>
    <CardContent className="p-4 text-sm text-muted-foreground">
      {children}
    </CardContent>
  </Card>
);

/** `/achievements`: owner-only, and only while the admin switch is on. */
const Achievements = () => {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const status = useAchievementsStatus();
  const enabled = !isActingOnBehalf && status.data?.enabled === true;
  const { data, isLoading, refetch } = useAchievementsOverview(enabled);
  const [shared, setShared] = useState<SharedAward | null>(null);

  // Another account took over: its page does not reopen the last share.
  if (!data && shared !== null) setShared(null);

  const content = () => {
    if (isActingOnBehalf)
      return (
        <Notice>
          {t(
            'achievements.ownOnly',
            'Achievements are personal. Switch back to your own account to see yours.'
          )}
        </Notice>
      );
    if (status.isLoading || isLoading)
      return <Skeleton className="h-64 w-full" />;
    if (status.data && !status.data.enabled)
      return (
        <Notice>
          {t(
            'achievements.disabled',
            'Achievements are turned off on this server. An admin can turn them on in Admin settings.'
          )}
        </Notice>
      );
    if (!data)
      return (
        <LoadFailed
          onRetry={() => void (enabled ? refetch() : status.refetch())}
        />
      );
    const tabs = [
      {
        id: 'today',
        label: t('achievements.tabs.today', 'Today'),
        body: <TodayTab overview={data} />,
      },
      {
        id: 'badges',
        label: t('achievements.tabs.badges', 'Badges'),
        body: <BadgesTab overview={data} onShare={setShared} />,
      },
      {
        id: 'events',
        label: t('achievements.tabs.events', 'Events'),
        body: <EventsTab today={data.today.day} />,
      },
      {
        id: 'levels',
        label: t('achievements.tabs.levels', 'Levels'),
        body: <LevelsTab overview={data} />,
      },
      {
        id: 'leaderboard',
        label: t('achievements.tabs.leaderboard', 'Leaderboard'),
        body: <LeaderboardTab overview={data} />,
      },
    ];
    return (
      <div className="grid items-start gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <aside className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
          <LevelCard overview={data} onShare={() => setShared('level')} />
          <StreakCard overview={data} />
        </aside>
        <Tabs defaultValue="today" className="min-w-0">
          <TabsList className="flex h-auto w-full justify-start overflow-x-auto">
            {tabs.map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id} className="flex-1">
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {tabs.map((tab) => (
            <TabsContent key={tab.id} value={tab.id} className="mt-4">
              {tab.body}
            </TabsContent>
          ))}
        </Tabs>
        {shared && (
          <AwardShare
            award={shared}
            overview={data}
            onClose={() => setShared(null)}
          />
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <h1 className="flex items-center gap-2 text-2xl font-bold">
        <Award className="h-6 w-6" aria-hidden />
        {t('achievements.title', 'Achievements')}
      </h1>
      {content()}
    </div>
  );
};

export default Achievements;
