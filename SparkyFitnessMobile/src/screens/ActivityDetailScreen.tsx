import React, { useCallback, useEffect, useRef, useState } from 'react';
import ShareToSocialRow from '../components/social/ShareToSocialRow';
import { useTranslation } from 'react-i18next';
import { View, Text, TouchableOpacity } from 'react-native';
import FadeView from '../components/FadeView';
import Vo2EstimateCard from '../components/Vo2EstimateCard';
import EditableSetList from '../components/EditableSetList';
import LinkSyncedWorkoutSheet, {
  type LinkSyncedWorkoutSheetRef,
} from '../components/LinkSyncedWorkoutSheet';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { cardioSessionDetailQueryKey } from '../hooks/queryKeys';
import { fetchExerciseEntry } from '../services/api/exerciseStatsApi';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import Icon from '../components/Icon';
import FormInput from '../components/FormInput';
import Button from '../components/ui/Button';
import SafeImage from '../components/SafeImage';
import ProgramWorkoutBadge from '../components/recording/ProgramWorkoutBadge';
import FitnessTestBadge from '../components/recording/FitnessTestBadge';
import BikePickerCard from '../components/BikePickerCard';
import ShoePickerCard from '../components/ShoePickerCard';
import WorkoutNotesCard from '../components/WorkoutNotesCard';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import {
  useScreenHeader,
  SAVE_LABEL,
  SAVING_LABEL,
} from '../hooks/useScreenHeader';
import {
  buildActivitySetsPayload,
  effectiveSetDurationSec,
  getSourceLabel,
  getWorkoutSummary,
  isCardioModality,
  isDurationModality,
  isWeightDistanceModality,
  isWeightDurationModality,
  setDistanceFromKm,
  setDistanceUnitLabel,
  resolveSnapshotModality,
  normalizeWeightUnit,
} from '../utils/workoutSession';
import {
  useDeleteExerciseEntry,
  useUpdateExerciseEntry,
} from '../hooks/useExerciseMutations';
import { usePreferences } from '../hooks/usePreferences';
import { useExerciseImageSource } from '../hooks/useExerciseImageSource';
import { syncExerciseSessionInCache } from '../hooks/syncExerciseSessionInCache';
import {
  useActivityForm,
  getActivityDraftSubmission,
} from '../hooks/useActivityForm';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import { normalizeDate, formatDate, formatDateLabel } from '../utils/dateUtils';
import { distanceFromKm, weightFromKg } from '../utils/unitConversions';
import { formatLocalizedNumber } from '../localization';
import Toast from 'react-native-toast-message';
import { addLog } from '../services/LogService';
import type { RootStackScreenProps } from '../types/navigation';
import type { WorkoutDraftSet } from '../types/drafts';
import type { ExerciseEntrySetResponse } from '@workspace/shared';
import {
  canEditGroupedWorkout,
  exerciseEntrySport,
  canOpenWorkoutLink,
  isLoggedWorkoutSource,
  energyFromKcal,
  formatRaceTime,
  ownDistanceUnit,
} from '@workspace/shared';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { energyUnitLabel } from '../utils/energyUnit';
import { heartRateSourceLabel } from '../utils/heartRateSourceLabel';
import { useEnergyInputText } from '../hooks/useEnergyInputText';

type Props = RootStackScreenProps<'ActivityDetail'>;

type EditableField =
  | 'name'
  | 'duration'
  | 'calories'
  | 'caloriesApplied'
  | 'distance'
  | 'avgHeartRate'
  | 'notes';

const ActivityDetailScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t, i18n: translationI18n } = useTranslation();
  const dateLocale = translationI18n.language.startsWith('pl')
    ? 'pl-PL'
    : 'en-US';
  const [session, setSession] = useState(route.params.session);
  // The session as last rendered, for callbacks that finish after a later save.
  const latestSessionRef = useRef(session);
  useEffect(() => {
    latestSessionRef.current = session;
  }, [session]);
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const { preferences } = usePreferences();
  const distanceUnit =
    (preferences?.default_distance_unit as 'km' | 'miles') ?? 'km';
  const weightUnit = normalizeWeightUnit(preferences?.default_weight_unit);

  const calendarSheetRef = useRef<CalendarSheetRef>(null);
  const linkSheetRef = useRef<LinkSyncedWorkoutSheetRef>(null);

  const [accentPrimary, borderSubtle, textMuted] = useCSSVariable([
    '--color-accent-primary',
    '--color-border-subtle',
    '--color-text-muted',
  ]) as [string, string, string];

  const { getImageSource } = useExerciseImageSource();

  const sourceLabel = getSourceLabel(session.source);
  const canEditSource = canEditGroupedWorkout(session.source);
  const entryDate = session.entry_date ?? '';
  const normalizedDate = normalizeDate(entryDate);
  const { name, duration, calories } = getWorkoutSummary(session, t);

  // App-logged workouts and stable Hevy imports can link to a synced session,
  // and a synced workout to the same one from another source.
  const canLinkSynced = canOpenWorkoutLink(session);
  const linkToOtherSource = !isLoggedWorkoutSource(session.source);

  // Only a run feeds the estimated VO2 max, so only a run offers the switch.
  const isRun = exerciseEntrySport(session) === 'running';

  // A ride is picked a bike instead of a pair of shoes. An entry that already
  // has a bike keeps the bike picker after a rename. The query shares its key
  // and fetcher with `BikePickerCard`, so it is one request.
  const linkedBikeQuery = useQuery({
    queryKey: cardioSessionDetailQueryKey('entry', session.id),
    queryFn: () => fetchExerciseEntry(session.id),
  });
  const readsAsRide =
    !!linkedBikeQuery.data?.bike_id ||
    exerciseEntrySport(session) === 'cycling';
  // Once a ride, always a ride on this screen: clearing the bike must not
  // swap the picker for the shoe picker.
  const [wasRide, setWasRide] = useState(false);
  if (readsAsRide && !wasRide) setWasRide(true);
  const isRide = wasRide || readsAsRide;
  // A ride's shoe picker stays once shown, so clearing the shoe doesn't hide
  // the picker before another can be chosen.
  const [hadShoe, setHadShoe] = useState(false);
  if (linkedBikeQuery.data?.shoe_id && !hadShoe) setHadShoe(true);

  const firstImage = session.exercise_snapshot?.images?.[0];
  const firstImageSource = firstImage ? getImageSource(firstImage) : null;

  const deleteActivity = useDeleteExerciseEntry({
    entryId: session.id,
    entryDate: normalizedDate,
    onSuccess: () => {
      navigation.goBack();
    },
  });

  const isDeleting = deleteActivity.isPending;

  const {
    updateEntry,
    isPending: isSaving,
    invalidateCache: invalidateEntryCache,
  } = useUpdateExerciseEntry();

  // --- Edit mode state ---
  const [isEditing, setIsEditing] = useState(false);
  const [activeField, setActiveField] = useState<EditableField | null>(null);

  // --- Set editing state ---
  // The UI only edits weight/reps, but the server stores sets as a JSONB column
  // that gets fully replaced on PUT. We keep the original server sets so we can
  // merge edited weight/reps back in without losing fields like rest_time, rpe, etc.
  const SET_CLIENT_ID_PREFIX = 'activity';
  const nextSetIdRef = useRef(0);
  const originalSetsRef = useRef<Map<string, ExerciseEntrySetResponse>>(
    new Map()
  );
  const [draftSets, setDraftSets] = useState<WorkoutDraftSet[]>([]);
  const [activeSetKey, setActiveSetKey] = useState<string | null>(null);
  const [activeSetField, setActiveSetField] = useState<
    'weight' | 'reps' | 'duration' | 'distance'
  >('weight');
  const modality = resolveSnapshotModality(session.exercise_snapshot);
  const durationLike = isDurationModality(modality);
  const setFirstField = durationLike
    ? ('duration' as const)
    : ('weight' as const);
  // A ≤1-set cardio entry is edited through the entry-level Duration/Distance
  // form; its single backing set is written from those values at save. Only
  // multi-set cardio (imports, future intervals) surfaces a set table.
  const cardioEffort = isCardioModality(modality) && session.sets.length <= 1;
  const hasSets =
    session.sets.length > 1 ||
    (!cardioEffort &&
      session.sets.some(
        (s) =>
          s.weight != null ||
          s.reps != null ||
          s.duration != null ||
          (isWeightDistanceModality(modality) && s.distance != null)
      ));

  const {
    state: formState,
    setName,
    setDuration,
    normalizeDuration,
    setDistance,
    setCalories,
    setCaloriesApplied,
    setAvgHeartRate,
    setDate,
    setNotes,
    populate,
  } = useActivityForm({ isEditMode: true, skipDraftLoad: true });
  // The form keeps kcal; both calorie fields show and take the account's unit.
  const energyUnit = useEnergyUnit();
  const energyLabel = energyUnitLabel(energyUnit, t);
  const caloriesInput = useEnergyInputText(formState.calories, setCalories);
  const caloriesAppliedInput = useEnergyInputText(
    formState.caloriesApplied ?? '',
    setCaloriesApplied
  );
  const submission = getActivityDraftSubmission(formState, distanceUnit);

  const startEditing = () => {
    populate(session, distanceUnit);
    setActiveField(null);
    const originals = new Map<string, ExerciseEntrySetResponse>();
    const converted = session.sets.map((set, i) => {
      const clientId = `set-${i}`;
      originals.set(clientId, set);
      return {
        clientId,
        weight:
          set.weight != null
            ? String(
                parseFloat(weightFromKg(set.weight, weightUnit).toFixed(1))
              )
            : '',
        reps: set.reps != null ? String(set.reps) : '',
        duration: set.duration,
        distance:
          set.distance != null
            ? String(
                parseFloat(
                  setDistanceFromKm(
                    set.distance,
                    distanceUnit,
                    modality
                  ).toFixed(2)
                )
              )
            : '',
      };
    });
    originalSetsRef.current = originals;
    setDraftSets(converted);
    nextSetIdRef.current = session.sets.length;
    setIsEditing(true);
  };

  const cancelEditing = () => {
    setIsEditing(false);
    setActiveField(null);
    setDraftSets([]);
    setActiveSetKey(null);
    originalSetsRef.current.clear();
  };

  // --- Set editing callbacks ---
  // The React Compiler can't preserve this manual memoization because the
  // callback mutates nextSetIdRef to generate unique client ids. The useCallback
  // is still honored at runtime; the compiler just skips optimizing this
  // component. Suppress the bailout rather than rewrite the working id counter.
  const addDraftSet = useCallback(
    (_exerciseId?: string) => {
      const id = `set-${nextSetIdRef.current++}`;
      setDraftSets((prev) => {
        const lastSet = prev[prev.length - 1];
        return [
          ...prev,
          {
            clientId: id,
            weight: lastSet?.weight ?? '',
            reps: lastSet?.reps ?? '',
            duration: lastSet?.duration ?? null,
            // A distance is a recorded result, never structure to clone.
            distance: '',
          },
        ];
      });
      setActiveSetKey(`${SET_CLIENT_ID_PREFIX}:${id}`);
      setActiveSetField(setFirstField);
    },
    [setFirstField]
  );

  const removeDraftSet = useCallback(
    (_exerciseId: string, setClientId: string) => {
      setDraftSets((prev) => prev.filter((s) => s.clientId !== setClientId));
      setActiveSetKey(null);
    },
    []
  );

  const updateDraftSetField = useCallback(
    (
      _exerciseId: string,
      setClientId: string,
      field: 'weight' | 'reps' | 'duration' | 'distance',
      value: string
    ) => {
      setDraftSets((prev) =>
        prev.map((s) => {
          if (s.clientId !== setClientId) return s;
          // Drafts hold duration as `number | null`, mirroring the workout slice.
          if (field === 'duration') {
            const parsed = parseInt(value, 10);
            return { ...s, duration: Number.isNaN(parsed) ? null : parsed };
          }
          return { ...s, [field]: value };
        })
      );
    },
    []
  );

  const activateSet = useCallback(
    (key: string, field: 'weight' | 'reps' | 'duration' | 'distance') => {
      setActiveSetKey(key);
      setActiveSetField(field);
    },
    []
  );

  const deactivateSet = useCallback(() => {
    setActiveSetKey(null);
  }, []);

  const handleSave = async () => {
    if (!submission.exerciseId) return;

    const dateChanged = submission.entryDate !== normalizedDate;

    const setsPayload = buildActivitySetsPayload(
      draftSets,
      originalSetsRef.current,
      weightUnit,
      modality,
      cardioEffort
        ? {
            durationSec: submission.hasDuration
              ? Math.round(submission.durationMinutes * 60)
              : null,
            distanceKm: submission.distanceKm,
          }
        : undefined,
      distanceUnit
    );

    const payload = {
      exercise_id: submission.exerciseId,
      exercise_name: submission.exerciseName,
      duration_minutes: submission.durationMinutes,
      calories_burned: submission.caloriesBurned,
      calories_applied: submission.caloriesApplied,
      entry_date: submission.entryDate,
      distance: submission.distanceKm,
      avg_heart_rate: submission.avgHeartRate,
      notes: submission.notes,
      sets: setsPayload,
    };

    try {
      const updatedEntry = await updateEntry({ id: session.id, payload });
      invalidateEntryCache(submission.entryDate);
      if (dateChanged) invalidateEntryCache(normalizedDate);
      const updatedSession = {
        ...latestSessionRef.current,
        ...updatedEntry,
        name: submission.exerciseName,
        notes: submission.notes,
        calories_burned: submission.caloriesBurned,
        calories_applied: submission.caloriesApplied,
        duration_minutes: submission.durationMinutes,
        distance: submission.distanceKm,
        avg_heart_rate: submission.avgHeartRate,
        entry_date: submission.entryDate,
      };
      syncExerciseSessionInCache(queryClient, updatedSession);
      latestSessionRef.current = updatedSession;
      setSession(updatedSession);
      setIsEditing(false);
      setActiveField(null);
      setDraftSets([]);
      setActiveSetKey(null);
      originalSetsRef.current.clear();
    } catch (error) {
      addLog(`Failed to save activity: ${error}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('activityDetail.errors.saveFailed', {
          defaultValue: 'Failed to save activity',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    }
  };

  // --- Formatting helpers ---

  const formatPace = (
    durationMin: number,
    distanceKm: number
  ): string | null => {
    if (durationMin <= 0 || distanceKm <= 0) return null;
    const distanceInUnit = distanceFromKm(distanceKm, distanceUnit);
    const paceMinPerUnit = durationMin / distanceInUnit;
    const minutes = Math.floor(paceMinPerUnit);
    const seconds = Math.round((paceMinPerUnit - minutes) * 60);
    const label = distanceUnit === 'miles' ? 'mi' : 'km';
    return `${minutes}:${String(seconds).padStart(2, '0')} / ${label}`;
  };

  // --- Stats grid ---

  type StatItem = {
    value: string;
    label: string;
    editKey?: EditableField;
    editSuffix?: string;
    keyboardType?: 'numeric' | 'number-pad' | 'decimal-pad';
  };

  const buildStats = (): StatItem[] => {
    const stats: StatItem[] = [];
    // The exercise's own unit (#4307), else the account's. Pace stays per km or
    // mile either way.
    const shownDistanceUnit =
      ownDistanceUnit(session.exercise_snapshot) ?? distanceUnit;
    const distanceDecimals = shownDistanceUnit === 'm' ? 0 : 1;
    const paceDuration = isEditing ? submission.durationMinutes : duration;
    const paceDistanceKm = isEditing ? submission.distanceKm : session.distance;

    if (isEditing || duration > 0) {
      stats.push({
        value: isEditing
          ? formState.duration || '-'
          : duration > 0
            ? formatRaceTime(duration * 60)
            : '-',
        label: t('activityDetail.stats.duration', { defaultValue: 'Duration' }),
        editKey: 'duration',
        keyboardType: 'number-pad',
      });
    }
    if (isEditing || calories > 0) {
      stats.push({
        value: isEditing
          ? caloriesInput.text || '-'
          : calories > 0
            ? formatLocalizedNumber(energyFromKcal(calories, energyUnit), {
                maximumFractionDigits: 1,
              })
            : '-',
        label: t('activityDetail.stats.calories', { defaultValue: 'Calories' }),
        editKey: 'calories',
        editSuffix: energyLabel,
        keyboardType: 'decimal-pad',
      });
    }
    if (isEditing || session.calories_applied != null) {
      stats.push({
        value: isEditing
          ? caloriesAppliedInput.text || '-'
          : formatLocalizedNumber(
              energyFromKcal(session.calories_applied ?? 0, energyUnit),
              { maximumFractionDigits: 1 }
            ),
        label: t('activityDetail.stats.caloriesCounted', {
          defaultValue: 'Counted in daily total',
        }),
        editKey: 'caloriesApplied',
        editSuffix: energyLabel,
        keyboardType: 'decimal-pad',
      });
    }
    if (isEditing || (session.distance != null && session.distance > 0)) {
      stats.push({
        value: isEditing
          ? formState.distance || '-'
          : session.distance != null && session.distance > 0
            ? formatLocalizedNumber(
                setDistanceFromKm(session.distance, shownDistanceUnit),
                {
                  minimumFractionDigits: distanceDecimals,
                  maximumFractionDigits: distanceDecimals,
                }
              )
            : '-',
        label: t('activityDetail.stats.distance', { defaultValue: 'Distance' }),
        editKey: 'distance',
        editSuffix: setDistanceUnitLabel(shownDistanceUnit),
        keyboardType: 'decimal-pad',
      });
    }
    if (isEditing || session.avg_heart_rate != null) {
      const heartRateSource = heartRateSourceLabel(t, session.hr_source);
      stats.push({
        value: isEditing
          ? formState.avgHeartRate || '-'
          : session.avg_heart_rate != null
            ? formatLocalizedNumber(session.avg_heart_rate)
            : '-',
        label: isEditing
          ? t('activityDetail.stats.avgHeartRate', {
              defaultValue: 'Avg Heart Rate',
            })
          : heartRateSource != null
            ? t('activityDetail.stats.avgHeartRateFrom', {
                defaultValue: 'Avg Heart Rate · {{source}}',
                source: heartRateSource,
              })
            : t('activityDetail.stats.avgHeartRate', {
                defaultValue: 'Avg Heart Rate',
              }),
        editKey: 'avgHeartRate',
        editSuffix: 'bpm',
        keyboardType: 'numeric',
      });
    }
    if (session.workout_effort != null) {
      stats.push({
        value: t('workoutEffort.value', {
          defaultValue: '{{rating}}/10',
          rating: formatLocalizedNumber(session.workout_effort),
        }),
        label: t('activityDetail.stats.effort', { defaultValue: 'Effort' }),
      });
    }
    if (session.steps != null && session.steps > 0) {
      stats.push({
        value: formatLocalizedNumber(session.steps),
        label: t('activityDetail.stats.steps', { defaultValue: 'Steps' }),
      });
    }
    if (paceDistanceKm != null && paceDistanceKm > 0 && paceDuration > 0) {
      const pace = formatPace(paceDuration, paceDistanceKm);
      if (pace)
        stats.push({
          value: pace,
          label: t('activityDetail.stats.pace', { defaultValue: 'Pace' }),
        });
    }
    return stats;
  };

  const getFieldValue = (field: EditableField): string => {
    switch (field) {
      case 'name':
        return formState.name;
      case 'duration':
        return formState.duration;
      case 'calories':
        return caloriesInput.text;
      case 'caloriesApplied':
        return caloriesAppliedInput.text;
      case 'distance':
        return formState.distance;
      case 'avgHeartRate':
        return formState.avgHeartRate;
      case 'notes':
        return formState.notes;
    }
  };

  const updateFieldValue = (field: EditableField, value: string) => {
    switch (field) {
      case 'name':
        setName(value);
        break;
      case 'duration':
        setDuration(value);
        break;
      case 'calories':
        caloriesInput.onChangeText(value);
        break;
      case 'caloriesApplied':
        caloriesAppliedInput.onChangeText(value);
        break;
      case 'distance':
        setDistance(value);
        break;
      case 'avgHeartRate':
        setAvgHeartRate(value);
        break;
      case 'notes':
        setNotes(value);
        break;
    }
  };

  const renderStatCard = (stat: StatItem) => {
    const isActive = activeField === stat.editKey;
    const canEdit = isEditing && stat.editKey;

    const content = (
      <View
        className={`bg-surface rounded-xl p-3 ${canEdit ? 'border' : ''}`}
        style={
          canEdit
            ? { borderColor: isActive ? accentPrimary : borderSubtle }
            : undefined
        }
      >
        <View style={{ minHeight: 24 }}>
          {isActive && stat.editKey ? (
            <FadeView key="stat-edit">
              <FormInput
                value={getFieldValue(stat.editKey)}
                onChangeText={(v) => updateFieldValue(stat.editKey!, v)}
                onBlur={() => {
                  if (stat.editKey === 'duration') {
                    normalizeDuration(formState.duration);
                  }
                  setActiveField(null);
                }}
                keyboardType={stat.keyboardType ?? 'numeric'}
                placeholder="0"
                autoFocus
                style={{
                  borderWidth: 0,
                  backgroundColor: 'transparent',
                  paddingLeft: 0,
                  paddingTop: 0,
                  paddingBottom: 0,
                  fontSize: 18,
                  fontWeight: '600',
                }}
              />
            </FadeView>
          ) : (
            <FadeView key="stat-view">
              <Text className="text-lg font-semibold text-text-primary">
                {stat.value}
              </Text>
            </FadeView>
          )}
          {stat.editSuffix && (
            <Text
              className="text-sm text-text-muted"
              style={{ position: 'absolute', right: 0, bottom: 0 }}
            >
              {stat.editSuffix}
            </Text>
          )}
        </View>
        <Text className="text-xs text-text-muted mt-0.5">{stat.label}</Text>
      </View>
    );

    if (canEdit && !isActive) {
      return (
        <TouchableOpacity
          key={stat.label}
          className="flex-1"
          onPress={() => setActiveField(stat.editKey!)}
          activeOpacity={0.7}
        >
          {content}
        </TouchableOpacity>
      );
    }

    return (
      <View key={stat.label} className="flex-1">
        {content}
      </View>
    );
  };

  const renderStatsGrid = () => {
    const stats = buildStats();
    if (stats.length === 0) return null;

    const rows: StatItem[][] = [];
    for (let i = 0; i < stats.length; i += 2) {
      rows.push(stats.slice(i, i + 2));
    }

    return (
      <View className="py-4 gap-3">
        {rows.map((row, ri) => (
          <View key={ri} className="flex-row gap-3">
            {row.map(renderStatCard)}
            {row.length === 1 && <View className="flex-1" />}
          </View>
        ))}
      </View>
    );
  };

  // View mode: name title + owner-only Edit. Edit mode: "Edit Activity" title,
  // X-dismiss owning the left slot with swipe-back disabled, Save on the right.
  const header = useScreenHeader({
    nativeTitle: isEditing ? 'Edit Activity' : name,
    animateKey: isEditing ? 'edit' : 'view',
    borderless: true,
    nativeOptions: {
      gestureEnabled: !isEditing,
      headerBackVisible: !isEditing,
    },
    left: isEditing
      ? {
          kind: 'dismiss',
          onPress: cancelEditing,
          disabled: isSaving,
          accessibilityLabel: t('common.cancel', { defaultValue: 'Cancel' }),
          identifier: 'activity-detail-cancel',
        }
      : { kind: 'back' },
    right: isEditing
      ? {
          kind: 'primary',
          label: SAVE_LABEL,
          busyLabel: SAVING_LABEL,
          busy: isSaving,
          disabled: isSaving,
          onPress: handleSave,
          accessibilityLabel: t('activityDetail.accessibility.save', {
            defaultValue: 'Save',
          }),
          identifier: 'activity-detail-save',
        }
      : canEditSource
        ? {
            kind: 'text',
            label: t('common.edit', { defaultValue: 'Edit' }),
            role: 'secondary',
            onPress: startEditing,
            accessibilityLabel: t('activityDetail.accessibility.edit', {
              defaultValue: 'Edit activity',
            }),
            identifier: 'activity-detail-edit',
          }
        : null,
  });

  return (
    <View className="flex-1 bg-background">
      {header}

      <KeyboardAwareScrollView
        contentContainerClassName="px-4"
        contentContainerStyle={{
          paddingBottom: insets.bottom + 32 + activeWorkoutBarPadding,
        }}
        bottomOffset={20}
        keyboardShouldPersistTaps="handled"
      >
        {/* Title area */}
        <View className="flex-row items-start mb-4 mt-4">
          {firstImageSource && (
            <SafeImage
              source={firstImageSource}
              style={{
                width: 48,
                height: 48,
                borderRadius: 10,
                marginRight: 12,
              }}
            />
          )}
          <View className="flex-1">
            {isEditing ? (
              <FadeView key="edit-title">
                <TouchableOpacity
                  onPress={() => setActiveField('name')}
                  activeOpacity={0.6}
                >
                  {activeField === 'name' ? (
                    <FormInput
                      value={formState.name}
                      onChangeText={setName}
                      onBlur={() => setActiveField(null)}
                      placeholder={t(
                        'activityDetail.placeholders.activityName',
                        { defaultValue: 'Activity Name' }
                      )}
                      autoFocus
                      style={{
                        borderWidth: 0,
                        backgroundColor: 'transparent',
                        paddingLeft: 0,
                        paddingTop: 8,
                        paddingBottom: 8,
                        fontSize: 20,
                        fontWeight: '700',
                      }}
                    />
                  ) : (
                    <Text className="text-xl font-bold text-text-primary mb-0.5">
                      {formState.name || name}
                    </Text>
                  )}
                </TouchableOpacity>
              </FadeView>
            ) : (
              <FadeView key="view-title">
                <Text className="text-xl font-bold text-text-primary mb-0.5">
                  {name}
                </Text>
              </FadeView>
            )}
            <View className="flex-row items-center">
              <Text className="text-sm text-text-muted">{sourceLabel}</Text>
              <Text className="text-sm text-text-muted mx-2">{'\u2022'}</Text>
              {isEditing ? (
                <TouchableOpacity
                  className="flex-row items-center"
                  onPress={() => calendarSheetRef.current?.present()}
                  activeOpacity={0.7}
                >
                  <Text className="text-sm" style={{ color: accentPrimary }}>
                    {formatDateLabel(formState.entryDate, t, dateLocale)}
                  </Text>
                  <Icon
                    name="chevron-down"
                    size={14}
                    color={accentPrimary}
                    style={{ marginLeft: 2 }}
                  />
                </TouchableOpacity>
              ) : entryDate ? (
                <Text className="text-sm text-text-muted">
                  {formatDate(entryDate, dateLocale)}
                </Text>
              ) : null}
            </View>
          </View>
        </View>

        {!isEditing && <ProgramWorkoutBadge entryId={session.id} />}
        {!isEditing && (
          <FitnessTestBadge entryId={session.id} unit={distanceUnit} />
        )}

        {/* Stats grid */}
        {renderStatsGrid()}

        {!isEditing &&
          canLinkSynced &&
          linkToOtherSource &&
          !session.calorie_link_resolution && (
            <TouchableOpacity
              className="bg-surface rounded-xl px-4 py-3 mt-4 shadow-sm flex-row items-center"
              onPress={() =>
                navigation.navigate('WorkoutAdd', {
                  date: normalizedDate,
                  addToSynced: { entryId: session.id, name },
                })
              }
              activeOpacity={0.7}
              accessibilityRole="button"
              testID="add-exercises-to-synced"
            >
              <Icon name="add" size={16} color={accentPrimary} />
              <Text className="flex-1 ml-2 text-base text-text-primary">
                {t('calorieLink.addExercises', {
                  defaultValue: 'Add exercises',
                })}
              </Text>
              <Icon name="chevron-forward" size={16} color={textMuted} />
            </TouchableOpacity>
          )}

        {!isEditing && canLinkSynced && (
          <TouchableOpacity
            className="bg-surface rounded-xl px-4 py-3 mt-4 shadow-sm flex-row items-center"
            onPress={() => linkSheetRef.current?.present()}
            activeOpacity={0.7}
            accessibilityRole="button"
            testID="link-synced-workout"
          >
            <Icon name="link" size={16} color={accentPrimary} />
            <Text className="flex-1 ml-2 text-base text-text-primary">
              {session.calorie_link_resolution
                ? t('calorieLink.linked', {
                    defaultValue: 'Linked to a synced workout',
                  })
                : linkToOtherSource
                  ? t('calorieLink.actionSynced', {
                      defaultValue:
                        'Link to the same workout from another source',
                    })
                  : t('calorieLink.action', {
                      defaultValue: 'Link a synced workout',
                    })}
            </Text>
            <Icon name="chevron-forward" size={16} color={textMuted} />
          </TouchableOpacity>
        )}

        {!isEditing &&
          (isCardioModality(modality) || isRide || modality === 'duration') &&
          linkedBikeQuery.isError && (
            // Without the entry read the linked bike is unknown, so show no
            // picker rather than a shoe picker for a ride that has a bike.
            <View className="mt-4 bg-surface rounded-xl p-4 shadow-sm">
              <Text className="text-sm text-text-secondary mb-3">
                {t('bikes.activityLoadFailed', {
                  defaultValue: 'Could not load this activity.',
                })}
              </Text>
              <Button
                variant="ghost"
                onPress={() => void linkedBikeQuery.refetch()}
              >
                {t('common.retry', { defaultValue: 'Retry' })}
              </Button>
            </View>
          )}

        {!isEditing &&
          (isCardioModality(modality) || isRide) &&
          !linkedBikeQuery.isLoading &&
          !linkedBikeQuery.isError && (
            <View className="mt-4">
              {isRide ? (
                <>
                  <BikePickerCard exerciseEntryId={session.id} />
                  {/* Only to change or clear a shoe the ride already has. */}
                  {hadShoe || linkedBikeQuery.data?.shoe_id ? (
                    <ShoePickerCard exerciseEntryId={session.id} />
                  ) : null}
                </>
              ) : (
                <ShoePickerCard exerciseEntryId={session.id} />
              )}
            </View>
          )}

        {!isEditing && isCardioModality(modality) && isRun && (
          <Vo2EstimateCard
            exerciseEntryId={session.id}
            excluded={session.exclude_from_vo2_estimate === true}
            onChanged={(excluded) => {
              // Merge into the latest session so an edit saved while this was
              // pending keeps its fields; only the flag changes.
              const updatedSession = {
                ...latestSessionRef.current,
                exclude_from_vo2_estimate: excluded,
              };
              latestSessionRef.current = updatedSession;
              syncExerciseSessionInCache(queryClient, updatedSession);
              setSession(updatedSession);
            }}
          />
        )}

        {/* Sets section */}
        {isEditing ? (
          !cardioEffort && (draftSets.length > 0 || hasSets) ? (
            <View className="py-4">
              <Text className="text-sm font-medium text-text-secondary mb-2">
                {t('activityDetail.labels.sets', { defaultValue: 'Sets' })}
              </Text>
              <EditableSetList
                exerciseClientId={SET_CLIENT_ID_PREFIX}
                sets={draftSets}
                activeSetKey={activeSetKey}
                activeSetField={activeSetField}
                modality={modality}
                weightUnit={weightUnit}
                distanceUnitLabel={setDistanceUnitLabel(distanceUnit, modality)}
                onActivateSet={activateSet}
                onDeactivateSet={deactivateSet}
                onUpdateSetField={updateDraftSetField}
                onRemoveSet={removeDraftSet}
                onAddSet={addDraftSet}
              />
            </View>
          ) : null
        ) : hasSets ? (
          <>
            <View className="py-4">
              <Text className="text-sm font-medium text-text-secondary mb-2">
                {t('activityDetail.labels.sets', { defaultValue: 'Sets' })}
              </Text>
              <View className="flex-row py-1 mb-1">
                <Text className="text-xs font-semibold text-text-muted w-10 text-center">
                  {t('activityDetail.labels.set', { defaultValue: 'Set' })}
                </Text>
                {durationLike ? (
                  <Text className="text-xs font-semibold text-text-muted flex-1 text-center">
                    {t('activityDetail.labels.secondsShort', {
                      defaultValue: 'Sec',
                    })}
                  </Text>
                ) : (
                  <>
                    {modality !== 'reps_only' && (
                      <Text className="text-xs font-semibold text-text-muted flex-1 text-center">
                        {t('activityDetail.labels.weight', {
                          defaultValue: 'Weight',
                        })}
                      </Text>
                    )}
                    <Text className="text-xs font-semibold text-text-muted flex-1 text-center">
                      {isWeightDurationModality(modality)
                        ? t('activityDetail.labels.secondsShort', {
                            defaultValue: 'Sec',
                          })
                        : isWeightDistanceModality(modality)
                          ? setDistanceUnitLabel(distanceUnit, modality)
                          : t('activityDetail.labels.reps', {
                              defaultValue: 'Reps',
                            })}
                    </Text>
                  </>
                )}
              </View>
              {session.sets.map((set) => {
                const displayWeight =
                  set.weight != null
                    ? `${parseFloat(weightFromKg(set.weight, weightUnit).toFixed(1))} ${weightUnit}`
                    : '-';
                const displayReps = set.reps != null ? String(set.reps) : '-';
                const seconds = effectiveSetDurationSec(set, modality);
                const displayDuration = seconds != null ? String(seconds) : '-';
                const displaySecond = isWeightDurationModality(modality)
                  ? displayDuration
                  : isWeightDistanceModality(modality)
                    ? set.distance != null
                      ? String(
                          parseFloat(
                            setDistanceFromKm(
                              set.distance,
                              distanceUnit,
                              modality
                            ).toFixed(1)
                          )
                        )
                      : '-'
                    : displayReps;
                return (
                  <View key={set.id} className="flex-row py-1.5">
                    <Text className="text-sm text-text-muted w-10 text-center">
                      {set.set_number}
                    </Text>
                    {durationLike ? (
                      <Text className="text-sm text-text-primary flex-1 text-center">
                        {displayDuration}
                      </Text>
                    ) : (
                      <>
                        {modality !== 'reps_only' && (
                          <Text className="text-sm text-text-primary flex-1 text-center">
                            {displayWeight}
                          </Text>
                        )}
                        <Text className="text-sm text-text-primary flex-1 text-center">
                          {displaySecond}
                        </Text>
                      </>
                    )}
                  </View>
                );
              })}
            </View>
          </>
        ) : null}

        {/* Notes of a synced workout: the rest of the entry is read-only,
            but the person can still write their own note, which later syncs
            keep (#3467). */}
        {!canEditSource ? (
          <WorkoutNotesCard
            exerciseEntryId={session.id}
            entryDate={entryDate}
            notes={session.notes}
            synced
            onSaved={(notes) => {
              const next = { ...latestSessionRef.current, notes };
              setSession(next);
              syncExerciseSessionInCache(queryClient, next);
            }}
          />
        ) : null}

        {/* Notes section */}
        {canEditSource && (isEditing || session.notes) && (
          <>
            <View className="py-4">
              <Text className="text-sm font-medium text-text-secondary mb-2">
                {t('activityDetail.labels.notes', { defaultValue: 'Notes' })}
              </Text>
              {isEditing ? (
                activeField === 'notes' ? (
                  <FormInput
                    value={formState.notes}
                    onChangeText={setNotes}
                    onBlur={() => setActiveField(null)}
                    placeholder={t('activityDetail.placeholders.notes', {
                      defaultValue: 'Add notes...',
                    })}
                    multiline
                    autoFocus
                    style={{ minHeight: 60 }}
                  />
                ) : (
                  <TouchableOpacity
                    onPress={() => setActiveField('notes')}
                    activeOpacity={0.6}
                  >
                    <Text className="text-sm text-text-primary">
                      {formState.notes ||
                        t('activityDetail.placeholders.notes', {
                          defaultValue: 'Add notes...',
                        })}
                    </Text>
                  </TouchableOpacity>
                )
              ) : (
                <Text className="text-sm text-text-primary">
                  {session.notes}
                </Text>
              )}
            </View>
          </>
        )}

        {!isEditing && (
          <ShareToSocialRow
            kind="exercise"
            id={session.id}
            label={session.name ?? session.exercise_snapshot?.name ?? ''}
          />
        )}

        {/* Delete */}
        {isEditing && (
          <FadeView>
            <Button
              variant="destructive"
              onPress={() => deleteActivity.confirmAndDelete()}
              disabled={isDeleting}
              className="mt-4"
            >
              {isDeleting
                ? t('common.deleting', { defaultValue: 'Deleting...' })
                : t('workout.deleteActivity', {
                    defaultValue: 'Delete Activity',
                  })}
            </Button>
          </FadeView>
        )}
      </KeyboardAwareScrollView>

      <CalendarSheet
        ref={calendarSheetRef}
        selectedDate={isEditing ? formState.entryDate : normalizedDate}
        onSelectDate={setDate}
      />

      {canLinkSynced && (
        <LinkSyncedWorkoutSheet
          ref={linkSheetRef}
          entryId={session.id}
          entryDate={normalizedDate}
          onLinkChange={(resolution, applied, role) =>
            setSession((current) => ({
              ...current,
              calorie_link_resolution: resolution,
              calorie_link_role: role,
              calories_applied: applied[current.id] ?? null,
            }))
          }
        />
      )}
    </View>
  );
};

export default ActivityDetailScreen;
