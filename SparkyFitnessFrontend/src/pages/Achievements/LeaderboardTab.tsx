import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SOCIAL_HANDLE_PATTERN,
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

const HANDLE_MAX = 30;

const toHandle = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, HANDLE_MAX);

const Join = ({ socialHandle }: { socialHandle: string | null }) => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const join = useJoinAchievementLeaderboard();
  const [typed, setTyped] = useState(() =>
    toHandle(user?.fullName?.trim().split(/\s+/)[0] ?? '')
  );
  const handle = socialHandle ?? typed;
  const valid = SOCIAL_HANDLE_PATTERN.test(handle);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) join.mutate(socialHandle ? undefined : handle);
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
              'People on this server who joined see your handle, your level, and your XP this week and this month. They never see your diary or what gave you the XP. You use the same handle in Social, so they can find your Social profile there, as your privacy settings allow. You can leave at any time.'
            )}
          </p>
        </div>
        <form onSubmit={submit} className="space-y-3">
          {socialHandle ? (
            <p className="text-sm">
              {t(
                'achievements.leaderboard.yourHandle',
                'You will appear as @{{handle}}, your Social handle.',
                { handle: socialHandle }
              )}
            </p>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="leaderboard-handle">
                {t('achievements.leaderboard.handle', 'Handle')}
              </Label>
              <Input
                id="leaderboard-handle"
                value={typed}
                maxLength={HANDLE_MAX}
                autoCapitalize="none"
                autoCorrect="off"
                onChange={(event) => setTyped(event.target.value.toLowerCase())}
              />
              <p className="text-sm text-muted-foreground">
                {t(
                  'achievements.leaderboard.handleRules',
                  '3 to 30 characters: letters a to z, numbers and _.'
                )}
              </p>
            </div>
          )}
          <Button type="submit" disabled={!valid || join.isPending}>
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
              {data.rows.map((row) => (
                <li
                  key={row.handle}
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
                            name: `@${row.handle}`,
                          })
                        : `@${row.handle}`}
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
          'Only people on this server who chose to join are listed. Others see your handle, level and XP, never your diary.'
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
}) =>
  overview.leaderboard.joined ? (
    <Board />
  ) : (
    <Join socialHandle={overview.leaderboard.social_handle} />
  );
