import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type AchievementLeaderboardPeriod,
  type AchievementsOverview,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useAchievementLeaderboard,
  useJoinAchievementLeaderboard,
  useLeaveAchievementLeaderboard,
} from '@/hooks/Achievements/useAchievements';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';
import { LoadFailed } from './LoadFailed';
import { useAchievementFormat } from './useAchievementFormat';

const NAME_MAX = 40;

const Join = () => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const join = useJoinAchievementLeaderboard();
  const [name, setName] = useState(
    () => user?.fullName?.trim().split(/\s+/)[0]?.slice(0, NAME_MAX) ?? ''
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) join.mutate(name.trim());
  };
  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="space-y-1">
          <h2 className="font-semibold">
            {t('achievements.leaderboard.joinTitle', 'Join the leaderboard')}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t(
              'achievements.leaderboard.joinHelp',
              'People on this server who joined see the name you choose, your level, and your XP this week and this month. They never see your diary or what gave you the XP. You can leave at any time.'
            )}
          </p>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="leaderboard-name">
              {t('achievements.leaderboard.name', 'Name to show')}
            </Label>
            <Input
              id="leaderboard-name"
              value={name}
              maxLength={NAME_MAX}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Button type="submit" disabled={!name.trim() || join.isPending}>
            {t('achievements.leaderboard.join', 'Join')}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
};

const Board = () => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const [period, setPeriod] = useState<AchievementLeaderboardPeriod>('week');
  const { data, isLoading, refetch } = useAchievementLeaderboard(period);
  const leave = useLeaveAchievementLeaderboard();
  const periods: [AchievementLeaderboardPeriod, string][] = [
    ['week', t('achievements.leaderboard.week', 'This week')],
    ['month', t('achievements.leaderboard.month', 'This month')],
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {periods.map(([id, label]) => (
          <Button
            key={id}
            size="sm"
            variant={id === period ? 'default' : 'outline'}
            aria-pressed={id === period}
            onClick={() => setPeriod(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      {isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : !data ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <Card>
          <CardContent className="p-0">
            <ol className="divide-y">
              {data.rows.map((row, i) => (
                <li
                  key={`${row.display_name}-${i}`}
                  className={cn(
                    'grid grid-cols-[2.5rem_1fr_auto] items-center gap-3 px-4 py-3',
                    row.is_me && 'bg-primary/10'
                  )}
                >
                  <span className="text-xl font-bold tabular-nums">
                    {row.rank}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {row.is_me
                        ? t('achievements.leaderboard.you', '{{name}} (you)', {
                            name: row.display_name,
                          })
                        : row.display_name}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t('achievements.level', 'Level {{level}}', {
                        level: row.level,
                      })}
                    </p>
                  </div>
                  <span className="font-semibold tabular-nums">
                    {t('achievements.xp', '{{xp}} XP', {
                      xp: format.number(row.xp),
                    })}
                  </span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}
      <p className="text-sm text-muted-foreground">
        {t(
          'achievements.leaderboard.privacy',
          'Only people on this server who chose to join are listed. Others see your name, level and XP, never your diary.'
        )}
      </p>
      <Button
        variant="outline"
        disabled={leave.isPending}
        onClick={() => leave.mutate()}
      >
        {t('achievements.leaderboard.leave', 'Leave leaderboard')}
      </Button>
    </div>
  );
};

export const LeaderboardTab = ({
  overview,
}: {
  overview: AchievementsOverview;
}) => (overview.leaderboard.joined ? <Board /> : <Join />);
