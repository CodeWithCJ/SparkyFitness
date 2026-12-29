import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, Text, View } from 'react-native';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import { useCSSVariable } from 'uniwind';
import {
  achievementTierName,
  type AchievementBadge,
  type AchievementBadgeId,
  type AchievementBadgeProgress,
} from '@workspace/shared';
import { useAchievementFormat } from '../../hooks/useAchievementFormat';
import { getAppLocale } from '../../localization';
import {
  badgeAmount,
  badgeDescription,
  badgeName,
  earnedName,
  tierName,
} from '../../utils/achievementCopy';
import { formatDate } from '../../utils/dateUtils';
import Icon from '../Icon';
import Button from '../ui/Button';
import {
  SheetScrollBody,
  sheetContainer,
  useSheetBackdrop,
  useSheetEdgeInsets,
  useSheetHardwareBack,
} from '../ui/sheetChrome';
import BadgeArt from './BadgeArt';

export type SelectedBadge =
  | {
      kind: 'tiered';
      progress: AchievementBadgeProgress;
      /** By tier, lowest first; missing where it is not earned. */
      earned: (AchievementBadge | undefined)[];
    }
  | { kind: 'single'; id: AchievementBadgeId; earned?: AchievementBadge }
  | { kind: 'event'; earned: AchievementBadge };

/** What a badge is for, when each tier was earned, and a Share button. */
const BadgeSheet: React.FC<{
  selected: SelectedBadge | null;
  onClose: () => void;
  onShare: (badge: AchievementBadge) => void;
}> = ({ selected, onClose, onShare }) => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const ref = useRef<BottomSheetModal>(null);
  const [open, setOpen] = useState(false);
  const { sheetStyle } = useSheetEdgeInsets();
  const backdrop = useSheetBackdrop();
  const [surface, muted, accent] = useCSSVariable([
    '--color-surface',
    '--color-text-muted',
    '--color-accent-primary',
  ]) as [string, string, string];
  useSheetHardwareBack(open, () => ref.current?.dismiss());
  useEffect(() => {
    if (selected) ref.current?.present();
  }, [selected]);

  const date = (day: string) => formatDate(day, getAppLocale());
  const share = (badge: AchievementBadge) => {
    ref.current?.dismiss();
    onShare(badge);
  };
  const title =
    selected?.kind === 'tiered'
      ? badgeName(t, selected.progress.badge)
      : selected?.kind === 'single'
        ? badgeName(t, selected.id)
        : selected
          ? earnedName(t, selected.earned)
          : '';
  const about =
    selected?.kind === 'tiered'
      ? badgeDescription(t, selected.progress.badge)
      : selected?.kind === 'single'
        ? badgeDescription(t, selected.id)
        : t('achievements.events.keep', {
            defaultValue: 'From a limited-time event. It is yours to keep.',
          });

  return (
    <BottomSheetModal
      ref={ref}
      style={sheetStyle}
      enableDynamicSizing
      enableContentPanningGesture={Platform.OS !== 'android'}
      backdropComponent={backdrop}
      containerComponent={sheetContainer}
      backgroundStyle={{ backgroundColor: surface }}
      handleIndicatorStyle={{ backgroundColor: muted }}
      onAnimate={(_from, to) => to >= 0 && setOpen(true)}
      onChange={(index) => index >= 0 && setOpen(true)}
      onDismiss={() => {
        setOpen(false);
        onClose();
      }}
    >
      <SheetScrollBody className="px-5 pb-safe-or-8">
        <Text
          className="text-lg font-semibold text-text-primary"
          accessibilityRole="header"
        >
          {title}
        </Text>
        <Text className="mb-3 text-sm text-text-secondary">{about}</Text>
        {selected?.kind === 'tiered'
          ? selected.progress.steps.map((needed, i) => {
              const earned = selected.earned[i];
              const tier = tierName(t, achievementTierName(i + 1));
              return (
                <View
                  key={needed}
                  className="flex-row items-center gap-3 border-t border-border-subtle py-2"
                >
                  <BadgeArt
                    badge={selected.progress.badge}
                    tier={i + 1}
                    locked={!earned}
                    size={44}
                  />
                  <View className="flex-1">
                    <Text className="text-base text-text-primary">{tier}</Text>
                    <Text className="text-sm text-text-secondary">
                      {badgeAmount(t, selected.progress.badge, needed, format)}
                      {earned ? ` · ${date(earned.earned_on)}` : ''}
                    </Text>
                  </View>
                  {earned ? (
                    <Pressable
                      className="h-11 w-11 items-center justify-center"
                      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                      hitSlop={8}
                      onPress={() => share(earned)}
                      accessibilityRole="button"
                      accessibilityLabel={t('achievements.shareBadge', {
                        defaultValue: 'Share {{name}}',
                        name: tier,
                      })}
                    >
                      <Icon name="share" size={20} color={accent} />
                    </Pressable>
                  ) : null}
                </View>
              );
            })
          : null}
        {selected && selected.kind !== 'tiered' && selected.earned ? (
          <View className="gap-3">
            <Text className="text-sm text-text-secondary">
              {t('achievements.badges.earnedOn', {
                defaultValue: 'Earned {{date}}',
                date: date(selected.earned.earned_on),
              })}
            </Text>
            <Button onPress={() => share(selected.earned!)}>
              {t('achievements.share', { defaultValue: 'Share' })}
            </Button>
          </View>
        ) : null}
      </SheetScrollBody>
    </BottomSheetModal>
  );
};

export default BadgeSheet;
