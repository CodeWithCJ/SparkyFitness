import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share2 } from 'lucide-react';
import {
  ACHIEVEMENT_SINGLE_BADGES,
  ACHIEVEMENT_TIERED_BADGES,
  achievementBadgeProgress,
  achievementTierName,
  type AchievementBadge,
  type AchievementBadgeId,
  type AchievementBadgeProgress,
  type AchievementsOverview,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { usePreferences } from '@/contexts/PreferencesContext';
import { BadgeArt } from './BadgeArt';
import {
  badgeAmount,
  badgeDescription,
  badgeName,
  earnedName,
  tierName,
} from './achievementCopy';
import { useAchievementFormat } from './useAchievementFormat';

type Selected =
  | { kind: 'tiered'; progress: AchievementBadgeProgress }
  | { kind: 'single'; id: AchievementBadgeId; earned?: AchievementBadge }
  | { kind: 'event'; earned: AchievementBadge };

const TILE =
  'flex w-full flex-col items-center gap-1.5 rounded-lg border bg-card p-4 text-center shadow-sm transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-3';

export const BadgesTab = ({
  overview,
  onShare,
}: {
  overview: AchievementsOverview;
  onShare: (badge: AchievementBadge) => void;
}) => {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const format = useAchievementFormat();
  const [selected, setSelected] = useState<Selected | null>(null);
  const tiered = ACHIEVEMENT_TIERED_BADGES.map((id) =>
    achievementBadgeProgress(id, overview)
  );
  const find = (id: string, tier = 1) =>
    overview.badges.find((b) => b.badge === id && b.tier === tier);
  const singles = ACHIEVEMENT_SINGLE_BADGES.map((id) => ({
    id,
    earned: find(id),
  })).filter((b) => b.id !== 'early_supporter' || b.earned);
  const events = overview.badges.filter((b) => b.source === 'event');
  const total = tiered.reduce((sum, b) => sum + b.steps.length, 0);
  const earnedTiers = tiered.reduce((sum, b) => sum + b.tier, 0);

  const share = (badge: AchievementBadge) => {
    setSelected(null);
    onShare(badge);
  };

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div>
          <h2 className="font-semibold">
            {t('achievements.badges.title', 'Your badges')}
          </h2>
          <p className="text-sm text-muted-foreground tabular-nums">
            {t(
              'achievements.badges.count',
              '{{earned}} of {{total}} tiers earned',
              { earned: earnedTiers, total }
            )}
          </p>
        </div>
        <div className={GRID}>
          {tiered.map((b) => (
            <button
              key={b.badge}
              type="button"
              className={TILE}
              onClick={() => setSelected({ kind: 'tiered', progress: b })}
            >
              <BadgeArt badge={b.badge} tier={b.tier} locked={b.tier === 0} />
              <span className="font-medium">{badgeName(t, b.badge)}</span>
              <span className="text-sm text-muted-foreground">
                {b.tier > 0
                  ? tierName(t, achievementTierName(b.tier))
                  : t('achievements.badges.locked', 'Not earned yet')}
              </span>
              <Progress
                value={b.fraction * 100}
                className="h-1.5"
                aria-hidden
              />
              <span className="text-xs text-muted-foreground tabular-nums">
                {b.next === null
                  ? t('achievements.badges.top', 'Top tier')
                  : `${b.badge === 'distance' ? format.distance(b.value) : format.number(Math.floor(b.value))} / ${badgeAmount(t, b.badge, b.next, format)}`}
              </span>
            </button>
          ))}
        </div>
      </section>
      <section className="space-y-3">
        <h2 className="font-semibold">
          {t('achievements.badges.moments', 'Moments')}
        </h2>
        <div className={GRID}>
          {singles.map(({ id, earned }) => (
            <button
              key={id}
              type="button"
              className={TILE}
              onClick={() => setSelected({ kind: 'single', id, earned })}
            >
              <BadgeArt badge={id} tier={1} locked={!earned} />
              <span className="font-medium">{badgeName(t, id)}</span>
              <span className="text-sm text-muted-foreground">
                {earned
                  ? id === 'early_supporter' && earned.year
                    ? t(
                        'achievements.badges.memberSince',
                        'Here since {{year}}',
                        { year: earned.year }
                      )
                    : formatDate(earned.earned_on)
                  : t('achievements.badges.locked', 'Not earned yet')}
              </span>
            </button>
          ))}
        </div>
      </section>
      {events.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold">
            {t('achievements.badges.events', 'From events')}
          </h2>
          <div className={GRID}>
            {events.map((b) => (
              <button
                key={b.badge}
                type="button"
                className={TILE}
                onClick={() => setSelected({ kind: 'event', earned: b })}
              >
                <BadgeArt badge={b.badge} tier={1} event={b.event} />
                <span className="font-medium">{earnedName(t, b)}</span>
                <span className="text-sm text-muted-foreground">
                  {formatDate(b.earned_on)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <Dialog
        open={selected !== null}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        <DialogContent className="max-w-sm">
          {selected?.kind === 'tiered' && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {badgeName(t, selected.progress.badge)}
                </DialogTitle>
                <DialogDescription>
                  {badgeDescription(t, selected.progress.badge)}
                </DialogDescription>
              </DialogHeader>
              <ul className="divide-y">
                {selected.progress.steps.map((needed, i) => {
                  const earned = find(selected.progress.badge, i + 1);
                  return (
                    <li key={needed} className="flex items-center gap-3 py-2">
                      <BadgeArt
                        badge={selected.progress.badge}
                        tier={i + 1}
                        locked={!earned}
                        className="h-10 w-9"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">
                          {tierName(t, achievementTierName(i + 1))}
                        </p>
                        <p className="text-sm text-muted-foreground tabular-nums">
                          {badgeAmount(
                            t,
                            selected.progress.badge,
                            needed,
                            format
                          )}
                          {earned && ` · ${formatDate(earned.earned_on)}`}
                        </p>
                      </div>
                      {earned && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => share(earned)}
                          aria-label={t(
                            'achievements.shareBadge',
                            'Share {{name}}',
                            { name: tierName(t, achievementTierName(i + 1)) }
                          )}
                        >
                          <Share2 className="h-4 w-4" />
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {selected && selected.kind !== 'tiered' && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {selected.kind === 'event'
                    ? earnedName(t, selected.earned)
                    : badgeName(t, selected.id)}
                </DialogTitle>
                <DialogDescription>
                  {selected.kind === 'event'
                    ? t(
                        'achievements.events.keep',
                        'From a limited-time event. It is yours to keep.'
                      )
                    : badgeDescription(t, selected.id)}
                </DialogDescription>
              </DialogHeader>
              {selected.earned && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-muted-foreground">
                    {t('achievements.badges.earnedOn', 'Earned {{date}}', {
                      date: formatDate(selected.earned.earned_on),
                    })}
                  </span>
                  <Button onClick={() => share(selected.earned!)}>
                    <Share2 className="mr-2 h-4 w-4" />
                    {t('achievements.share', 'Share')}
                  </Button>
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
