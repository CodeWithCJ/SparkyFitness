import { serverMayBeDown } from '../utils/serverErrors';
import ShareRow from '../components/share/ShareRow';
import { workoutShareText } from '../utils/workoutShareText';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, TouchableOpacity, Share } from 'react-native';
import { getFormCheckLabel, getFormViewLabel } from '../utils/formFeedbackCopy';
import { useFocusEffect } from '@react-navigation/native';
import { isServerKnownUnreachable } from '../offline/connection';
import { accountGeneration } from '../offline/accountGeneration';
import { getActiveServerConfig, type ServerConfig } from '../services/storage';
import { queueAfterConnectionFailure } from '../offline/queueAfterFailure';
import { queueWorkoutUpdate } from '../offline/workoutHandOver';
import { useQueryClient } from '@tanstack/react-query';
import Animated, { LinearTransition } from 'react-native-reanimated';
import FadeView from '../components/FadeView';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import Icon, { type IconName } from '../components/Icon';
import FormInput from '../components/FormInput';
import Button from '../components/ui/Button';
import WorkoutFormExerciseList, {
  type WorkoutFormExerciseListHandle,
} from '../components/WorkoutFormExerciseList';
import {
  SET_ACCESSORY_BAR_HEIGHT,
  useSetEditAccessoryBar,
} from '../components/SetRowChrome';
import ActiveWorkoutExerciseCard from '../components/ActiveWorkoutExerciseCard';
import ActionSheet, {
  type ActionSheetItem,
  type ActionSheetRef,
} from '../components/ActionSheet';
import { MetricColumnMenu } from '../components/WorkoutMenus';
import { type AnchorRect } from '../components/AnchoredMenu';
import {
  getSourceLabel,
  getWorkoutSummary,
  getExerciseVolumeKg,
  hasBodyweightExercise,
  isWarmupSetType,
  formatVolume,
  canReorderDraftExercises,
  exerciseFromSnapshot,
  parseSetWeight,
  summarizeWorkoutEffort,
  summarizeWorkoutHeartRate,
  getWorkoutSessionStatusLabel,
  normalizeWeightUnit,
} from '../utils/workoutSession';
import { formatLocalizedNumber } from '../localization';
import {
  useDeleteWorkout,
  useUpdateWorkout,
} from '../hooks/useExerciseMutations';
import {
  promptForActiveWorkoutConflict,
  armWatchForActiveSession,
} from '../hooks/useStartLiveWorkout';
import { getWorkout, updateWorkout } from '../services/api/exerciseApi';
import { ApiError } from '../services/api/errors';
import { invalidateExerciseCache } from '../hooks/invalidateExerciseCache';

import { usePreferences } from '../hooks/usePreferences';
import { useExerciseImageSource } from '../hooks/useExerciseImageSource';
import { useSelectedExercise } from '../hooks/useSelectedExercise';
import {
  useWorkoutForm,
  getWorkoutDraftSubmission,
} from '../hooks/useWorkoutForm';
import { useExerciseSetEditing } from '../hooks/useExerciseSetEditing';
import LinkSyncedWorkoutSheet, {
  type LinkSyncedWorkoutSheetRef,
} from '../components/LinkSyncedWorkoutSheet';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import { normalizeDate, formatDate, formatDateLabel } from '../utils/dateUtils';
import { parseDecimalInput } from '../utils/numericInput';
import { heartRateSourcesLabel } from '../utils/heartRateSourceLabel';
import { useBodyWeightKg } from '../hooks/useBodyWeightKg';
import { weightFromKg } from '../utils/unitConversions';
import Toast from 'react-native-toast-message';
import { addLog } from '../services/LogService';
import { extractActivitySummary } from '../utils/activityDetails';
import {
  activeWorkoutRunKey,
  seedCompletionFromSession,
  useActiveWorkoutStore,
} from '../stores/activeWorkoutStore';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import {
  ensureNotificationPermission,
  maybePromptForExactAlarmPermission,
} from '../services/notifications';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import {
  useScreenHeader,
  SAVE_LABEL,
  SAVING_LABEL,
  type HeaderItem,
} from '../hooks/useScreenHeader';
import { useSupersetBorders } from '../components/ActiveWorkoutRail';
import type { RootStackScreenProps } from '../types/navigation';
import type {
  PresetSessionResponse,
  UpdatePresetSessionRequest,
} from '@workspace/shared';
import {
  canEditGroupedWorkout,
  entryCaloriesCounted,
  canOpenWorkoutLink,
  FORM_CHECK_DETAIL_TYPE,
  FORM_CHECK_PROVIDER_NAME,
  formCheckDetailDataSchema,
  isLoggedWorkoutSource,
  isBodyweightModality,
  measuredRestSeconds,
  resolveExerciseModality,
  setVolumeKg,
} from '@workspace/shared';
import { buildExerciseReplaceContext } from '../utils/exerciseReplace';
import WorkoutFeedbackCard from '../components/WorkoutFeedbackCard';
import HeartRateZones from '../components/exerciseStats/HeartRateZones';
import { useWorkoutHeartRateZones } from '../hooks/useWorkoutHeartRateZones';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { formatEnergy, formatEnergyNumber } from '../utils/energyUnit';

/**
 * Derived lifecycle status of a session (#1995 phase 1), as a badge color and
 * English fallback label. The server derives the status from set completion
 * plus finished_at; see deriveWorkoutSessionStatus in @workspace/shared.
 */
const SESSION_STATUS_COLORS: Record<string, string> = {
  planned: '#64748B',
  in_progress: '#2563EB',
  partial: '#D97706',
  completed: '#059669',
};

type Props = RootStackScreenProps<'WorkoutDetail'>;

const WorkoutDetailScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t, i18n: translationI18n } = useTranslation();
  const energyUnit = useEnergyUnit();
  const dateLocale = translationI18n.language.startsWith('pl')
    ? 'pl-PL'
    : 'en-US';
  const [session, setSession] = useState(route.params.session);
  const [sessionAccount] = useState(accountGeneration);
  // Time in each zone across the whole workout, from the zones the watch
  // stored per exercise. Null for a workout logged without one.
  const heartRateZones = useWorkoutHeartRateZones(session.exercises);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { preferences } = usePreferences();
  const weightUnit = normalizeWeightUnit(preferences?.default_weight_unit);
  const distanceUnit =
    (preferences?.default_distance_unit as 'km' | 'miles') ?? 'km';

  const calendarSheetRef = useRef<CalendarSheetRef>(null);
  const linkSheetRef = useRef<LinkSyncedWorkoutSheetRef>(null);
  const exerciseListRef = useRef<WorkoutFormExerciseListHandle>(null);

  const [accentPrimary, heartRateColor, activeEnergyColor, textMuted] =
    useCSSVariable([
      '--color-accent-primary',
      '--color-heart-rate',
      '--color-active-energy',
      '--color-text-muted',
    ]) as [string, string, string, string];
  const usesNativeHeader = useNativeIOSHeadersActive();

  // Superset display (view mode only): grouped members get a flat left rail
  // in a per-group palette color, matching the active-workout screen.
  const { borders: supersetBorders } = useSupersetBorders(session.exercises);

  const { getImageSource } = useExerciseImageSource();
  const [expandedSections, setExpandedSections] = useState<
    Record<string, boolean>
  >({});

  // Last-saved server state: a live session's just-tapped checkmarks appear
  // here only after the autosave lands (the focus refresh below swaps in the
  // store's session snapshot).
  const completedSetIds = useMemo(
    () => seedCompletionFromSession(session),
    [session]
  );

  // Metric column is shared with the active-workout screen; changing it on
  // either screen changes both (intended).
  const metricColumn = useAppPreferencesStore(
    (s) => s.activeWorkoutMetricColumn
  );
  const [metricMenu, setMetricMenu] = useState<{
    anchor: AnchorRect;
    clampedToRpe: boolean;
  } | null>(null);
  const handlePressMetricHeader = useCallback(
    (anchor: AnchorRect, clampedToRpe: boolean) => {
      setMetricMenu({ anchor, clampedToRpe });
    },
    []
  );

  // Active workout state (narrow selector to avoid re-rendering on unrelated
  // changes). The Diary routes the live session to ActiveWorkout instead of
  // here, but this gate still hides Start actions if the screen is reached
  // for the live session some other way.
  const activeSessionId = useActiveWorkoutStore((s) => s.sessionId);
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const isWorkoutActive = activeSessionId === session.id;

  const toggleSection = useCallback((key: string) => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const sourceLabel = getSourceLabel(session.source);
  const canEdit = canEditGroupedWorkout(session.source);
  // Linking works on the whole session, including stable Hevy imports.
  const linkEntryId =
    session.exercises.length > 0 && canOpenWorkoutLink(session.exercises[0])
      ? session.exercises[0].id
      : null;
  const isLinked = session.exercises.some((ex) => !!ex.calorie_link_resolution);
  const entryDate = session.entry_date ?? '';
  const normalizedDate = normalizeDate(entryDate);

  const { name } = getWorkoutSummary(session, t);

  const deleteWorkout = useDeleteWorkout({
    sessionId: session.id,
    entryDate: normalizedDate,
    onSuccess: () => {
      // If the user just deleted the workout that the HUD is pointing at,
      // clear the active state so the bar doesn't keep referencing a session
      // that no longer exists on the server.
      if (useActiveWorkoutStore.getState().sessionId === session.id) {
        useActiveWorkoutStore.getState().clearWorkout({ discarded: true });
      }
      navigation.goBack();
    },
  });

  const isDeleting = deleteWorkout.isPending;

  const {
    updateSession,
    isPending: isSaving,
    invalidateCache: invalidateSessionCache,
  } = useUpdateWorkout({ quietWhenServerAway: true });
  const [isEditing, setIsEditing] = useState(false);
  const [editNotes, setEditNotes] = useState('');

  // Reuse the workout form hook for exercise/set editing
  const {
    state: formState,
    addExercise,
    removeExercise,
    replaceExercise,
    clearExerciseCompletions,
    addSet,
    addWarmupSets,
    removeSet,
    updateSetField,
    switchExerciseUnit,
    updateSetMeta,
    setExerciseRest,
    setExerciseCalories,
    setExerciseNotes,
    supersetWith,
    ungroupExercise,
    reorderExercises,
    setName: setFormName,
    setDate: setFormDate,
    populate,
    exercisesModifiedRef,
  } = useWorkoutForm({ isEditMode: true, skipDraftLoad: true });
  const bodyWeightKg = useBodyWeightKg(
    isEditing
      ? normalizeDate(formState.entryDate) || null
      : normalizedDate || null,
    isEditing
      ? formState.exercises.some((exercise) =>
          isBodyweightModality(
            resolveExerciseModality(
              exercise.exerciseModality,
              exercise.exerciseCategory
            )
          )
        )
      : hasBodyweightExercise(session.exercises)
  );
  const submission = useMemo(
    () => getWorkoutDraftSubmission(formState, weightUnit, distanceUnit),
    [formState, weightUnit, distanceUnit]
  );
  const hasEditedExercisesWithSets = submission.canSave;

  const [eligibleIds, setEligibleIds] = useState<Set<string>>(() => new Set());

  const wrappedAddExercise = useCallback(
    (exercise: Parameters<typeof addExercise>[0]) => {
      const result = addExercise(exercise);
      setEligibleIds((prev) => {
        const next = new Set(prev);
        next.add(result.exerciseClientId);
        return next;
      });
      return result;
    },
    [addExercise]
  );

  // A replaced exercise is effectively freshly added: mark it prefill-eligible
  // so its empty set seeds from the new exercise's history.
  const wrappedReplaceExercise = useCallback(
    (clientId: string, exercise: Parameters<typeof replaceExercise>[1]) => {
      const result = replaceExercise(clientId, exercise);
      setEligibleIds((prev) => {
        const next = new Set(prev);
        next.add(clientId);
        return next;
      });
      return result;
    },
    [replaceExercise]
  );

  const {
    activeSetKey,
    activeSetField,
    handleAddExercise,
    handleRemoveExercise,
    handleAddSet,
    activateSet,
    deactivateSet,
    setReplaceTarget,
  } = useExerciseSetEditing({
    addExercise: wrappedAddExercise,
    removeExercise,
    addSet,
    replaceExercise: wrappedReplaceExercise,
  });

  // Sticky Done/Next bar for the focused set cell (edit mode), on both
  // platforms.
  const { onRegisterAccessoryHandle, accessoryBar } = useSetEditAccessoryBar({
    activeSetKey,
    activeSetField,
    onDeactivateSet: deactivateSet,
  });

  const isEligibleForPrefill = useCallback(
    (clientId: string) => eligibleIds.has(clientId),
    [eligibleIds]
  );

  const startEditing = useCallback(() => {
    populate(session, weightUnit, distanceUnit);
    setEditNotes(session.notes ?? '');
    setEligibleIds(new Set());
    setIsEditing(true);
  }, [populate, session, weightUnit, distanceUnit]);

  const cancelEditing = useCallback(() => {
    setIsEditing(false);
    setEditNotes('');
    deactivateSet();
  }, [deactivateSet]);

  useSelectedExercise(route.params, handleAddExercise);

  // Reconcile store step IDs whenever the local session object changes
  // (e.g., after a save round-trip that may have renumbered sets).
  useEffect(() => {
    if (useActiveWorkoutStore.getState().sessionId === session.id) {
      useActiveWorkoutStore.getState().reconcileWithSession(session);
    }
  }, [session]);

  // Reverse direction: while this session is the live workout, the store's
  // snapshot is the source of truth (the active-workout screen autosaves it,
  // and a recreate save replaces every exercise/set id). Refresh the local
  // copy on focus; otherwise edit-saves built from the stale
  // route.params.session would send dead ids and 400.
  useFocusEffect(
    useCallback(() => {
      const store = useActiveWorkoutStore.getState();
      if (
        store.sessionId === session.id &&
        store.session != null &&
        store.session !== session
      ) {
        setSession(store.session);
      }
    }, [session])
  );

  const startInFlightRef = useRef(false);

  // Identifies the live run a start was authorized against, so a lookup that
  // resolves after another workout became live cannot replace that run.
  const liveRunIdentity = useCallback(() => {
    const state = useActiveWorkoutStore.getState();
    return `${state.sessionId ?? ''}|${String(activeWorkoutRunKey(state) ?? '')}`;
  }, []);

  const getStartServerConfig =
    useCallback(async (): Promise<ServerConfig | null> => {
      let serverConfig: ServerConfig | null;
      try {
        serverConfig = await getActiveServerConfig();
      } catch {
        Toast.show({
          type: 'error',
          text1: t('exerciseMutations.errors.saveWorkout', {
            defaultValue: 'Failed to save workout',
          }),
          text2: t('common.tryAgain', {
            defaultValue: 'Please try again.',
          }),
        });
        return null;
      }
      if (serverConfig == null) {
        Toast.show({
          type: 'error',
          text1: t('liveWorkout.noServerTitle', {
            defaultValue: 'No Server Connected',
          }),
          text2: t('liveWorkout.noServerMessage', {
            defaultValue:
              'Configure your server connection in Settings to start a workout.',
          }),
        });
      }
      return serverConfig;
    }, [t]);

  // Seed the store from this saved session and enter the live screen. `atSetId`
  // starts the cursor on a specific set (the "Start workout here" long-press).
  const enterLiveWorkout = useCallback(
    async (atSetId?: string) => {
      if (startInFlightRef.current) return;
      startInFlightRef.current = true;
      const authorizedRun = liveRunIdentity();
      try {
        const serverConfig = await getStartServerConfig();
        if (sessionAccount !== accountGeneration()) {
          startInFlightRef.current = false;
          return;
        }
        if (liveRunIdentity() !== authorizedRun) {
          startInFlightRef.current = false;
          return;
        }
        if (serverConfig == null) {
          startInFlightRef.current = false;
          return;
        }
        // Chained so the exact-alarm prompt never stacks on top of the OS
        // notification-permission dialog.
        void ensureNotificationPermission().then(() =>
          maybePromptForExactAlarmPermission()
        );
        const store = useActiveWorkoutStore.getState();
        if (atSetId != null)
          store.startWorkoutAtSet(session, atSetId, serverConfig.id);
        else
          store.startWorkout(session, {
            sourceServerConfigId: serverConfig.id,
          });
        armWatchForActiveSession(t);
        navigation.replace('ActiveWorkout');
        startInFlightRef.current = false;
      } catch (error) {
        startInFlightRef.current = false;
        throw error;
      }
    },
    [
      getStartServerConfig,
      liveRunIdentity,
      session,
      sessionAccount,
      navigation,
      t,
    ]
  );

  // Start this workout, first resolving any other in-progress session through
  // the shared conflict prompt (go to it, or clear it and start this one). The
  // Start button and "Start workout here" long-press are both gated on
  // !isWorkoutActive, so a non-null sessionId here means a *different* workout.
  const beginWorkout = useCallback(
    (atSetId?: string) => {
      const prompted = promptForActiveWorkoutConflict(
        queryClient,
        {
          onGoToWorkout: () => navigation.navigate('ActiveWorkout'),
          onClearAndStart: () => void enterLiveWorkout(atSetId),
        },
        t
      );
      if (prompted) return;
      void enterLiveWorkout(atSetId);
    },
    [queryClient, navigation, enterLiveWorkout, t]
  );

  const handleStartWorkout = () => beginWorkout();

  // #1995 phase 1: partial (or never-finished live) sessions resume in
  // place. The Start button becomes Resume and reopens the session
  // server-side (finished_at null, guarded by the revision this screen last
  // saw) before seeding the live store, so the status flips back to in
  // progress on every device.
  const [isResumingWorkout, setIsResumingWorkout] = useState(false);
  const isResumableSession =
    session.status === 'partial' || session.status === 'in_progress';

  const resumeWorkout = useCallback(async () => {
    if (isResumingWorkout) return;
    setIsResumingWorkout(true);
    const authorizedRun = liveRunIdentity();
    try {
      const serverConfig = await getStartServerConfig();
      if (sessionAccount !== accountGeneration()) return;
      if (liveRunIdentity() !== authorizedRun) return;
      if (serverConfig == null) return;
      try {
        const reopened = await updateWorkout(
          session.id,
          {
            finished_at: null,
            ...(session.revision != null
              ? { revision: Number(session.revision) }
              : {}),
          },
          serverConfig
        );
        if (sessionAccount !== accountGeneration()) return;
        if (liveRunIdentity() !== authorizedRun) return;
        const resumedEntryDate = reopened.entry_date ?? session.entry_date;
        if (resumedEntryDate != null) {
          invalidateExerciseCache(queryClient, normalizeDate(resumedEntryDate));
        }
        void ensureNotificationPermission().then(() =>
          maybePromptForExactAlarmPermission()
        );
        const store = useActiveWorkoutStore.getState();
        store.startWorkout(reopened, {
          sourceServerConfigId: serverConfig.id,
        });
        armWatchForActiveSession(t);
        navigation.replace('ActiveWorkout');
      } catch (error) {
        if (sessionAccount !== accountGeneration()) return;
        if (liveRunIdentity() !== authorizedRun) return;
        if (serverMayBeDown(error)) {
          // No server (#1983): resume on this phone. Reopening is skipped; the
          // first save once the server is back presents the revision this
          // screen saw, so a change made elsewhere meanwhile is noticed, and
          // finishing stamps the session finished again.
          const store = useActiveWorkoutStore.getState();
          store.startWorkout(session, {
            sourceServerConfigId: serverConfig.id,
          });
          if (session.revision != null) {
            useActiveWorkoutStore.setState({
              offlineBaseRevision: Number(session.revision),
            });
          }
          armWatchForActiveSession(t);
          Toast.show({
            type: 'info',
            text1: t('offline.startedTitle', {
              defaultValue: 'Started offline',
            }),
            text2: t('offline.startedMessage', {
              defaultValue:
                'This workout is kept on this phone and uploads when your server can be reached.',
            }),
          });
          navigation.replace('ActiveWorkout');
          return;
        }
        if (error instanceof ApiError && error.statusCode === 409) {
          // Retrying with the same revision would fail again: pull the
          // server's current session into this screen so the next Resume
          // presents the fresh revision.
          try {
            const fresh = await getWorkout(session.id);
            setSession(fresh);
            const freshEntryDate = fresh.entry_date ?? session.entry_date;
            if (freshEntryDate != null) {
              invalidateExerciseCache(
                queryClient,
                normalizeDate(freshEntryDate)
              );
            }
          } catch {
            // Best-effort refresh; the toast below still tells the user.
          }
          Toast.show({
            type: 'error',
            text1: t('workout.resumeConflictTitle', {
              defaultValue: 'Workout changed elsewhere',
            }),
            text2: t('workout.resumeConflictMessage', {
              defaultValue:
                'This workout was updated on another device or tab. Reload it and try again.',
            }),
          });
        } else {
          Toast.show({
            type: 'error',
            text1: t('workout.resumeFailedTitle', {
              defaultValue: 'Could not resume workout',
            }),
            text2: t('workout.resumeFailedMessage', {
              defaultValue: 'Please try again.',
            }),
          });
        }
      }
    } finally {
      setIsResumingWorkout(false);
    }
  }, [
    getStartServerConfig,
    isResumingWorkout,
    liveRunIdentity,
    navigation,
    queryClient,
    session,
    sessionAccount,
    t,
  ]);

  const beginResumeWorkout = useCallback(() => {
    const prompted = promptForActiveWorkoutConflict(
      queryClient,
      {
        onGoToWorkout: () => navigation.navigate('ActiveWorkout'),
        onClearAndStart: () => void resumeWorkout(),
      },
      t
    );
    if (prompted) return;
    void resumeWorkout();
  }, [queryClient, navigation, resumeWorkout, t]);

  // Long-pressing a set opens a menu-style bottom sheet (same ActionSheet the
  // live/edit exercise ⋮ menus use). Gated on canEdit like the Start button:
  // sessions that are not editable (external/unknown sources) can be neither
  // edited nor run live — a live workout autosaves via the nested-exercise
  // update, which the server rejects (409) for them.
  const setMenuSheetRef = useRef<ActionSheetRef>(null);
  const [setMenuTargetId, setSetMenuTargetId] = useState<string | null>(null);
  const handleLongPressSet = useCallback(
    (setId: string) => {
      if (!canEdit) return;
      setSetMenuTargetId(setId);
      setMenuSheetRef.current?.present();
    },
    [canEdit]
  );

  const startHereAtMenuTarget = useCallback(() => {
    if (setMenuTargetId != null) beginWorkout(setMenuTargetId);
  }, [beginWorkout, setMenuTargetId]);

  const setMenuItems = useMemo<ActionSheetItem[]>(() => {
    if (setMenuTargetId == null) return [];
    return [
      {
        key: 'edit',
        label: t('common.edit', { defaultValue: 'Edit' }),
        onPress: startEditing,
      },
      ...(isWorkoutActive
        ? []
        : [
            {
              key: 'start-here',
              label: t('workoutDetail.actions.startHere', {
                defaultValue: 'Start workout here',
              }),
              onPress: startHereAtMenuTarget,
            },
          ]),
    ];
  }, [
    setMenuTargetId,
    isWorkoutActive,
    startEditing,
    startHereAtMenuTarget,
    t,
  ]);

  // "Save as preset": review-and-save through the preset create form,
  // prefilled from this session. Not gated on canEdit — templating a synced
  // workout (e.g. a Garmin strength import) only reads the session.
  const handleSaveAsPreset = useCallback(() => {
    navigation.navigate('WorkoutPresetForm', {
      mode: 'create-preset',
      sourceSession: session,
    });
  }, [navigation, session]);

  const openExerciseSearch = () => {
    // Plain Add: drop any pending replace target so a cancelled replace can't
    // misroute this add.
    setReplaceTarget(null);
    navigation.navigate('ExerciseSearch', { returnKey: route.key });
  };

  // ⋮ "Replace exercise": the next ExerciseSearch return swaps this entry in
  // place instead of appending.
  const handleReplaceExercise = useCallback(
    (clientId: string) => {
      setReplaceTarget(clientId);
      navigation.navigate('ExerciseSearch', {
        returnKey: route.key,
        replaceFor: buildExerciseReplaceContext(
          formState.exercises.find((e) => e.clientId === clientId),
          formState.exercises
        ),
      });
    },
    [setReplaceTarget, navigation, route.key, formState.exercises]
  );

  // Tap an exercise thumbnail → its library detail. Session entries carry a
  // full snapshot, so the detail screen opens with muscles/equipment already
  // populated (and still hydrates by id).
  const handleViewExercise = useCallback(
    (entryId: string) => {
      const entry = session.exercises.find((e) => e.id === entryId);
      if (!entry) return;
      navigation.navigate('ExerciseDetail', {
        item: exerciseFromSnapshot(
          entry.exercise_snapshot,
          entry.exercise_id,
          t
        ),
        hideWorkoutActions: true,
      });
    },
    [session, navigation, t]
  );

  // --- Save ---

  const handleSave = useCallback(async () => {
    const editedDate = submission.entryDate;
    const dateChanged = editedDate !== normalizedDate;

    try {
      if (exercisesModifiedRef.current && !submission.canSave) {
        Toast.show({
          type: 'error',
          text1: t('workoutDetail.errors.needsExercise', {
            defaultValue: 'Workout needs an exercise',
          }),
          text2: t('workoutDetail.errors.addExerciseOrDelete', {
            defaultValue:
              'Add at least one exercise with a set or delete the workout.',
          }),
        });
        return;
      }
      const payload: UpdatePresetSessionRequest = {
        name: submission.name,
        entry_date: editedDate,
        notes: editNotes || null,
        ...(exercisesModifiedRef.current && submission.canSave
          ? {
              exercises: submission.payloadExercises,
            }
          : {}),
      };
      // No server (#1983): the change stays on this phone and uploads later,
      // presenting the revision this screen saw so a change made elsewhere is
      // noticed. The Diary then shows the workout with its change waiting.
      const revision =
        session.revision != null ? Number(session.revision) : null;
      const queueEdit = () =>
        queueWorkoutUpdate(session.id, payload, revision, editedDate);
      let savedOffline = false;
      let updatedSession: PresetSessionResponse | null = null;
      if (isServerKnownUnreachable()) {
        savedOffline = await queueEdit();
      }
      if (!savedOffline) {
        try {
          updatedSession = await updateSession({ id: session.id, payload });
        } catch (error) {
          if (!(await queueAfterConnectionFailure(error, queueEdit))) {
            throw error;
          }
          savedOffline = true;
        }
      }
      if (savedOffline || updatedSession == null) {
        Toast.show({
          type: 'info',
          text1: t('workoutAdd.savedOfflineTitle', {
            defaultValue: 'Saved on this phone',
          }),
          text2: t('workoutAdd.savedOfflineMessage', {
            defaultValue: 'It uploads when your server can be reached.',
          }),
        });
        setIsEditing(false);
        setEditNotes('');
        deactivateSet();
        navigation.goBack();
        return;
      }
      invalidateSessionCache(editedDate);
      if (dateChanged) invalidateSessionCache(normalizedDate);
      setSession(updatedSession);
      setIsEditing(false);
      setEditNotes('');
      deactivateSet();
    } catch (error) {
      addLog(`Failed to save workout: ${error}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('workoutDetail.errors.saveFailed', {
          defaultValue: 'Failed to save workout',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    }
  }, [
    submission,
    normalizedDate,
    editNotes,
    updateSession,
    session,
    invalidateSessionCache,
    deactivateSet,
    exercisesModifiedRef,
    navigation,
    t,
  ]);

  // --- Read-only render helpers ---

  // Rests are measured across the whole workout: the set after an exercise's
  // last one belongs to the next exercise.
  const workoutSets = session.exercises.flatMap((exercise) => exercise.sets);

  const renderViewExercises = () => (
    <View className="mt-4">
      {session.exercises.map((exercise) => {
        const isExpanded = !!expandedSections[exercise.id];
        const supersetBorder = supersetBorders.get(exercise.id) ?? null;
        const card = (
          <ActiveWorkoutExerciseCard
            exercise={exercise}
            mode="view"
            expanded={isExpanded}
            completedSetIds={completedSetIds}
            activeSetId={null}
            metricColumn={metricColumn}
            weightUnit={weightUnit}
            entryDate={normalizedDate || null}
            distanceUnit={distanceUnit}
            getImageSource={getImageSource}
            excludePresetEntryId={session.id}
            showRestChip={canEdit}
            measuredRests={exercise.sets.flatMap(
              (set) => measuredRestSeconds(set, workoutSets) ?? []
            )}
            onPressThumb={handleViewExercise}
            onToggleExpanded={toggleSection}
            onPressMetricHeader={handlePressMetricHeader}
            onLongPressSet={handleLongPressSet}
          />
        );
        return (
          <Animated.View
            key={exercise.id}
            layout={LinearTransition.duration(300)}
          >
            {supersetBorder ? (
              // Grouped members carry a flat 3px left rail. Interior rails
              // run the full wrapper height, meeting the next member's rail at
              // the divider so consecutive members read as one continuous line;
              // the run's last member stops ~8px short to end at the card
              // content rather than the divider.
              <View style={{ paddingLeft: 10 }}>
                <View
                  testID={`superset-rail-${exercise.id}`}
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    bottom: supersetBorder.isLast && isExpanded ? 8 : 0,
                    width: 3,
                    backgroundColor: supersetBorder.color,
                  }}
                />
                {card}
              </View>
            ) : (
              card
            )}
          </Animated.View>
        );
      })}
    </View>
  );

  // --- Other content render helpers ---

  const renderActivityDetails = () => {
    const details = session.activity_details;
    if (!details || details.length === 0) return null;

    const items = extractActivitySummary(details, t);
    if (items.length === 0) return null;

    return (
      <View className="bg-surface rounded-xl p-4 mt-4">
        <Text className="text-base font-semibold text-text-primary mb-2">
          {t('workoutDetail.labels.details', { defaultValue: 'Details' })}
        </Text>
        {items.map((item, i) => (
          <View
            key={`${item.label}-${i}`}
            className={`flex-row justify-between py-2 ${i < items.length - 1 ? 'border-b border-border-subtle' : ''}`}
          >
            <Text className="text-sm text-text-secondary">{item.label}</Text>
            <Text className="text-sm text-text-primary">{item.value}</Text>
          </View>
        ))}
      </View>
    );
  };

  const renderFormCheckDetails = () => {
    const details = session.activity_details;
    if (!details || details.length === 0) return null;
    const raw = details.find((d) => d.detail_type === FORM_CHECK_DETAIL_TYPE);
    if (!raw) return null;
    const parsed = formCheckDetailDataSchema.safeParse(raw.detail_data);
    if (!parsed.success || parsed.data.exercises.length === 0) return null;

    const removeFormDetails = async () => {
      if (isSaving) return;
      try {
        await updateSession({
          id: session.id,
          payload: {
            activity_details: [
              {
                provider_name: FORM_CHECK_PROVIDER_NAME,
                detail_type: FORM_CHECK_DETAIL_TYPE,
                detail_data: { version: 1, exercises: [] },
              },
            ],
            revision: session.revision,
          },
        });
      } catch {
        Toast.show({
          type: 'error',
          text1: t('repCounting.form.removeFailed', {
            defaultValue: 'Could not remove form details',
          }),
        });
      }
    };

    const visibleExercises = parsed.data.exercises
      .map((ex) => {
        const entry = session.exercises.find(
          (e) => e.id === ex.exercise_entry_id
        );
        if (!entry) return null;
        const validSets = ex.sets.filter((s) =>
          s.set_id != null
            ? entry.sets.some((es) => es.id === s.set_id)
            : entry.sets.some((es) => es.set_number === s.set_number)
        );
        if (validSets.length === 0) return null;
        return {
          ...ex,
          displayName: entry.exercise_snapshot?.name ?? ex.exercise,
          sets: validSets,
        };
      })
      .filter((ex): ex is NonNullable<typeof ex> => ex !== null);

    if (visibleExercises.length === 0) return null;

    return (
      <View className="bg-surface rounded-xl p-4 mt-4 gap-3">
        <View className="flex-row items-center justify-between">
          <Text className="text-base font-semibold text-text-primary">
            {t('repCounting.form.detailTitle', {
              defaultValue: 'Form check',
            })}
          </Text>
          <TouchableOpacity onPress={removeFormDetails} disabled={isSaving}>
            <Text className="text-xs text-text-danger-subtle font-medium">
              {t('repCounting.form.removeDetails', {
                defaultValue: 'Remove form details',
              })}
            </Text>
          </TouchableOpacity>
        </View>
        {visibleExercises.map((ex) => (
          <View key={`${ex.exercise_entry_id}-${ex.view}`} className="gap-1.5">
            <Text className="text-sm font-medium text-text-primary">
              {ex.displayName} ·{' '}
              {ex.view === 'diagonal'
                ? t('repCounting.view.diagonal', { defaultValue: 'Diagonal' })
                : getFormViewLabel(ex.view, t)}
            </Text>
            {ex.sets.map((s) => {
              const offSet = new Set(s.reps.flatMap((r) => r.off));
              return (
                <View
                  key={`${ex.exercise_entry_id}-${s.set_number}`}
                  className="bg-background rounded-lg px-3 py-2 flex-row justify-between items-center"
                >
                  <Text className="text-xs text-text-secondary">
                    {t('repCounting.form.detailSet', {
                      defaultValue: 'Set {{num}} ({{count}} reps)',
                      defaultValue_one: 'Set {{num}} ({{count}} rep)',
                      defaultValue_other: 'Set {{num}} ({{count}} reps)',
                      num: s.set_number,
                      count: s.reps.length,
                    })}
                  </Text>
                  <Text className="text-xs text-text-primary">
                    {offSet.size === 0
                      ? t('repCounting.form.detailClean', {
                          defaultValue: 'In range',
                        })
                      : Array.from(offSet)
                          .map((id) => getFormCheckLabel(id, t))
                          .join(', ')}
                  </Text>
                </View>
              );
            })}
          </View>
        ))}
      </View>
    );
  };

  // --- Summary card ---

  const renderSummaryCard = () => {
    const exercises = isEditing ? formState.exercises : session.exercises;
    const exerciseCount = exercises.length;
    const totalSets = exercises.reduce((sum, ex) => sum + ex.sets.length, 0);
    const totalVolume = isEditing
      ? formState.exercises.reduce(
          (sum, ex) =>
            ex.sets.reduce((s, set) => {
              if (isWarmupSetType(set.setType)) return s;
              const w = parseSetWeight(
                set.weight,
                resolveExerciseModality(
                  ex.exerciseModality,
                  ex.exerciseCategory
                )
              );
              const r = parseInt(set.reps, 10);
              if (isNaN(r)) return s;
              // Draft weights are in the display unit, so body weight is too.
              // The convention and side count the same way the read view does.
              return (
                s +
                setVolumeKg(
                  { weight: isNaN(w) ? null : w, reps: r, side: set.side },
                  resolveExerciseModality(
                    ex.exerciseModality,
                    ex.exerciseCategory
                  ),
                  bodyWeightKg == null
                    ? null
                    : weightFromKg(bodyWeightKg, weightUnit),
                  ex.snapshot?.load_convention ?? ex.loadConvention,
                  ex.snapshot?.bodyweight_percentage ?? ex.bodyweightPercentage
                )
              );
            }, sum),
          0
        )
      : session.exercises.reduce(
          (sum, ex) => sum + getExerciseVolumeKg(ex, bodyWeightKg),
          0
        );
    const totalCalories = isEditing
      ? formState.exercises.reduce((sum, ex) => {
          const cal = parseDecimalInput(ex.calories ?? '');
          const saved = session.exercises.find(
            (entry) => entry.id === ex.serverId
          );
          return (
            sum +
            entryCaloriesCounted({
              calories_burned: isNaN(cal) ? 0 : cal,
              calories_applied: saved?.calories_applied,
            })
          );
        }, 0)
      : session.exercises.reduce(
          (sum, ex) => sum + entryCaloriesCounted(ex),
          0
        );

    const summaryItems: {
      value: string;
      label: string;
      icon?: { name: IconName; color: string };
    }[] = [];
    summaryItems.push({
      value: String(exerciseCount),
      label: t('workoutDetail.summary.exercise', {
        count: exerciseCount,
        defaultValue: 'Exercises',
        defaultValue_one: 'Exercise',
        defaultValue_other: 'Exercises',
      }),
    });
    if (totalSets > 0)
      summaryItems.push({
        value: String(totalSets),
        label: t('workoutDetail.summary.sets', { defaultValue: 'Sets' }),
      });
    if (totalVolume > 0) {
      const volumeLabel = isEditing
        ? `${formatLocalizedNumber(Math.round(totalVolume))} ${weightUnit}`
        : formatVolume(totalVolume, weightUnit);
      summaryItems.push({
        value: volumeLabel,
        label: t('workoutDetail.summary.volume', { defaultValue: 'Volume' }),
      });
    }
    if (totalCalories > 0) {
      summaryItems.push({
        value:
          energyUnit === 'kJ'
            ? formatEnergy(totalCalories, energyUnit, t)
            : formatEnergyNumber(totalCalories, energyUnit),
        label:
          energyUnit === 'kJ'
            ? t('workoutDetail.summary.energy', { defaultValue: 'Energy' })
            : t('workoutDetail.summary.calories', { defaultValue: 'Calories' }),
        icon: { name: 'flame', color: activeEnergyColor },
      });
    }
    // Heart rate is read-only — it only arrives from a paired watch or a
    // synced workout, and there is no field for typing one — so it is shown
    // from the saved session even while editing.
    const heartRate = summarizeWorkoutHeartRate(session.exercises);
    if (heartRate) {
      const heartRateSource = heartRateSourcesLabel(t, heartRate.sources);
      summaryItems.push({
        value: formatLocalizedNumber(Math.round(heartRate.avgBpm)),
        label: heartRateSource
          ? t('workoutDetail.summary.avgHeartRateFrom', {
              defaultValue: 'Avg HR · {{source}}',
              source: heartRateSource,
            })
          : t('workoutDetail.summary.avgHeartRate', {
              defaultValue: 'Avg HR',
            }),
        icon: { name: 'heart-rate', color: heartRateColor },
      });
    }
    if (heartRate?.maxBpm != null) {
      // Exact, unlike the average: the highest of the per-exercise maxima IS
      // the workout's maximum.
      summaryItems.push({
        value: formatLocalizedNumber(Math.round(heartRate.maxBpm)),
        label: t('workoutDetail.summary.maxHeartRate', {
          defaultValue: 'Max HR',
        }),
        icon: { name: 'heart-rate', color: heartRateColor },
      });
    }
    // The person's own rating (from the watch's prompt or Apple Health), so
    // it is shown from the saved session even while editing.
    const effort = summarizeWorkoutEffort(session.exercises);
    if (effort != null) {
      summaryItems.push({
        value: t('workoutEffort.value', {
          defaultValue: '{{rating}}/10',
          rating: formatLocalizedNumber(effort),
        }),
        label: t('workoutDetail.summary.effort', { defaultValue: 'Effort' }),
      });
    }
    if (summaryItems.length === 0) return null;

    // A wrapping three-column grid rather than one divided row. The row was
    // sized for four items and heart rate made it six, which squeezed a value
    // as long as "2,350 kg" against its neighbours on a narrow phone. Three
    // per line holds its width whether the session carries four items or six,
    // and the count genuinely varies: sets, volume, calories and both heart
    // rates each appear only when there is something to show.
    //
    // Left-aligned with no dividers, so the labels form a column edge the eye
    // can follow down the grid; centred text with rules between reads as one
    // strip and stops working the moment it wraps.
    //
    // Caption above figure, which is the opposite of a single strip's natural
    // order and right for a grid: scanning a row of bare numbers means nothing
    // until the eye drops to the captions, so the caption goes first. Icons
    // mark only the two measured figures -- calories and heart rate, the ones
    // a watch supplies -- which also separates them at a glance from the
    // counts on the first row. Coloured through --color-heart-rate and
    // --color-active-energy rather than the dashboard's --color-calories,
    // which is the dietary-calorie blue: these two mark what a watch measured
    // during the session, and a blue flame next to a blue Start Workout
    // button would not read as one.
    return (
      <View className="bg-surface rounded-xl p-4">
        <View className="flex-row flex-wrap">
          {summaryItems.map((item) => (
            <View key={item.label} className="w-1/3 py-1.5 pr-2">
              <Text className="text-xs text-text-muted" numberOfLines={2}>
                {item.label}
              </Text>
              <View className="flex-row items-center mt-0.5">
                {item.icon && (
                  <Icon
                    name={item.icon.name}
                    size={14}
                    color={item.icon.color}
                    style={{ marginRight: 4 }}
                  />
                )}
                <Text
                  className="text-lg font-semibold text-text-primary shrink"
                  numberOfLines={1}
                >
                  {item.value}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </View>
    );
  };

  // Edit mode: Save is the one accent action; a secondary reorder icon joins it
  // (left of Save) when the draft has 2+ draggable items.
  const canReorderEdit = canReorderDraftExercises(formState.exercises);
  const saveHeaderItem: HeaderItem = {
    kind: 'primary',
    label: SAVE_LABEL,
    busyLabel: SAVING_LABEL,
    busy: isSaving,
    disabled: isSaving || !hasEditedExercisesWithSets,
    onPress: handleSave,
    accessibilityLabel: t('workoutDetail.accessibility.save', {
      defaultValue: 'Save',
    }),
    identifier: 'workout-detail-save',
  };
  const reorderHeaderItem: HeaderItem = {
    kind: 'icon',
    sfSymbol: 'arrow.up.arrow.down',
    ionicon: 'swap-vertical',
    role: 'secondary',
    onPress: () => exerciseListRef.current?.openReorder(),
    accessibilityLabel: t('workoutDetail.accessibility.reorder', {
      defaultValue: 'Reorder exercises',
    }),
    identifier: 'workout-detail-reorder',
  };
  // #3693: the workout as plain text for the system share sheet (copy,
  // messages, notes), in the person's units.
  const handleShareAsText = () => {
    const message = workoutShareText(t, session, { weightUnit, distanceUnit });
    Share.share({ message, title: name }).catch((error) => {
      addLog('Failed to share workout text', 'WARNING', [String(error)]);
    });
  };
  const shareHeaderItem: HeaderItem = {
    kind: 'icon',
    sfSymbol: 'square.and.arrow.up',
    ionicon: 'share-outline',
    role: 'secondary',
    onPress: handleShareAsText,
    accessibilityLabel: t('workoutDetail.accessibility.shareAsText', {
      defaultValue: 'Share workout as text',
    }),
    identifier: 'workout-detail-share',
  };
  const saveAsPresetHeaderItem: HeaderItem = {
    kind: 'icon',
    sfSymbol: 'bookmark',
    ionicon: 'bookmark-outline',
    role: 'secondary',
    onPress: handleSaveAsPreset,
    accessibilityLabel: t('workoutDetail.accessibility.saveAsPreset', {
      defaultValue: 'Save as preset',
    }),
    identifier: 'workout-detail-save-as-preset',
  };

  // Small inline native title (set in App.tsx as a small title so re-applying it
  // for the edit-mode swap updates in place rather than flying in a large one).
  // View mode: name + owner-only Edit (the in-body name is suppressed since it
  // lives in the bar). Edit mode: "Edit Workout" title, X-dismiss owning the
  // left slot with swipe-back disabled, Save (+ reorder) on the right; name
  // edited in-body.
  const header = useScreenHeader({
    nativeTitle: isEditing
      ? t('workoutDetail.title.edit', { defaultValue: 'Edit Workout' })
      : name,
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
          identifier: 'workout-detail-cancel',
        }
      : { kind: 'back' },
    right: isEditing
      ? canReorderEdit
        ? [reorderHeaderItem, saveHeaderItem]
        : saveHeaderItem
      : canEdit
        ? [
            shareHeaderItem,
            saveAsPresetHeaderItem,
            {
              kind: 'text',
              label: t('common.edit', { defaultValue: 'Edit' }),
              role: 'secondary',
              onPress: startEditing,
              accessibilityLabel: t('workoutDetail.accessibility.editWorkout', {
                defaultValue: 'Edit workout',
              }),
              identifier: 'workout-detail-edit',
            },
          ]
        : [shareHeaderItem, saveAsPresetHeaderItem],
  });

  // Native-header mode: the glass header (above) replaces the custom header,
  // and the KeyboardAwareScrollView must be the screen root for the large
  // title to attach. Fallback mode keeps the custom header, which reserves
  // the status bar itself, inside a plain background wrapper.
  const content = (
    <>
      {header}

      <KeyboardAwareScrollView
        contentContainerClassName="px-4 py-4"
        contentContainerStyle={{
          paddingBottom: insets.bottom + 20 + activeWorkoutBarPadding,
        }}
        // Clear of the set-entry bar riding on top of the keyboard.
        bottomOffset={SET_ACCESSORY_BAR_HEIGHT + 16}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : undefined
        }
        // Set-row taps remount the focused input; stop the keyboard-hide
        // restore scroll so the refocus lands on the tapped cell (see
        // ActiveWorkoutScreen's scroll view).
        disableScrollOnKeyboardHide
      >
        {/* Title area */}
        <View className="mb-4">
          {isEditing ? (
            <FadeView key="edit-title">
              <Text className="text-sm font-medium text-text-secondary mb-1">
                {t('workoutDetail.labels.name', { defaultValue: 'Name' })}
              </Text>
              <FormInput
                value={formState.name}
                onChangeText={setFormName}
                placeholder={t('workoutDetail.placeholders.workoutName', {
                  defaultValue: 'Workout Name',
                })}
                className="mb-2"
              />
            </FadeView>
          ) : !usesNativeHeader ? (
            <FadeView key="view-title">
              <Text className="text-xl font-bold text-text-primary mb-1">
                {name}
              </Text>
            </FadeView>
          ) : null}
          <View className="flex-row items-center">
            {!isEditing && session.status != null && (
              <View
                className="rounded-full px-1.5 py-0.5 mr-1.5"
                style={{
                  backgroundColor: `${SESSION_STATUS_COLORS[session.status]}20`,
                }}
              >
                <Text
                  className="text-xs font-medium"
                  style={{ color: SESSION_STATUS_COLORS[session.status] }}
                >
                  {getWorkoutSessionStatusLabel(t, session.status)}
                </Text>
              </View>
            )}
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
                  name="chevron-forward"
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

        {/* Summary card */}
        {renderSummaryCard()}

        {heartRateZones && !isEditing ? (
          <View className="bg-surface rounded-xl p-4 mt-4">
            <Text className="text-base font-semibold text-text-primary mb-3">
              {t('exerciseStatistics.cardio.zones', {
                defaultValue: 'Heart Rate Zones',
              })}
            </Text>
            <HeartRateZones zones={heartRateZones} />
          </View>
        ) : null}

        {/* Start / Resume Workout button. Partial and unfinished live
            sessions resume the same diary entry instead of starting a new
            one (#1995 phase 1). */}
        {!isEditing && canEdit && !isWorkoutActive && (
          <Button
            variant="primary"
            onPress={
              isResumableSession ? beginResumeWorkout : handleStartWorkout
            }
            className="mt-4"
          >
            {isResumableSession
              ? t('workout.resumeWorkout', { defaultValue: 'Resume Workout' })
              : t('workout.startWorkout', { defaultValue: 'Start Workout' })}
          </Button>
        )}

        {!isEditing &&
          linkEntryId &&
          !isLinked &&
          !isLoggedWorkoutSource(session.exercises[0].source) && (
            <TouchableOpacity
              className="bg-surface rounded-xl px-4 py-3 mt-4 shadow-sm flex-row items-center"
              onPress={() =>
                navigation.navigate('WorkoutAdd', {
                  date: normalizedDate,
                  addToSynced: { entryId: linkEntryId, name: session.name },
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

        {!isEditing && linkEntryId && (
          <TouchableOpacity
            className="bg-surface rounded-xl px-4 py-3 mt-4 shadow-sm flex-row items-center"
            onPress={() => linkSheetRef.current?.present()}
            activeOpacity={0.7}
            accessibilityRole="button"
            testID="link-synced-workout"
          >
            <Icon name="link" size={16} color={accentPrimary} />
            <Text className="flex-1 ml-2 text-base text-text-primary">
              {isLinked
                ? t('calorieLink.linked', {
                    defaultValue: 'Linked to a synced workout',
                  })
                : t('calorieLink.action', {
                    defaultValue: 'Link a synced workout',
                  })}
            </Text>
            <Icon name="chevron-forward" size={16} color={textMuted} />
          </TouchableOpacity>
        )}

        {/* Pull back part of the scroll container's px-4 so the cards sit at
            the same 12px inset as the active workout screen (px-3). */}
        <View className="-mx-1">
          {isEditing ? (
            <WorkoutFormExerciseList
              ref={exerciseListRef}
              exercises={formState.exercises}
              weightUnit={weightUnit}
              distanceUnit={distanceUnit}
              getImageSource={getImageSource}
              excludePresetEntryId={session.id}
              activeSetKey={activeSetKey}
              activeSetField={activeSetField}
              onActivateSet={activateSet}
              onDeactivateSet={deactivateSet}
              onRegisterAccessoryHandle={onRegisterAccessoryHandle}
              updateSetField={updateSetField}
              switchExerciseUnit={switchExerciseUnit}
              updateSetMeta={updateSetMeta}
              removeSet={removeSet}
              onAddSet={handleAddSet}
              onRemoveExercise={handleRemoveExercise}
              setExerciseRest={setExerciseRest}
              setExerciseCalories={setExerciseCalories}
              setExerciseNotes={setExerciseNotes}
              onReplaceExercise={handleReplaceExercise}
              clearExerciseCompletions={clearExerciseCompletions}
              addWarmupSets={addWarmupSets}
              supersetWith={supersetWith}
              ungroupExercise={ungroupExercise}
              onReorderExercises={reorderExercises}
              onAddExercisePress={openExerciseSearch}
              onViewExercise={(exercise) =>
                navigation.navigate('ExerciseDetail', {
                  item: exercise,
                  hideWorkoutActions: true,
                })
              }
              isEligibleForPrefill={isEligibleForPrefill}
              showCompletion
              removeExerciseOnLastSetDelete
            />
          ) : (
            renderViewExercises()
          )}
        </View>

        {!isEditing && canEdit && (
          <WorkoutFeedbackCard
            presetEntryId={session.id}
            exercises={session.exercises.map((exercise) => ({
              id: exercise.id,
              name: exercise.exercise_snapshot?.name ?? '',
            }))}
          />
        )}

        {/* Edit controls */}
        {isEditing && (
          <FadeView>
            <View className="mt-4">
              <Text className="text-sm font-medium text-text-secondary mb-1">
                {t('workoutDetail.labels.notes', { defaultValue: 'Notes' })}
              </Text>
              <FormInput
                value={editNotes}
                onChangeText={setEditNotes}
                placeholder={t('workoutDetail.placeholders.notes', {
                  defaultValue: 'Add notes...',
                })}
                multiline
                style={{ minHeight: 60 }}
              />
            </View>
          </FadeView>
        )}

        {/* Gym / location (view mode) */}
        {!isEditing && session.location && (
          <FadeView>
            <View className="mt-4 px-4">
              <Text className="text-sm font-medium text-text-secondary mb-1">
                {t('workoutDetail.labels.location', {
                  defaultValue: 'Gym / Location',
                })}
              </Text>
              <Text className="text-sm text-text-primary">
                {session.location}
              </Text>
            </View>
          </FadeView>
        )}

        {/* Notes (view mode) */}
        {!isEditing && session.notes && (
          <FadeView>
            <View className="mt-4 px-4">
              <Text className="text-sm font-medium text-text-secondary mb-1">
                {t('workoutDetail.labels.notes', { defaultValue: 'Notes' })}
              </Text>
              <Text className="text-sm text-text-primary">{session.notes}</Text>
            </View>
          </FadeView>
        )}

        {renderActivityDetails()}
        {renderFormCheckDetails()}

        {!isEditing && (
          <View className="px-4">
            <ShareRow request={{ kind: 'strength', session }} />
          </View>
        )}

        {/* Delete button */}
        {isEditing && (
          <FadeView>
            <Button
              variant="destructive"
              onPress={() => deleteWorkout.confirmAndDelete()}
              disabled={isDeleting}
              className="mt-6"
            >
              {isDeleting
                ? t('common.deleting', { defaultValue: 'Deleting...' })
                : t('workoutDetail.actions.deleteWorkout', {
                    defaultValue: 'Delete Workout',
                  })}
            </Button>
          </FadeView>
        )}
      </KeyboardAwareScrollView>

      <CalendarSheet
        ref={calendarSheetRef}
        selectedDate={isEditing ? formState.entryDate : normalizedDate}
        onSelectDate={setFormDate}
      />

      {linkEntryId && (
        <LinkSyncedWorkoutSheet
          ref={linkSheetRef}
          entryId={linkEntryId}
          entryDate={normalizedDate}
          onLinkChange={(resolution, applied, role) =>
            setSession((current) => ({
              ...current,
              exercises: current.exercises.map((exercise) => ({
                ...exercise,
                calorie_link_resolution: resolution,
                calorie_link_role: role,
                calories_applied: applied[exercise.id] ?? null,
              })),
            }))
          }
        />
      )}

      <MetricColumnMenu
        anchor={metricMenu?.anchor ?? null}
        onClose={() => setMetricMenu(null)}
        includeWeightMetrics={!metricMenu?.clampedToRpe}
      />

      <ActionSheet
        ref={setMenuSheetRef}
        title={name}
        items={setMenuItems}
        onDismiss={() => setSetMenuTargetId(null)}
      />

      {accessoryBar}
    </>
  );

  if (usesNativeHeader) return content;

  return <View className="flex-1 bg-background">{content}</View>;
};

export default WorkoutDetailScreen;
