import type React from 'react';
import { useState, useCallback, useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Trash2,
  Link2,
  ListPlus,
  ChevronDown,
  Flame,
  Clock,
  Activity,
  Layers,
  Ruler,
  MapPin,
  Play,
  Copy,
} from 'lucide-react';
import StatCell from './StatCell';
import LinkedEntriesChip from './LinkedEntriesChip';
import ExerciseEntryDisplay from './ExerciseEntryDisplay';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  formatMinutesToHHMM,
  formatSecondsClock,
  formatTimeOfDayString,
} from '@/utils/timeFormatters';
import { Exercise, ExerciseEntry, PresetSessionEntry } from '@/types/exercises';
import {
  FORM_CHECK_DETAIL_TYPE,
  FORM_CHECK_PROVIDER_NAME,
  earliestEntryTime,
  entryCaloriesCounted,
  formCheckDetailDataSchema,
  formatWorkoutAsText,
  canOpenWorkoutLink,
  isLoggedWorkoutSource,
  workoutWeightUnit,
  type FormCheckId,
  type LinkedWorkoutStats,
  summarizeSavedSplits,
} from '@workspace/shared';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { entryDurationMinutes } from '@/utils/exerciseDuration';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  isPresetSessionConflictError,
  useUpdatePresetSessionMutation,
} from '@/hooks/Exercises/useExerciseEntries';
import { toast } from '@/hooks/use-toast';
import {
  createWorkoutPlaybackDraftFromSession,
  saveWorkoutPlaybackDraftToStorage,
} from '@/utils/workoutPlayback';
import SplitResult from '@/components/SplitResult';
import WorkoutFeedbackPanel from './WorkoutFeedbackPanel';
import { ShareButton } from '@/components/share/ShareButton';
import { SessionShare } from '@/components/share/DiaryShares';

/**
 * Derived lifecycle status of a session (#1995 phase 1), as a badge tone and
 * English fallback label. The server derives the status from set completion
 * plus finished_at; see deriveWorkoutSessionStatus in @workspace/shared.
 */
const SESSION_STATUS_BADGE_CLASSES: Record<string, string> = {
  planned:
    'bg-slate-100 text-slate-600 dark:bg-slate-800/60 dark:text-slate-300 border border-slate-200 dark:border-slate-700',
  in_progress:
    'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300',
  partial:
    'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
  completed:
    'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300',
};

const SESSION_STATUS_FALLBACK_LABELS: Record<string, string> = {
  planned: 'Planned',
  in_progress: 'In Progress',
  partial: 'Partial',
  completed: 'Completed',
};

interface ExercisePresetEntryDisplayProps {
  presetEntry: PresetSessionEntry;
  /** For a merged workout: time and heart rate from the copies that supply them. */
  linkedStats?: LinkedWorkoutStats;
  /** Set on a merged workout: how many linked entries make it up. */
  linkedEntries?: number;
  currentUserId: string | undefined;
  handleDelete: (presetEntryId: string) => void;
  handleDeleteExerciseEntry: (entryId: string) => void;
  handleEdit: (entry: ExerciseEntry) => void;
  handleEditExerciseDatabase: (exerciseId: string) => void;
  /** Opens the dialog that links this session to a synced workout; omitted when the diary is read-only. */
  onLink?: (entryId: string) => void;
  /** Adds exercises to a synced workout that is not linked yet (#3262). */
  onAddExercises?: (entryId: string) => void;
  setExerciseToPlay: (exercise: Exercise | null) => void;
  setIsPlaybackModalOpen: (isOpen: boolean) => void;
  energyUnit: 'kcal' | 'kJ';
  convertEnergy: (
    value: number,
    fromUnit: 'kcal' | 'kJ',
    toUnit: 'kcal' | 'kJ'
  ) => number;
  getEnergyUnitString: (unit: 'kcal' | 'kJ') => string;
}

