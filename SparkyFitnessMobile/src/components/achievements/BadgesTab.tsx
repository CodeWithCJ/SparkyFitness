import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import {
  ACHIEVEMENT_SINGLE_BADGES,
  ACHIEVEMENT_TIERED_BADGES,
  achievementBadgeProgress,
  achievementTierName,
  type AchievementBadge,
  type AchievementsOverview,
} from '@workspace/shared';
import { useAchievementFormat } from '../../hooks/useAchievementFormat';
import { getAppLocale } from '../../localization';
import {
  badgeAmount,
  badgeName,
  earnedName,
  tierName,
} from '../../utils/achievementCopy';
import { formatDate } from '../../utils/dateUtils';
import BadgeArt from './BadgeArt';
import BadgeSheet, { type SelectedBadge } from './BadgeSheet';
import ProgressLine from './ProgressLine';
import { Section } from './Section';

const Tile: React.FC<{
  art: React.ReactNode;
  name: string;
  detail: string;
  onPress: () => void;
  children?: React.ReactNode;
}> = ({ art, name, detail, onPress, children }) => (
  <Pressable
    className="grow basis-[45%] items-center gap-1 rounded-xl bg-surface p-4 shadow-sm"
    style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    onPress={onPress}
    accessibilityRole="button"
  >
    {art}
    <Text className="text-center text-base font-medium text-text-primary">
      {name}
    </Text>
    <Text className="text-center text-sm text-text-secondary">{detail}</Text>
    {children}
  </Pressable>
);

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <View className="flex-row flex-wrap gap-3">{children}</View>
);

const BadgesTab: React.FC<{
  overview: AchievementsOverview;
  onShare: (badge: AchievementBadge) => void;
}> = ({ overview, onShare }) => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const [selected, setSelected] = useState<SelectedBadge | null>(null);
  const date = (day: string) => formatDate(day, getAppLocale());
  const find = (id: string, tier = 1) =>
    overview.badges.find((b) => b.badge === id && b.tier === tier);
  const tiered = ACHIEVEMENT_TIERED_BADGES.map((id) =>
    achievementBadgeProgress(id, overview)
  );
  const singles = ACHIEVEMENT_SINGLE_BADGES.map((id) => ({
    id,
    earned: find(id),
  })).filter((b) => b.id !== 'early_supporter' || b.earned);
  const events = overview.badges.filter((b) => b.source === 'event');
  const locked = t('achievements.badges.locked', {
    defaultValue: 'Not earned yet',
  });
  return (
    <>
      <Section
        title={t('achievements.badges.title', { defaultValue: 'Your badges' })}
        hint={t('achievements.badges.count', {
          defaultValue: '{{earned}} of {{total}} tiers earned',
          earned: tiered.reduce((sum, b) => sum + b.tier, 0),
          total: tiered.reduce((sum, b) => sum + b.steps.length, 0),
        })}
      >
        <Grid>
          {tiered.map((b) => (
            <Tile
              key={b.badge}
              art={
                <BadgeArt badge={b.badge} tier={b.tier} locked={b.tier === 0} />
              }
              name={badgeName(t, b.badge)}
              detail={
                b.tier > 0 ? tierName(t, achievementTierName(b.tier)) : locked
              }
              onPress={() =>
                setSelected({
                  kind: 'tiered',
                  progress: b,
                  earned: b.steps.map((_, i) => find(b.badge, i + 1)),
                })
              }
            >
              <ProgressLine fraction={b.fraction} />
              <Text className="text-xs text-text-secondary">
                {b.next === null
                  ? t('achievements.badges.top', { defaultValue: 'Top tier' })
                  : `${b.badge === 'distance' ? format.distance(b.value) : format.number(Math.floor(b.value))} / ${badgeAmount(t, b.badge, b.next, format)}`}
              </Text>
            </Tile>
          ))}
        </Grid>
      </Section>
      <Section
        title={t('achievements.badges.moments', { defaultValue: 'Moments' })}
      >
        <Grid>
          {singles.map(({ id, earned }) => (
            <Tile
              key={id}
              art={<BadgeArt badge={id} tier={1} locked={!earned} />}
              name={badgeName(t, id)}
              detail={
                !earned
                  ? locked
                  : id === 'early_supporter' && earned.year
                    ? t('achievements.badges.memberSince', {
                        defaultValue: 'Here since {{year}}',
                        year: earned.year,
                      })
                    : date(earned.earned_on)
              }
              onPress={() => setSelected({ kind: 'single', id, earned })}
            />
          ))}
        </Grid>
      </Section>
      {events.length > 0 ? (
        <Section
          title={t('achievements.badges.events', {
            defaultValue: 'From events',
          })}
        >
          <Grid>
            {events.map((b) => (
              <Tile
                key={b.badge}
                art={<BadgeArt badge={b.badge} tier={1} event={b.event} />}
                name={earnedName(t, b)}
                detail={date(b.earned_on)}
                onPress={() => setSelected({ kind: 'event', earned: b })}
              />
            ))}
          </Grid>
        </Section>
      ) : null}
      <BadgeSheet
        selected={selected}
        onClose={() => setSelected(null)}
        onShare={onShare}
      />
    </>
  );
};

export default BadgesTab;
