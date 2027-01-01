import React, { useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import {
  RACE_BEST_DISTANCES,
  RACE_DISTANCE_METERS,
  ageGradeSexFromGender,
  raceAgeGrade,
  fillMinutesSeconds,
  filledSeconds,
  formatRaceTime,
  racePaceSecondsPerKm,
  raceRecoveryWeeks,
  raceStandardOf,
  type AgeGradeSex,
  type CreateRaceBody,
  type Race,
  type RaceSurface,
} from '@workspace/shared';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import FormInput from '../components/FormInput';
import RacePacingCard from '../components/races/RacePacingCard';
import Button from '../components/ui/Button';
import { useOpenDiaryRun } from '../hooks/useOpenDiaryRun';
import { usePreferences } from '../hooks/usePreferences';
import { useProfile } from '../hooks/useProfile';
import { useRaceMutations, useRaceRuns, useRaces } from '../hooks/useRaces';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { formatLocalizedNumber } from '../localization';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackScreenProps } from '../types/navigation';
import { formatDayLabel } from '../utils/dayLabel';
import { parseDecimalInput } from '../utils/numericInput';
import {
  raceDistanceText,
  raceName,
  racePaceLabel,
  raceStandardName,
  raceSurfaceName,
  raceUnitLabel,
} from '../utils/raceText';
import { distanceFromKm, distanceToKm } from '../utils/unitConversions';

type Props = RootStackScreenProps<'RaceDetail'>;
type DistanceUnit = 'km' | 'miles';

const SURFACES: RaceSurface[] = ['road', 'trail', 'track'];

const Chip: React.FC<{
  label: string;
  selected: boolean;
  onPress: () => void;
}> = ({ label, selected, onPress }) => (
  <Pressable
    accessibilityRole="button"
    accessibilityState={{ selected }}
    className={`px-3 py-2 rounded-full border mr-2 mb-2 ${
      selected
        ? 'border-accent-primary bg-raised'
        : 'border-border-subtle bg-surface'
    }`}
    onPress={onPress}
  >
    <Text className="text-text-primary text-sm">{label}</Text>
  </Pressable>
);

const Label: React.FC<{ text: string }> = ({ text }) => (
  <Text className="text-text-secondary text-xs mt-3 mb-1">{text}</Text>
);

const timeText = (seconds: number | null) =>
  seconds === null ? '' : formatRaceTime(seconds);

const positiveWhole = (text: string): number | null => {
  const value = Number(text);
  return text.trim() && Number.isInteger(value) && value > 0 ? value : null;
};

