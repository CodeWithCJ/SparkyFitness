import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RunProgramResponse } from '@workspace/shared';
import Button from '../ui/Button';
import { useSeasonPlan } from '../../hooks/useSeasonPlan';
import { seasonStatusOf, seasonStatusText } from '../../utils/seasonPlanText';

interface Props {
  program: RunProgramResponse | null;
  /** Today in the account's timezone. */
  today: string;
  onOpen: () => void;
}

/** Leads to the season plan and says when its next block is due. */
const SeasonPlanEntryCard: React.FC<Props> = ({ program, today, onOpen }) => {
  const { t } = useTranslation();
  const { plan } = useSeasonPlan();
  // Not read yet, or the server does not have it.
  if (!plan) return null;
  const { season } = plan;
  const status = season ? seasonStatusOf(season, program, today) : null;
  return (
    <View className="bg-surface rounded-xl p-4 my-3" testID="season-entry">
      <Text className="text-text-primary text-base font-semibold">
        {t('screens.seasonPlan', { defaultValue: 'Season plan' })}
      </Text>
      <Text className="text-text-secondary text-sm mt-1 mb-3">
        {season && status
          ? seasonStatusText(t, season, status)
          : t('runPrograms.season.intro', {
              defaultValue:
                'Training for a race? Sparky works back from race day and lines up the programs that get you there, one after the other.',
            })}
      </Text>
      <Button
        variant={status?.ready ? 'primary' : 'outline'}
        onPress={onOpen}
        testID="season-open"
      >
        {season
          ? t('runPrograms.season.open', { defaultValue: 'Open season plan' })
          : t('runPrograms.season.plan', { defaultValue: 'Plan a season' })}
      </Button>
    </View>
  );
};

export default SeasonPlanEntryCard;