const ExercisePresetEntryDisplay: React.FC<ExercisePresetEntryDisplayProps> = ({
  presetEntry,
  linkedStats,
  linkedEntries,
  currentUserId,
  handleDelete,
  handleDeleteExerciseEntry,
  handleEdit,
  handleEditExerciseDatabase,
  onLink,
  onAddExercises,
  setExerciseToPlay,
  setIsPlaybackModalOpen,
  energyUnit,
  convertEnergy,
  getEnergyUnitString,
}) => {
  const { t, i18n } = useTranslation();
  const { timeFormat, weightUnit, distanceUnit, convertDistance, formatDate } =
    usePreferences();
  const [isExpanded, setIsExpanded] = useState(false);
  // The feedback panel autosaves, so only people who can write the diary
  // get it (#1560); report-only viewers can't save and don't see it here.
  const { hasWritePermission, activeUserId } = useActiveUser();
  const canGiveFeedback = hasWritePermission('diary');
  const navigate = useNavigate();
  const { mutateAsync: updatePresetSession } = useUpdatePresetSessionMutation();
  const [isResuming, setIsResuming] = useState(false);
  // Who the page belongs to now, and whether it is still on screen: a reopen
  // that answers after another account or profile took over, or after the
  // person left the Diary, must not open the player over what they are doing.
  // Layout effects, so both change in the same commit as the switch: a
  // passive effect runs later, and a reply landing in between would still
  // read the previous person.
  const activeUserIdRef = useRef(activeUserId);
  const mountedRef = useRef(false);
  useLayoutEffect(() => {
    activeUserIdRef.current = activeUserId;
  }, [activeUserId]);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // #1995 phase 1: derived server-side, guaranteed on preset-session
  // responses. Partial and unfinished live sessions can be resumed.
  const sessionStatus = presetEntry.status;
  const isResumable =
    (sessionStatus === 'partial' || sessionStatus === 'in_progress') &&
    canGiveFeedback;

  // #3693: the workout as plain text on the clipboard, in the person's units.
  const handleCopyAsText = async () => {
    const displayWeightUnit = workoutWeightUnit(weightUnit);
    const text = formatWorkoutAsText(presetEntry, {
      subtitle: presetEntry.entry_date
        ? formatDate(presetEntry.entry_date)
        : undefined,
      weightUnit: displayWeightUnit,
      distanceUnit,
      locale: i18n.language,
      labels: {
        set: (number) =>
          t('exerciseCard.workoutText.set', 'Set {{number}}', { number }),
        warmup: t('exerciseCard.workoutText.warmup', 'Warm-up'),
        reps: (count) =>
          t('exerciseCard.workoutText.reps', '{{count}} reps', { count }),
        weightUnit: displayWeightUnit,
        distanceUnit: distanceUnit === 'miles' ? 'mi' : 'km',
      },
      formatDurationSeconds: formatSecondsClock,
    });
    try {
      await navigator.clipboard.writeText(text);
      toast({
        title: t('exerciseCard.workoutTextCopied', 'Workout copied as text'),
      });
    } catch {
      toast({
        title: t('exerciseCard.workoutTextCopyFailed', 'Could not copy'),
        variant: 'destructive',
      });
    }
  };

  const handleResumeWorkout = useCallback(async () => {
    if (isResuming) return;
    setIsResuming(true);
    const isStale = () =>
      !mountedRef.current || activeUserIdRef.current !== activeUserId;
    try {
      // Reopen the session server-side first (finished_at: null) so other
      // devices see it as in progress again, carrying the revision we last
      // saw; a mismatch means it changed elsewhere and is refused with 409.
      const reopened = await updatePresetSession({
        presetEntryId: presetEntry.id,
        payload: {
          finished_at: null,
          ...(presetEntry.revision != null
            ? { revision: Number(presetEntry.revision) }
            : {}),
        },
      });
      if (isStale()) return;
      // The reopen PUT bumped the server revision, so seed the draft
      // from the response: it carries the fresh revision, and the
      // finish PUT presents it instead of the stale pre-update one
      // (which would be refused with 409).
      const draft = createWorkoutPlaybackDraftFromSession(reopened);
      if (!draft) {
        toast({
          description: t(
            'exerciseCard.resumeEmptySession',
            'Nothing to resume in this session.'
          ),
        });
        return;
      }
      saveWorkoutPlaybackDraftToStorage(activeUserId, draft);
      navigate(`/workout-playback?date=${draft.entry_date}`, {
        state: {
          draft,
          ownerId: activeUserId,
          returnTo: `${window.location.pathname}${window.location.search}`,
        },
      });
    } catch (error) {
      if (isStale()) return;
      if (isPresetSessionConflictError(error)) {
        toast({
          description: t(
            'exerciseCard.sessionUpdatedElsewhere',
            'This workout was updated on another device or tab. Reload the diary and try again.'
          ),
        });
      } else {
        toast({
          description: t(
            'exerciseCard.resumeWorkoutFailed',
            'Failed to resume this workout. Please try again.'
          ),
        });
      }
    } finally {
      setIsResuming(false);
    }
  }, [activeUserId, isResuming, navigate, presetEntry, t, updatePresetSession]);

  // Linking works on the whole session, so any of its exercises will do.
  const linkableEntry = presetEntry.exercises?.[0];
  const linkableEntryId =
    linkableEntry && canOpenWorkoutLink(linkableEntry)
      ? linkableEntry.id
      : null;
  // Only a synced session on its own can have exercises added to it.
  const addableEntryId =
    linkableEntry &&
    !isLoggedWorkoutSource(linkableEntry.source) &&
    !linkableEntry.calorie_link_id
      ? linkableEntryId
      : null;

  const toggleExpansion = useCallback(() => {
    setIsExpanded((prev) => !prev);
  }, []);

  const totalSets =
    presetEntry.exercises?.reduce(
      (sum, ex) => sum + (ex.sets?.length || 0),
      0
    ) ?? 0;

  const totalMinutes =
    linkedStats?.duration_minutes ??
    presetEntry.exercises?.reduce(
      (sum, ex) => sum + entryDurationMinutes(ex),
      0
    ) ??
    0;

  const avgHR = (() => {
    if (linkedStats) return linkedStats.avg_heart_rate ?? 0;
    const withHR =
      presetEntry.exercises?.filter((ex) => ex.avg_heart_rate) ?? [];
    return withHR.length > 0
      ? Math.round(
          withHR.reduce((sum, ex) => sum + (ex.avg_heart_rate || 0), 0) /
            withHR.length
        )
      : 0;
  })();

  // What measured the heart rate, when the app recorded it during a live
  // workout (synced workouts carry no source). Both are named if a workout
  // used the watch for some exercises and headphones for others.
  const hrSourceLabel = (() => {
    // A linked workout names what measured the heart rate it shows.
    const sources = new Set<string | null | undefined>(
      linkedStats
        ? linkedStats.hr_sources
        : (presetEntry.exercises ?? [])
            .filter((ex) => ex.avg_heart_rate && ex.hr_source)
            .map((ex) => ex.hr_source)
    );
    const labels = [
      sources.has('watch')
        ? t('exerciseCard.heartRateSource.watch', 'Watch')
        : null,
      sources.has('headphones')
        ? t('exerciseCard.heartRateSource.headphones', 'Headphones')
        : null,
    ].filter((label): label is string => label != null);
    return labels.length > 0 ? labels.join(' + ') : undefined;
  })();

  const totalDistanceKm =
    linkedStats?.distance ??
    presetEntry.exercises?.reduce(
      (sum, ex) => sum + (Number(ex.distance) || 0),
      0
    ) ??
    0;

  // A strength session stores the person's rating on every exercise, so any
  // one that has it speaks for the session.
  const effort = (() => {
    const ratings = (presetEntry.exercises ?? [])
      .map((ex) => ex.workout_effort)
      .filter((value): value is number => typeof value === 'number');
    return ratings.length > 0 ? Math.max(...ratings) : null;
  })();

  const earliestTime = earliestEntryTime(presetEntry.exercises ?? []);

  const totalCalories = Math.round(
    convertEnergy(
      presetEntry.exercises?.reduce(
        (sum, ex) =>
          sum + (ex.calorie_counted === false ? 0 : entryCaloriesCounted(ex)),
        0
      ) ?? 0,
      'kcal',
      energyUnit
    )
  );

  const hasExercises =
    presetEntry.exercises && presetEntry.exercises.length > 0;
  const exerciseCount = presetEntry.exercises?.length ?? 0;

  // Only a workout timed with the split clock carries the kind.
  const splitScore = presetEntry.activity_details?.find(
    (d) =>
      d.detail_type === 'wod_score' &&
      typeof d.detail_data === 'object' &&
      d.detail_data !== null &&
      'kind' in d.detail_data
  )?.detail_data as { target_seconds?: number } | undefined;
  const splitSummary = splitScore
    ? summarizeSavedSplits(presetEntry.exercises ?? [])
    : null;

  const rawFormCheck = presetEntry.activity_details?.find(
    (d) => d.detail_type === FORM_CHECK_DETAIL_TYPE
  );
  const parsedFormCheck = rawFormCheck
    ? formCheckDetailDataSchema.safeParse(rawFormCheck.detail_data)
    : null;
  const visibleFormExercises = parsedFormCheck?.success
    ? parsedFormCheck.data.exercises
        .map((ex) => {
          const entry = presetEntry.exercises?.find(
            (e) => e.id === ex.exercise_entry_id
          );
          if (!entry) return null;
          const validSets = ex.sets.filter((s) =>
            s.set_id !== null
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
        .filter((ex): ex is NonNullable<typeof ex> => ex !== null)
    : [];

  const checkLabel = (id: FormCheckId): string => {
    switch (id) {
      case 'hands':
        return t('repCounting.form.check.hands', 'Hands');
      case 'shoulders':
        return t('repCounting.form.check.shoulders', 'Shoulders');
      case 'hips':
        return t('repCounting.form.check.hips', 'Hips');
      case 'knees':
        return t('repCounting.form.check.knees', 'Knees');
      case 'depth':
        return t('repCounting.form.check.depth', 'Depth');
      case 'lean':
        return t('repCounting.form.check.lean', 'Lean');
      case 'heels':
        return t('repCounting.form.check.heels', 'Heels');
      case 'straight':
        return t('repCounting.form.check.straight', 'Lockout');
      case 'slowing':
        return t('repCounting.form.check.slowing', 'Speed');
    }
  };

  const handleRemoveFormDetails = async () => {
    try {
      await updatePresetSession({
        presetEntryId: presetEntry.id,
        payload: {
          activity_details: [
            {
              provider_name: FORM_CHECK_PROVIDER_NAME,
              detail_type: FORM_CHECK_DETAIL_TYPE,
              detail_data: { version: 1, exercises: [] },
            },
          ],
          ...(presetEntry.revision != null
            ? { revision: Number(presetEntry.revision) }
            : {}),
        },
      });
    } catch {
      toast({
        title: t(
          'repCounting.form.removeFailed',
          'Could not remove form details'
        ),
        variant: 'destructive',
      });
    }
  };

  return (
    <Card className="overflow-hidden border-0 shadow-md bg-white dark:bg-gray-900 rounded-xl">
      {/* Accent bar + header */}
      <div className="flex">
        {/* Left accent stripe */}
        <div className="w-1 flex-shrink-0 bg-gradient-to-b from-blue-500 to-indigo-600 rounded-l-xl" />

        <div className="flex-1 min-w-0">
          {/* Header row */}
          <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
            {/* Left: toggle + name */}
            <button
              onClick={toggleExpansion}
              className="flex items-center gap-3 min-w-0 flex-1 text-left group"
              aria-expanded={isExpanded}
            >
              <span
                className={`flex-shrink-0 flex items-center justify-center w-7 h-7 rounded-full border-2 transition-all duration-200
                  ${
                    isExpanded
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400'
                      : 'border-gray-200 dark:border-gray-700 text-gray-400 group-hover:border-blue-400 group-hover:text-blue-500'
                  }`}
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-300 ${isExpanded ? 'rotate-180' : ''}`}
                />
              </span>

              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-gray-900 dark:text-gray-50 text-base leading-tight truncate">
                    {presetEntry.name ||
                      t('exerciseCard.workoutPreset', 'Workout Preset')}
                  </span>
                  {earliestTime && (
                    <span className="text-xs bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full dark:bg-blue-900/30 dark:text-blue-300 font-medium">
                      {formatTimeOfDayString(earliestTime, timeFormat)}
                    </span>
                  )}
                  {sessionStatus && (
                    <span
                      className={`flex-shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full ${SESSION_STATUS_BADGE_CLASSES[sessionStatus] ?? ''}`}
                    >
                      {t(
                        `exerciseCard.sessionStatus.${sessionStatus}`,
                        SESSION_STATUS_FALLBACK_LABELS[sessionStatus] ??
                          sessionStatus
                      )}
                    </span>
                  )}
                  {exerciseCount > 0 && (
                    <span className="flex-shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300">
                      {exerciseCount}{' '}
                      {exerciseCount === 1 ? 'exercise' : 'exercises'}
                    </span>
                  )}
                  {effort != null && (
                    <span className="flex-shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300">
                      {t('exerciseCard.effortValue', {
                        defaultValue: 'Effort {{rating}}/10',
                        rating: effort,
                      })}
                    </span>
                  )}
                  {linkedEntries && <LinkedEntriesChip count={linkedEntries} />}
                  {(() => {
                    const wodDetail = presetEntry.activity_details?.find(
                      (d) => d.detail_type === 'wod_score'
                    );
                    if (!wodDetail?.detail_data) return null;
                    let data = wodDetail.detail_data;
                    while (typeof data === 'string') {
                      try {
                        data = JSON.parse(data);
                      } catch {
                        return null;
                      }
                    }
                    if (!data || typeof data !== 'object') return null;
                    const wod = data as {
                      workout_format?: string;
                      format?: string;
                      rounds_completed?: number;
                      rounds?: number;
                      reps_completed?: number;
                      extra_reps?: number;
                      reps?: number;
                      elapsed_seconds?: number;
                      time_seconds?: number;
                      is_rx?: boolean;
                      status?: string;
                      scaling_status?: string;
                    };
                    const format = (wod.workout_format || wod.format || 'WOD')
                      .toUpperCase()
                      .replace('_', ' ');
                    const rounds = wod.rounds_completed ?? wod.rounds ?? 0;
                    const reps =
                      wod.reps_completed ?? wod.extra_reps ?? wod.reps ?? 0;
                    const isRx =
                      wod.is_rx === true ||
                      wod.status === 'rx' ||
                      wod.scaling_status === 'rx';

                    let scoreStr = '';
                    if (
                      wod.workout_format === 'amrap' ||
                      wod.format === 'amrap'
                    ) {
                      scoreStr = `${rounds} rds${reps > 0 ? ` + ${reps} reps` : ''}`;
                    } else if (
                      wod.workout_format === 'for_time' ||
                      wod.format === 'for_time'
                    ) {
                      const secs = wod.time_seconds ?? wod.elapsed_seconds;
                      scoreStr =
                        typeof secs === 'number'
                          ? formatSecondsClock(secs)
                          : 'Done';
                    } else if (rounds > 0) {
                      scoreStr = `${rounds} rds`;
                    }

                    return (
                      <span className="flex-shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700/50">
                        {format}
                        {scoreStr ? ` • ${scoreStr}` : ''}
                        {` (${isRx ? 'Rx' : 'Scaled'})`}
                      </span>
                    );
                  })()}
                </div>
                {presetEntry.exercise_snapshot?.category && (
                  <p className="text-[10px] font-medium uppercase tracking-widest text-gray-400 dark:text-gray-500 mt-0.5">
                    {presetEntry.exercise_snapshot.category}
                  </p>
                )}
              </div>
            </button>

            {/* Right: resume a partial session, link to a synced workout, then delete */}
            {isResumable && (
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={isResuming}
                      onClick={handleResumeWorkout}
                      className="flex-shrink-0 h-8 w-8 text-gray-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>
                      {t('exerciseCard.resumeWorkoutButton', 'Resume Workout')}
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
            {onAddExercises && addableEntryId && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('exercise.addToSynced.title', 'Add exercises')}
                title={t('exercise.addToSynced.title', 'Add exercises')}
                onClick={() => onAddExercises(addableEntryId)}
                className="flex-shrink-0 h-8 w-8 text-gray-400 hover:text-emerald-600"
              >
                <ListPlus className="w-3.5 h-3.5" />
              </Button>
            )}
            {onLink && linkableEntryId && (
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t(
                        'exercise.calorieLink.action',
                        'Link a synced workout'
                      )}
                      onClick={() => onLink(linkableEntryId)}
                      className="flex-shrink-0 h-8 w-8 text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 transition-colors"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>
                      {t(
                        'exercise.calorieLink.action',
                        'Link a synced workout'
                      )}
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t(
                      'exerciseCard.copyWorkoutAsText',
                      'Copy workout as text'
                    )}
                    onClick={handleCopyAsText}
                    className="flex-shrink-0 h-8 w-8 text-gray-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p>
                    {t(
                      'exerciseCard.copyWorkoutAsText',
                      'Copy workout as text'
                    )}
                  </p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <ShareButton
              className="flex-shrink-0 h-8 w-8"
              iconClassName="w-3.5 h-3.5"
            >
              {(close) => (
                <SessionShare session={presetEntry} onClose={close} />
              )}
            </ShareButton>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleDelete(presetEntry.id)}
                    className="flex-shrink-0 h-8 w-8 text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p>
                    {t('exerciseCard.deletePresetEntry', 'Delete Preset Entry')}
                  </p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>

          {/* Description / notes / gym */}
          {(presetEntry.description ||
            presetEntry.notes ||
            presetEntry.location) && (
            <div className="px-4 pb-2 space-y-0.5">
              {presetEntry.location && (
                <p
                  className="inline-flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400"
                  title={t('exerciseCard.workoutLocation', 'Gym / Location')}
                >
                  <MapPin className="w-3 h-3" />
                  {presetEntry.location}
                </p>
              )}
              {presetEntry.description && (
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {presetEntry.description}
                </p>
              )}
              {presetEntry.notes && (
                <p className="text-xs text-gray-400 dark:text-gray-500 italic">
                  {presetEntry.notes}
                </p>
              )}
            </div>
          )}

          {/* Stats strip */}
          {hasExercises && (
            <div className="mx-4 mb-4 mt-1 grid grid-cols-5 divide-x divide-gray-100 dark:divide-gray-800 bg-gray-50 dark:bg-gray-800/60 rounded-lg overflow-hidden">
              <StatCell
                icon={<Layers className="w-3 h-3" />}
                value={String(totalSets)}
                label={t('common.totalSets', 'Sets')}
                color="text-blue-600 dark:text-blue-400"
              />
              <StatCell
                icon={<Clock className="w-3 h-3" />}
                value={formatMinutesToHHMM(totalMinutes)}
                label={t('common.minutesUnit', 'Time')}
                color="text-indigo-600 dark:text-indigo-400"
              />
              <StatCell
                icon={<Ruler className="w-3 h-3" />}
                value={
                  totalDistanceKm > 0
                    ? `${convertDistance(totalDistanceKm, 'km', distanceUnit).toFixed(2)} ${distanceUnit}`
                    : '—'
                }
                label={t('exercise.linkedWorkout.partDistance', 'Distance')}
                color="text-emerald-600 dark:text-emerald-400"
              />
              <StatCell
                icon={<Activity className="w-3 h-3" />}
                value={avgHR > 0 ? String(avgHR) : '—'}
                label={t('common.avgHrUnit', 'Avg HR')}
                sublabel={avgHR > 0 ? hrSourceLabel : undefined}
                color="text-rose-500 dark:text-rose-400"
              />
              <StatCell
                icon={<Flame className="w-3 h-3" />}
                value={String(totalCalories)}
                label={getEnergyUnitString(energyUnit)}
                color="text-orange-500 dark:text-orange-400"
              />
            </div>
          )}
        </div>
      </div>

      {/* Expanded exercise list */}
      {isExpanded && (
        <CardContent className="px-4 pb-4 pt-0 space-y-2 border-t border-gray-100 dark:border-gray-800">
          {splitSummary && (
            <div className="pt-3">
              <SplitResult
                summary={splitSummary}
                sessionId={presetEntry.id}
                targetSeconds={splitScore?.target_seconds}
              />
            </div>
          )}
          {visibleFormExercises.length > 0 && (
            <FormCheckDiaryCard
              visibleFormExercises={visibleFormExercises}
              canGiveFeedback={canGiveFeedback}
              onRemove={() => void handleRemoveFormDetails()}
              checkLabel={checkLabel}
            />
          )}
          <div className="pt-3 space-y-2">
            {hasExercises ? (
              presetEntry.exercises!.map((exerciseEntry) => (
                <ExerciseEntryDisplay
                  key={exerciseEntry.id}
                  exerciseEntry={exerciseEntry}
                  inWorkout
                  currentUserId={currentUserId}
                  handleEdit={handleEdit}
                  handleDelete={handleDeleteExerciseEntry}
                  handleEditExerciseDatabase={handleEditExerciseDatabase}
                  setExerciseToPlay={setExerciseToPlay}
                  setIsPlaybackModalOpen={setIsPlaybackModalOpen}
                  energyUnit={energyUnit}
                  convertEnergy={convertEnergy}
                  getEnergyUnitString={getEnergyUnitString}
                />
              ))
            ) : (
              <p className="text-sm text-center text-gray-400 dark:text-gray-500 py-4">
                {t(
                  'exerciseCard.noExercisesInPreset',
                  'No exercises in this preset.'
                )}
              </p>
            )}
            {hasExercises && canGiveFeedback && (
              <WorkoutFeedbackPanel
                presetEntryId={presetEntry.id}
                exercises={presetEntry.exercises!.map((exerciseEntry) => ({
                  id: exerciseEntry.id,
                  name: exerciseEntry.exercise_snapshot?.name ?? '',
                }))}
              />
            )}
          </div>
        </CardContent>
      )}
    </Card>
  );
};

function FormCheckDiaryCard({
  visibleFormExercises,
  canGiveFeedback,
  onRemove,
  checkLabel,
}: {
  visibleFormExercises: {
    exercise_entry_id: string;
    view: 'front' | 'side' | 'diagonal';
    displayName: string;
    sets: {
      set_number: number;
      reps: { off: FormCheckId[] }[];
    }[];
  }[];
  canGiveFeedback: boolean;
  onRemove: () => void;
  checkLabel: (id: FormCheckId) => string;
}) {
  const { t } = useTranslation();
  const { isShown } = useWebFeatures();
  if (!isShown('repCounting')) return null;

  return (
    <div className="mt-3 rounded-lg border bg-muted/30 p-3 space-y-2 text-sm">
      <div className="flex items-center justify-between">
        <span className="font-semibold">
          {t('repCounting.form.detailTitle', 'Form check')}
        </span>
        {canGiveFeedback && (
          <Button variant="ghost" size="sm" onClick={onRemove}>
            {t('repCounting.form.removeDetails', 'Remove form details')}
          </Button>
        )}
      </div>
      {visibleFormExercises.map((ex) => (
        <div key={`${ex.exercise_entry_id}-${ex.view}`} className="space-y-1">
          <div className="font-medium">
            {ex.displayName} ·{' '}
            {ex.view === 'front'
              ? t('repCounting.view.front', 'Front')
              : ex.view === 'side'
                ? t('repCounting.view.side', 'Side')
                : t('repCounting.view.diagonal', 'Diagonal')}
          </div>
          {ex.sets.map((s) => {
            const off = Array.from(new Set(s.reps.flatMap((r) => r.off)));
            return (
              <div
                key={`${ex.exercise_entry_id}-${s.set_number}`}
                className="flex items-center justify-between rounded bg-background px-2.5 py-1.5 text-xs"
              >
                <span className="text-muted-foreground">
                  {t(
                    'repCounting.form.detailSet',
                    'Set {{num}} ({{count}} reps)',
                    {
                      num: s.set_number,
                      count: s.reps.length,
                    }
                  )}
                </span>
                <span>
                  {off.length === 0
                    ? t('repCounting.form.detailClean', 'In range')
                    : off.map(checkLabel).join(', ')}
                </span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export default ExercisePresetEntryDisplay;