const RaceForm: React.FC<{
  race: Race | null;
  today: string;
  countdownDay: string | null;
  unit: DistanceUnit;
  runId?: string;
  onDone: () => void;
  onCancel: () => void;
}> = ({ race, today, countdownDay, unit, runId, onDone, onCancel }) => {
  const { t } = useTranslation();
  const { create, update } = useRaceMutations();
  const calendarRef = useRef<CalendarSheetRef>(null);

  const [name, setName] = useState(race?.name ?? '');
  const [date, setDate] = useState(race?.race_date ?? today);
  const [choice, setChoice] = useState<string>(() => {
    if (!race?.distance_km) return race ? '' : '10k';
    return raceStandardOf(race.distance_km) ?? 'other';
  });
  const [custom, setCustom] = useState(
    race?.distance_km
      ? String(Math.round(distanceFromKm(race.distance_km, unit) * 1000) / 1000)
      : ''
  );
  const [surface, setSurface] = useState<RaceSurface>(race?.surface ?? 'road');
  const [goal, setGoal] = useState(timeText(race?.goal_seconds ?? null));
  const [official, setOfficial] = useState(
    timeText(race?.official_seconds ?? null)
  );
  const [place, setPlace] = useState(race?.place?.toString() ?? '');
  const [field, setField] = useState(race?.field_size?.toString() ?? '');
  const [category, setCategory] = useState(race?.category ?? '');
  const [notes, setNotes] = useState(race?.notes ?? '');
  const [run, setRun] = useState(race?.exercise_entry_id ?? runId ?? '');
  const [countdown, setCountdown] = useState<boolean | null>(
    race ? race.is_countdown : null
  );
  // The server counts a new race down when no race is ahead.
  const defaultCountdown =
    !race && (countdownDay === null || countdownDay < today);

  const ran = date <= today;
  const { data: runs } = useRaceRuns(ran ? date : null);

  const distanceKm = (): number | null => {
    if (choice === '') return null;
    // A standard race left as it is keeps the official distance already saved.
    if (race?.distance_km && raceStandardOf(race.distance_km) === choice) {
      return race.distance_km;
    }
    const standard = RACE_BEST_DISTANCES.find((key) => key === choice);
    if (standard) return RACE_DISTANCE_METERS[standard] / 1000;
    const value = parseDecimalInput(custom);
    return value > 0
      ? Math.round(distanceToKm(value, unit) * 1000) / 1000
      : null;
  };

  const save = async () => {
    const body: CreateRaceBody = {
      name: name.trim() || null,
      race_date: date,
      distance_km: distanceKm(),
      surface,
      goal_seconds: filledSeconds(goal) || null,
      official_seconds: ran ? filledSeconds(official) || null : null,
      place: ran ? positiveWhole(place) : null,
      field_size: ran ? positiveWhole(field) : null,
      category: category.trim() || null,
      notes: notes.trim() || null,
      exercise_entry_id: ran && run ? run : null,
      ...(date >= today && countdown !== null && { countdown }),
    };
    try {
      if (race) await update.mutateAsync({ id: race.id, body });
      else await create.mutateAsync(body);
      onDone();
    } catch {
      Toast.show({
        type: 'error',
        text1: t('races.saveFailed', {
          defaultValue: 'Could not save the race. Please try again.',
        }),
      });
    }
  };

  const timeField = (
    label: string,
    value: string,
    onChange: (text: string) => void
  ) => (
    <>
      <Label text={label} />
      <FormInput
        value={value}
        onChangeText={(text) => onChange(fillMinutesSeconds(text))}
        keyboardType="number-pad"
        placeholder="0:00:00"
        accessibilityLabel={label}
      />
    </>
  );

  const textField = (
    label: string,
    value: string,
    onChange: (text: string) => void,
    options: { maxLength?: number; numeric?: boolean; multiline?: boolean } = {}
  ) => (
    <>
      <Label text={label} />
      <FormInput
        value={value}
        onChangeText={onChange}
        maxLength={options.maxLength}
        multiline={options.multiline}
        keyboardType={options.numeric ? 'number-pad' : 'default'}
        accessibilityLabel={label}
      />
    </>
  );

  return (
    <View className="bg-surface rounded-xl p-4">
      {textField(
        t('races.field.name', { defaultValue: 'Name' }),
        name,
        setName,
        { maxLength: 100 }
      )}

      <Label text={t('races.field.date', { defaultValue: 'Race day' })} />
      <Button variant="outline" onPress={() => calendarRef.current?.present()}>
        {formatDayLabel(date, 'short')}
      </Button>

      <Label text={t('races.field.distance', { defaultValue: 'Distance' })} />
      <View className="flex-row flex-wrap">
        <Chip
          label={t('races.distance.none', { defaultValue: 'Not set' })}
          selected={choice === ''}
          onPress={() => setChoice('')}
        />
        {RACE_BEST_DISTANCES.map((key) => (
          <Chip
            key={key}
            label={raceStandardName(t, key)}
            selected={choice === key}
            onPress={() => setChoice(key)}
          />
        ))}
        <Chip
          label={t('races.distance.other', { defaultValue: 'Other distance' })}
          selected={choice === 'other'}
          onPress={() => setChoice('other')}
        />
      </View>
      {choice === 'other' ? (
        <FormInput
          value={custom}
          onChangeText={setCustom}
          keyboardType="decimal-pad"
          placeholder={raceUnitLabel(t, unit)}
          accessibilityLabel={t('races.field.customDistance', {
            unit: raceUnitLabel(t, unit),
            defaultValue: 'Official distance ({{unit}})',
          })}
        />
      ) : null}

      <Label text={t('races.field.surface', { defaultValue: 'Surface' })} />
      <View className="flex-row flex-wrap">
        {SURFACES.map((item) => (
          <Chip
            key={item}
            label={raceSurfaceName(t, item)}
            selected={surface === item}
            onPress={() => setSurface(item)}
          />
        ))}
      </View>

      {timeField(
        t('races.field.goal', { defaultValue: 'Goal time' }),
        goal,
        setGoal
      )}

      {ran ? (
        <>
          {timeField(
            t('races.field.official', { defaultValue: 'Official time' }),
            official,
            setOfficial
          )}
          {textField(
            t('races.field.place', { defaultValue: 'Finishing position' }),
            place,
            setPlace,
            { numeric: true }
          )}
          {textField(
            t('races.field.fieldSize', { defaultValue: 'Finishers' }),
            field,
            setField,
            { numeric: true }
          )}
          <Label
            text={t('races.field.run', {
              defaultValue: 'Run from your diary',
            })}
          />
          <View className="flex-row flex-wrap">
            <Chip
              label={t('races.run.none', { defaultValue: 'No run' })}
              selected={run === ''}
              onPress={() => setRun('')}
            />
            {runs?.map((item) => (
              <Chip
                key={item.id}
                label={[
                  item.name,
                  item.distance_km
                    ? `${formatLocalizedNumber(Math.round(distanceFromKm(item.distance_km, unit) * 100) / 100)} ${raceUnitLabel(t, unit)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                selected={run === item.id}
                onPress={() => setRun(item.id)}
              />
            ))}
          </View>
        </>
      ) : null}

      {textField(
        t('races.field.category', { defaultValue: 'Category' }),
        category,
        setCategory,
        { maxLength: 50 }
      )}
      {textField(
        t('races.field.notes', { defaultValue: 'Notes' }),
        notes,
        setNotes,
        { maxLength: 2000, multiline: true }
      )}

      {date >= today ? (
        <View className="flex-row mt-3">
          <Chip
            label={t('races.field.countdown', {
              defaultValue: 'Count down to this race',
            })}
            selected={countdown ?? defaultCountdown}
            onPress={() => setCountdown(!(countdown ?? defaultCountdown))}
          />
        </View>
      ) : null}

      <View className="flex-row mt-4 gap-3">
        <View className="flex-1">
          <Button variant="outline" onPress={onCancel}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
        </View>
        <View className="flex-1">
          <Button
            variant="primary"
            onPress={() => void save()}
            loading={create.isPending || update.isPending}
          >
            {t('common.save', { defaultValue: 'Save' })}
          </Button>
        </View>
      </View>
      <CalendarSheet
        ref={calendarRef}
        selectedDate={date}
        onSelectDate={(day) => {
          if (day === date) return;
          setDate(day);
          // Back on the race's own day, the run it was linked to returns.
          setRun(
            (race && day === race.race_date && race.exercise_entry_id) || ''
          );
        }}
      />
    </View>
  );
};

const Fact: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View className="mb-3" style={{ width: '50%' }}>
    <Text className="text-text-secondary text-xs">{label}</Text>
    <Text className="text-text-primary text-base font-semibold">{value}</Text>
  </View>
);

const RaceResult: React.FC<{
  race: Race;
  today: string;
  unit: DistanceUnit;
  navigation: Props['navigation'];
  onEdit: () => void;
  onDelete: () => void;
}> = ({ race, today, unit, navigation, onEdit, onDelete }) => {
  const { t } = useTranslation();
  const { profile } = useProfile();
  const { openRun, opening } = useOpenDiaryRun(navigation, unit);
  const setPaceReferenceRace = useAppPreferencesStore(
    (s) => s.setPaceReferenceRace
  );
  const [chosenSex, setChosenSex] = useState<AgeGradeSex | null>(null);

  const sex = ageGradeSexFromGender(profile?.gender) ?? chosenSex;
  // Either sex tells whether the tables cover this race at all.
  const gradable = raceAgeGrade(race, profile?.date_of_birth, 'male') !== null;
  const grade = sex ? raceAgeGrade(race, profile?.date_of_birth, sex) : null;

  const pace = racePaceSecondsPerKm(race);
  const difference =
    race.official_seconds && race.goal_seconds
      ? race.official_seconds - race.goal_seconds
      : null;
  const weeks = race.official_seconds
    ? raceRecoveryWeeks(race.distance_km)
    : null;

  // The paces come from a race only when the person says so.
  const useForPaces = () => {
    const distanceKm = race.distance_km;
    const seconds = race.official_seconds;
    if (!distanceKm || !seconds) return;
    Alert.alert(
      t('races.paces.title', { defaultValue: 'Use for training paces?' }),
      t('races.paces.message', {
        defaultValue:
          'Your training paces on this phone will be worked out from this result.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('races.paces.confirm', { defaultValue: 'Use it' }),
          onPress: () => setPaceReferenceRace({ distanceKm, seconds }),
        },
      ]
    );
  };

  return (
    <View>
      <Text className="text-text-primary text-xl font-bold">
        {raceName(t, race)}
      </Text>
      <Text className="text-text-secondary text-sm mt-1 mb-4">
        {[
          formatDayLabel(race.race_date, 'short'),
          race.distance_km ? raceDistanceText(t, race.distance_km, unit) : null,
          raceSurfaceName(t, race.surface),
          race.category,
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>

      <View className="flex-row flex-wrap">
        {race.official_seconds ? (
          <Fact
            label={t('races.field.official', {
              defaultValue: 'Official time',
            })}
            value={formatRaceTime(race.official_seconds)}
          />
        ) : null}
        {pace ? (
          <Fact
            label={t('races.detail.pace', { defaultValue: 'Pace' })}
            value={racePaceLabel(t, pace, unit)}
          />
        ) : null}
        {race.place ? (
          <Fact
            label={t('races.field.place', {
              defaultValue: 'Finishing position',
            })}
            value={
              race.field_size
                ? t('races.detail.placeOf', {
                    place: race.place,
                    total: race.field_size,
                    defaultValue: '{{place}} of {{total}}',
                  })
                : String(race.place)
            }
          />
        ) : null}
        {race.goal_seconds ? (
          <Fact
            label={t('races.field.goal', { defaultValue: 'Goal time' })}
            value={formatRaceTime(race.goal_seconds)}
          />
        ) : null}
        {difference !== null ? (
          <Fact
            label={t('races.detail.againstGoal', {
              defaultValue: 'Against goal',
            })}
            value={
              difference <= 0
                ? t('races.detail.underGoal', {
                    time: formatRaceTime(-difference),
                    defaultValue: '{{time}} under',
                  })
                : t('races.detail.overGoal', {
                    time: formatRaceTime(difference),
                    defaultValue: '{{time}} over',
                  })
            }
          />
        ) : null}
      </View>

      {race.race_date >= today && !race.official_seconds ? (
        <RacePacingCard
          race={race}
          unit={unit}
          onStart={() =>
            navigation.navigate('RecordActivity', { raceId: race.id })
          }
        />
      ) : null}

      {gradable ? (
        <View className="bg-surface rounded-xl p-4 mb-3">
          {grade !== null ? (
            <Text className="text-text-primary text-base font-semibold">
              {t('races.ageGrade.line', {
                percent: grade,
                defaultValue: 'Age grade {{percent}}%',
              })}
            </Text>
          ) : (
            <>
              <Text className="text-text-primary text-sm mb-2">
                {t('races.ageGrade.choose', {
                  defaultValue: 'Age grade: compare with',
                })}
              </Text>
              <View className="flex-row flex-wrap">
                <Chip
                  label={t('races.ageGrade.female', {
                    defaultValue: 'Female standards',
                  })}
                  selected={false}
                  onPress={() => setChosenSex('female')}
                />
                <Chip
                  label={t('races.ageGrade.male', {
                    defaultValue: 'Male standards',
                  })}
                  selected={false}
                  onPress={() => setChosenSex('male')}
                />
              </View>
            </>
          )}
          <Text className="text-text-muted text-xs mt-1">
            {t('races.ageGrade.about', {
              defaultValue:
                'Your time against the best for your age on race day. 2025 road tables, USATF Masters Long Distance Running.',
            })}
          </Text>
        </View>
      ) : null}

      {weeks ? (
        <Text className="text-text-primary text-sm mb-3">
          {t('races.detail.recovery', {
            count: weeks,
            defaultValue:
              'Take about {{count}} easy weeks before your next plan.',
            defaultValue_one:
              'Take about {{count}} easy week before your next plan.',
            defaultValue_other:
              'Take about {{count}} easy weeks before your next plan.',
          })}
        </Text>
      ) : null}

      {race.notes ? (
        <Text className="text-text-primary text-sm mb-3">{race.notes}</Text>
      ) : null}

      {race.run ? (
        <View className="bg-surface rounded-xl p-4 mb-3">
          <Text className="text-text-secondary text-sm mb-3">
            {[
              race.run.name,
              race.run.distance_km
                ? `${formatLocalizedNumber(Math.round(distanceFromKm(race.run.distance_km, unit) * 100) / 100)} ${raceUnitLabel(t, unit)}`
                : null,
              race.run.duration_minutes
                ? formatRaceTime(Math.round(race.run.duration_minutes * 60))
                : null,
              race.run.shoe,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          <Button
            variant="outline"
            loading={opening}
            onPress={() => void openRun(race.run!.id)}
          >
            {t('races.detail.showRun', { defaultValue: 'Splits and weather' })}
          </Button>
        </View>
      ) : null}

      {race.official_seconds && race.distance_km ? (
        <View className="mb-3">
          <Button variant="outline" onPress={useForPaces}>
            {t('races.paces.use', { defaultValue: 'Use for training paces' })}
          </Button>
        </View>
      ) : null}

      <View className="flex-row gap-3">
        <View className="flex-1">
          <Button variant="outline" onPress={onDelete}>
            {t('common.delete', { defaultValue: 'Delete' })}
          </Button>
        </View>
        <View className="flex-1">
          <Button variant="primary" onPress={onEdit}>
            {t('common.edit', { defaultValue: 'Edit' })}
          </Button>
        </View>
      </View>
    </View>
  );
};

/** One race: its result, or the form that adds or changes it. */
const RaceDetailScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { preferences } = usePreferences();
  const unit = preferences?.default_distance_unit === 'miles' ? 'miles' : 'km';
  const { data } = useRaces();
  const { remove } = useRaceMutations();
  const { raceId, runId } = route.params;
  const [editing, setEditing] = useState(!raceId || route.params.edit === true);
  const race = data?.races.find((item) => item.id === raceId) ?? null;

  const header = useScreenHeader({
    title: t('screens.raceDetail', { defaultValue: 'Race' }),
    left: { kind: 'back' },
  });

  const confirmDelete = (id: string) =>
    Alert.alert(
      t('races.delete.title', { defaultValue: 'Delete this race?' }),
      t('races.delete.description', {
        defaultValue: 'The run stays in your diary.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () =>
            remove.mutate(id, { onSuccess: () => navigation.goBack() }),
        },
      ]
    );

  let body: React.ReactNode = null;
  if (data && (race || !raceId)) {
    body = editing ? (
      <RaceForm
        race={race}
        today={data.today}
        countdownDay={data.races.find((r) => r.is_countdown)?.race_date ?? null}
        unit={unit}
        runId={runId}
        onDone={() => (raceId ? setEditing(false) : navigation.goBack())}
        onCancel={() => (raceId ? setEditing(false) : navigation.goBack())}
      />
    ) : race ? (
      <RaceResult
        race={race}
        today={data.today}
        unit={unit}
        navigation={navigation}
        onEdit={() => setEditing(true)}
        onDelete={() => confirmDelete(race.id)}
      />
    ) : null;
  }

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1 bg-background"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 24,
        }}
      >
        {body}
      </ScrollView>
    </View>
  );
};

export default RaceDetailScreen;
