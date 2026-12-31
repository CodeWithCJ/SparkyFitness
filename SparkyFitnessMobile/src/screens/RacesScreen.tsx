import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ageGradeSexFromGender,
  daysBetween,
  formatRaceTime,
  raceAgeGrade,
  raceBests,
  racePaceSecondsPerKm,
  splitRaceLog,
  type Race,
} from '@workspace/shared';
import Button from '../components/ui/Button';
import Switch from '../components/ui/Switch';
import Icon from '../components/Icon';
import { usePreferences } from '../hooks/usePreferences';
import { useProfile } from '../hooks/useProfile';
import { useRaceMutations, useRaces } from '../hooks/useRaces';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackScreenProps } from '../types/navigation';
import { formatDayLabel } from '../utils/dayLabel';
import {
  raceDistanceText,
  raceName,
  racePaceLabel,
  raceStandardName,
} from '../utils/raceText';

type Props = RootStackScreenProps<'Races'>;

/** Your races, coming and past, with bests by distance. */
const RacesScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const medalColor = useCSSVariable('--color-accent-primary') as string;
  const insets = useSafeAreaInsets();
  const { preferences } = usePreferences();
  const unit = preferences?.default_distance_unit === 'miles' ? 'miles' : 'km';
  const { data, isError } = useRaces();
  const { dismissPrompt } = useRaceMutations();
  const { profile } = useProfile();
  const showAgeGrade = useAppPreferencesStore((s) => s.showRaceAgeGrade);
  const setShowAgeGrade = useAppPreferencesStore((s) => s.setShowRaceAgeGrade);

  const header = useScreenHeader({
    title: t('screens.races', { defaultValue: 'Races' }),
    left: { kind: 'back' },
  });

  const open = (race: Race) =>
    navigation.navigate('RaceDetail', { raceId: race.id });

  const log = data ? splitRaceLog(data.races, data.today) : null;
  const bests = data ? raceBests(data.races) : [];
  const bestIds = new Set(bests.map((best) => best.race.id));
  const prompted = data?.races.find(
    (race) => race.id === data.result_prompt?.race_id
  );

  // The list has no place to choose a standard, so it needs the profile's sex.
  const sex = ageGradeSexFromGender(profile?.gender);
  const gradeOf = (race: Race) =>
    sex ? raceAgeGrade(race, profile?.date_of_birth, sex) : null;
  const canGrade = data?.races.some((race) => gradeOf(race) !== null);
  const showInList = t('races.ageGrade.showInList', {
    defaultValue: 'Show age grade in the list',
  });

  const facts = (race: Race) => [
    formatDayLabel(race.race_date, 'short'),
    race.distance_km ? raceDistanceText(t, race.distance_km, unit) : null,
  ];

  const row = (race: Race, right: string, sub: (string | null)[]) => (
    <Pressable
      key={race.id}
      accessibilityRole="button"
      className="bg-surface rounded-xl p-4 mb-2 flex-row items-center"
      onPress={() => open(race)}
    >
      <View className="flex-1 mr-3">
        <View className="flex-row items-center">
          <Text
            className="text-text-primary text-base font-semibold"
            numberOfLines={1}
          >
            {raceName(t, race)}
          </Text>
          {bestIds.has(race.id) ? (
            <View
              className="ml-1"
              accessible
              accessibilityLabel={t('races.best', {
                defaultValue: 'Personal best',
              })}
            >
              <Icon name="medal" size={16} color={medalColor} />
            </View>
          ) : null}
        </View>
        <Text className="text-text-secondary text-xs mt-1">
          {sub.filter(Boolean).join(' · ')}
        </Text>
      </View>
      <Text className="text-text-primary text-sm font-semibold">{right}</Text>
    </Pressable>
  );

  const heading = (text: string) => (
    <Text className="text-text-primary text-sm font-semibold mt-3 mb-2">
      {text}
    </Text>
  );

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1 bg-background"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 24,
        }}
      >
        {isError ? (
          <Text className="text-text-secondary text-sm text-center mt-8">
            {t('races.unavailable', {
              defaultValue:
                'Could not load your races. Check your connection, and that your server is up to date.',
            })}
          </Text>
        ) : null}

        {prompted ? (
          <View className="bg-surface rounded-xl p-4 mb-3 border border-accent-primary">
            <Text className="text-text-primary text-sm mb-3">
              {t('races.prompt.question', {
                name: raceName(t, prompted),
                defaultValue: 'How did {{name}} go? Add your official time.',
              })}
            </Text>
            <View className="flex-row gap-3">
              <View className="flex-1">
                <Button
                  variant="outline"
                  onPress={() => dismissPrompt.mutate(prompted.id)}
                >
                  {t('races.prompt.dismiss', { defaultValue: 'Not now' })}
                </Button>
              </View>
              <View className="flex-1">
                <Button
                  variant="primary"
                  onPress={() =>
                    navigation.navigate('RaceDetail', {
                      raceId: prompted.id,
                      edit: true,
                      runId: data?.result_prompt?.run?.id,
                    })
                  }
                >
                  {t('races.prompt.add', { defaultValue: 'Add result' })}
                </Button>
              </View>
            </View>
          </View>
        ) : null}

        {bests.length > 0 ? (
          <View className="flex-row flex-wrap" style={{ gap: 8 }}>
            {bests.map(({ distance, race }) => (
              <Pressable
                key={distance}
                accessibilityRole="button"
                className="bg-surface rounded-xl p-3"
                style={{ width: '48%' }}
                onPress={() => open(race)}
              >
                <Text className="text-text-secondary text-xs">
                  {t('races.bestOf', {
                    distance: raceStandardName(t, distance),
                    defaultValue: '{{distance}} best',
                  })}
                </Text>
                <Text className="text-text-primary text-xl font-bold">
                  {formatRaceTime(race.official_seconds ?? 0)}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {canGrade ? (
          <View className="flex-row items-center justify-between mt-3">
            <Text className="text-text-primary text-sm">{showInList}</Text>
            <Switch
              value={showAgeGrade}
              onValueChange={setShowAgeGrade}
              accessibilityLabel={showInList}
            />
          </View>
        ) : null}

        {data && log && log.coming.length > 0 ? (
          <View>
            {heading(t('races.coming', { defaultValue: 'Coming up' }))}
            {log.coming.map((race) => {
              const days = daysBetween(data.today, race.race_date);
              const line = row(
                race,
                days === 0
                  ? t('races.today', { defaultValue: 'Today' })
                  : t('races.daysLeft', {
                      count: days,
                      defaultValue: 'in {{count}} days',
                      defaultValue_one: 'in {{count}} day',
                      defaultValue_other: 'in {{count}} days',
                    }),
                [
                  ...facts(race),
                  race.goal_seconds
                    ? t('races.goalShort', {
                        time: formatRaceTime(race.goal_seconds),
                        defaultValue: 'goal {{time}}',
                      })
                    : null,
                  race.is_countdown
                    ? t('races.countdown', { defaultValue: 'countdown' })
                    : null,
                ]
              );
              if (!race.is_countdown) return line;
              return (
                <View key={race.id}>
                  {line}
                  <Pressable
                    accessibilityRole="link"
                    className="self-start px-4 pb-3"
                    onPress={() => navigation.navigate('RunPrograms')}
                  >
                    <Text className="text-accent-primary text-sm">
                      {t('races.planLink', { defaultValue: 'Training plan' })}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : null}

        {log?.past.map((group) => (
          <View key={group.year}>
            {heading(group.year)}
            {group.races.map((race) => {
              const pace = racePaceSecondsPerKm(race);
              const grade = showAgeGrade ? gradeOf(race) : null;
              return row(
                race,
                race.official_seconds
                  ? formatRaceTime(race.official_seconds)
                  : t('races.noTime', { defaultValue: 'No time' }),
                [
                  ...facts(race),
                  pace ? racePaceLabel(t, pace, unit) : null,
                  race.place
                    ? t('races.placeShort', {
                        place: race.place,
                        defaultValue: 'position {{place}}',
                      })
                    : null,
                  grade !== null
                    ? t('races.ageGrade.line', {
                        percent: grade,
                        defaultValue: 'Age grade {{percent}}%',
                      })
                    : null,
                ]
              );
            })}
          </View>
        ))}

        {data && data.races.length === 0 ? (
          <Text className="text-text-secondary text-sm mb-3">
            {t('races.empty', {
              defaultValue:
                'No races yet. Add one that is coming up, or one you have run.',
            })}
          </Text>
        ) : null}

        {data ? (
          <View className="mt-3">
            <Button
              variant="primary"
              onPress={() => navigation.navigate('RaceDetail', {})}
            >
              {t('races.add', { defaultValue: 'Add race' })}
            </Button>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
};

export default RacesScreen;
