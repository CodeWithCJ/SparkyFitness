import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import {
  achievementLevelFraction,
  type AchievementsOverview,
} from '@workspace/shared';
import ProgressRing from '../ProgressRing';

/** The level inside a ring that fills towards the next one. */
const LevelRing: React.FC<{
  overview: Pick<AchievementsOverview, 'level' | 'total_xp'>;
  size: number;
}> = ({ overview, size }) => {
  const { t } = useTranslation();
  const [accent, track] = useCSSVariable([
    '--color-accent-primary',
    '--color-progress-track',
  ]) as [string, string];
  const { level } = overview.level;
  return (
    <View
      style={{ width: size, height: size }}
      className="items-center justify-center"
      accessible
      accessibilityLabel={t('achievements.level', {
        defaultValue: 'Level {{level}}',
        level,
      })}
    >
      <View style={{ position: 'absolute' }}>
        <ProgressRing
          progress={achievementLevelFraction(overview)}
          size={size}
          strokeWidth={size / 11}
          color={accent}
          backgroundColor={track}
        />
      </View>
      <Text className="text-2xl font-bold text-text-primary">{level}</Text>
    </View>
  );
};

export default LevelRing;
