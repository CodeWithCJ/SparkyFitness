import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  HYBRID_RACE_DIVISIONS,
  HYBRID_RACE_STATION_IDS,
  HYBRID_RACE_TEMPLATE_IDS,
  type HybridRaceDivision,
  type HybridRaceStationId,
  type HybridRaceTemplateId,
} from '@workspace/shared';
import Button from '../components/ui/Button';
import BottomSheetPicker from '../components/BottomSheetPicker';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useAddHybridRaceTemplate } from '../hooks/useHybridRace';
import { useScreenHeader } from '../hooks/useScreenHeader';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'HybridRace'>;

/** Makes a hybrid race preset from a template, weights by division. */
const HybridRaceScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const [template, setTemplate] = useState<HybridRaceTemplateId>('full');
  const [division, setDivision] = useState<HybridRaceDivision>('women_open');
  const [station, setStation] = useState<HybridRaceStationId>('ski_erg');
  const add = useAddHybridRaceTemplate();

  const title = t('splitClock.hybridRace', { defaultValue: 'Hybrid race' });
  const header = useScreenHeader({ title, left: { kind: 'back' } });

  const templateNames: Record<HybridRaceTemplateId, string> = {
    full: t('splitClock.templateFull', { defaultValue: 'Full race' }),
    half: t('splitClock.templateHalf', { defaultValue: 'Half race' }),
    single: t('splitClock.templateSingle', {
      defaultValue: 'Runs and one station',
    }),
  };
  const divisionNames: Record<HybridRaceDivision, string> = {
    women_open: t('splitClock.womenOpen', { defaultValue: 'Women open' }),
    men_open: t('splitClock.menOpen', { defaultValue: 'Men open' }),
    women_pro: t('splitClock.womenPro', { defaultValue: 'Women pro' }),
    men_pro: t('splitClock.menPro', { defaultValue: 'Men pro' }),
  };
  const stationNames: Record<HybridRaceStationId, string> = {
    ski_erg: t('splitClock.skiErg', { defaultValue: 'Ski erg' }),
    sled_push: t('splitClock.sledPush', { defaultValue: 'Sled push' }),
    sled_pull: t('splitClock.sledPull', { defaultValue: 'Sled pull' }),
    burpee_broad_jump: t('splitClock.burpeeBroadJump', {
      defaultValue: 'Burpee broad jump',
    }),
    row: t('splitClock.row', { defaultValue: 'Row' }),
    farmers_carry: t('splitClock.farmersCarry', {
      defaultValue: 'Farmers carry',
    }),
    sandbag_lunge: t('splitClock.sandbagLunge', {
      defaultValue: 'Sandbag lunge',
    }),
    wall_balls: t('splitClock.wallBalls', { defaultValue: 'Wall balls' }),
  };

  const picker = <T extends string>(
    label: string,
    value: T,
    ids: readonly T[],
    names: Record<T, string>,
    onSelect: (next: T) => void
  ) => (
    <View className="mt-3">
      <Text className="text-text-muted text-xs mb-1">{label}</Text>
      <BottomSheetPicker
        value={value}
        title={label}
        options={ids.map((id) => ({ value: id, label: names[id] }))}
        onSelect={onSelect}
      />
    </View>
  );

  return (
    <>
      {header}
      <ScrollView
        className="flex-1 bg-background"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + activeWorkoutBarPadding + 24,
        }}
      >
        <Text className="text-text-secondary text-sm">
          {t('splitClock.checkRules', {
            defaultValue:
              "Weights come from published guides, not an official rulebook. Check your event's rules; you can edit the preset.",
          })}
        </Text>
        {picker(
          t('splitClock.template', { defaultValue: 'Race' }),
          template,
          HYBRID_RACE_TEMPLATE_IDS,
          templateNames,
          setTemplate
        )}
        {picker(
          t('splitClock.division', { defaultValue: 'Division' }),
          division,
          HYBRID_RACE_DIVISIONS,
          divisionNames,
          setDivision
        )}
        {template === 'single' &&
          picker(
            t('splitClock.station', { defaultValue: 'Station' }),
            station,
            HYBRID_RACE_STATION_IDS,
            stationNames,
            setStation
          )}
        <View className="mt-5">
          <Button
            variant="primary"
            disabled={add.isPending}
            onPress={() =>
              add.mutate(
                {
                  template,
                  division,
                  station: template === 'single' ? station : undefined,
                  name: `${title}: ${
                    template === 'single'
                      ? stationNames[station]
                      : templateNames[template]
                  } (${divisionNames[division]})`,
                },
                {
                  onSuccess: () => navigation.navigate('WorkoutPresetsLibrary'),
                }
              )
            }
          >
            {t('splitClock.addPreset', { defaultValue: 'Add preset' })}
          </Button>
        </View>
      </ScrollView>
    </>
  );
};

export default HybridRaceScreen;
