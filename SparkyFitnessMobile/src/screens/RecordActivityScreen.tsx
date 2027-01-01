import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  Alert,
  ActivityIndicator,
  Linking,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';

import Button from '../components/ui/Button';
import FormInput from '../components/FormInput';
import ProgramActionRow from '../components/recording/ProgramActionRow';
import RacePacerCard from '../components/recording/RacePacerCard';
import RacePacerSetup from '../components/recording/RacePacerSetup';
import RecordingSwitchRow from '../components/recording/RecordingSwitchRow';
import HeartRateBandCard from '../components/recording/HeartRateBandCard';
import SuggestedRangesCard from '../components/recording/SuggestedRangesCard';
import PaceBandCard, {
  type PaceBandChoice,
} from '../components/recording/PaceBandCard';
import RecordingVoiceCard from '../components/recording/RecordingVoiceCard';
import CheckInCard from '../components/recording/CheckInCard';
import SegmentedControl from '../components/SegmentedControl';
import { SplitRow, Stat } from '../components/recording/SplitRow';
import SplitsTable from '../components/recording/SplitsTable';
import { rateDisplay } from '../utils/rideSpeed';
import RunProgramSelect from '../components/recording/RunProgramSelect';
import FitnessTestCard, {
  FitnessTestFinishedCard,
} from '../components/recording/FitnessTestCard';
import FitnessTestSetup from '../components/recording/FitnessTestSetup';
import {
  programTitle,
  programWorkoutLabel,
} from '../components/recording/RunProgramCard';
import GpsSignalBadge from '../components/recording/GpsSignalBadge';
import IndoorTestFields from '../components/recording/IndoorTestFields';
import IntervalCard from '../components/recording/IntervalCard';
import IntervalSetup, {
  DEFAULT_CUSTOM_INTERVALS,
  usesWorkDistance,
  type IntervalChoice,
} from '../components/recording/IntervalSetup';
import RouteMap from '../components/exerciseStats/RouteMap';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useIndoorDistanceEstimate } from '../hooks/useIndoorDistanceEstimate';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { correctTreadmillDistance } from '../utils/treadmillCorrection';
import { usePreferencesHydrated } from '../hooks/usePreferencesHydrated';
import { formatTreadmillPercent } from '../utils/treadmillCorrectionFormat';
import { invalidateExerciseCache } from '../hooks/invalidateExerciseCache';
import { usePreferences } from '../hooks/usePreferences';
import { useRacePlan } from '../hooks/useRacePlan';
import { useRaces } from '../hooks/useRaces';
import { useSuggestedRanges } from '../hooks/useSuggestedRanges';
import { useHeatConditions } from '../hooks/useHeatConditions';
import HeatPaceCard from '../components/recording/HeatPaceCard';
import RunWindowCard from '../components/recording/RunWindowCard';
import { useWatchConnectivity } from '../hooks/useWatchConnectivity';
import { startRunOnWatch } from '../services/watchRunControl';
import {
  buildWatchFitnessTestPlan,
  buildWatchStartPlan,
} from '../utils/watchRunPlans';
import { useZone2HeartRateBand } from '../hooks/useZone2HeartRateBand';
import { useRecordingHeartRate } from '../stores/liveHeartRateStore';
import { notificationText } from '../utils/recordingNotification';
import { energyUnitLabel, formatEnergyNumber } from '../utils/energyUnit';
import { DECIMAL_INPUT_REGEX, parseDecimalInput } from '../utils/numericInput';
import { formatLocalizedNumber, getAppLocale } from '../localization';
import {
  RecordingPermissionError,
  discardRecording,
  beginRecordingSave,
  endRecordingSave,
  markRecordingSaveComplete,
  elapsedSeconds,
  planCompleted,
  finishRecording,
  COUNTDOWN_CHOICES,
  getHeartRateSamples,
  peekAppleWorkoutZones,
  getRecordingPreferences,
  setHeartRateBandPreference,
  setPaceBandPreference,
  setRecordingHeartRateBand,
  setRecordingPaceBand,
  getGpsRecordingSnapshot,
  hydrate,
  markLap,
  markRaceMarker,
  pauseRecording,
  resumeRecording,
  setRecordingAudioCues,
  setRecordingAutoPause,
  setCheckInPreference,
  setCountdownPreference,
  setRecordingCheckIn,
  setRecordingPreference,
  startRecording,
  tickIntervals,
  useGpsRecording,
} from '../services/gpsRecordingService';
import {
  adjustPaceBandForHeat,
  buildRacePacePlan,
  adjustPlanPaceForHeat,
  applyHeartRateTargets,
  applyPaceTargets,
  type HeatPaceAdjustment,
  evaluateFitnessTest,
  FIVE_K_METERS,
  inclineSpeedFactor,
  type FitnessTestMeasurement,
  type FitnessTestResponse,
  type HeartRateBand,
  buildIntervalPlan,
  INTERVAL_PRESETS,
  intervalPosition,
  type IntervalOptions,
  type IntervalPlan,
  type PaceBand,
  type RunProgramResponse,
  zoneShiftForEffort,
  type StepEffort,
} from '@workspace/shared';
import {
  completeProgramWorkout,
  useRunProgram,
} from '../services/runProgramService';
import { runProgramQueryKey } from '../hooks/queryKeys';
import { readRacePacer } from '../utils/racePacer';
import { raceName } from '../utils/raceText';
import { programSummary } from '../utils/runProgramSummary';
import {
  averageHeartRate,
  buildRunSummary,
  type RunSummaryParams,
} from '../utils/runSummary';
import { toLocalDateString } from '../utils/dateUtils';
import { useToday } from '../hooks/useDeviceClock';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { useRecordingCaloriesPerHour } from '../hooks/useRecordingCaloriesPerHour';
import { estimateRecordingKcal } from '../utils/recordingCalories';
import { saveRecordedActivity } from '../services/gpsRecordingSave';
import { accountGeneration } from '../offline/accountGeneration';
import { queueAfterConnectionFailure } from '../offline/queueAfterFailure';
import { queueRecordedRun } from '../offline/runHandOver';
import { serverMayBeDown } from '../utils/serverErrors';
import { useShoeMutations } from '../hooks/useShoes';
import { promptToRetireShoe } from '../utils/retireShoePrompt';
import { fireSelectionHaptic, fireSuccessHaptic } from '../services/haptics';
import { saveFitnessTest } from '../services/fitnessTestService';
import {
  fitnessTestName,
  fitnessTestProgress,
  fitnessTestResultText,
  measureFitnessTest,
  measureIndoorTest,
  parseClockText,
} from '../utils/fitnessTest';
import { addLog } from '../services/LogService';
import {
  beginRecordingCues,
  speakRecordingCue,
  stopRecordingCues,
} from '../services/recordingCues';
import {
  computeLaps,
  computeSplits,
  currentPaceSecondsPerUnit,
  formatClock,
  METERS_PER_KM,
  METERS_PER_MILE,
  paceSecondsPerUnit,
  splitBars,
  summarizeRecording,
  type RecordingActivity,
} from '../utils/gpsRecording';
import BottomSheetPicker from '../components/BottomSheetPicker';
import { useRoute, useRoutes } from '../services/routeService';
import { formatRouteDistance } from '../utils/routeDisplay';
import type { RootStackScreenProps } from '../types/navigation';

/** A starting band: 5:00 to 5:30 per km, 8:00 to 8:50 per mile. */
const defaultPaceBand = (unit: 'km' | 'miles'): PaceBandChoice =>
  unit === 'miles'
    ? { fastest: 480, slowest: 530 }
    : { fastest: 300, slowest: 330 };

/** Starting heart-rate ranges: a steady aerobic one, and for fast and easy stretches. */
const DEFAULT_HEART_RATE_BAND: HeartRateBand = { minBpm: 130, maxBpm: 150 };
const DEFAULT_WORK_HEART_RATE_BAND: HeartRateBand = {
  minBpm: 160,
  maxBpm: 175,
};
const DEFAULT_EASY_HEART_RATE_BAND: HeartRateBand = {
  minBpm: 120,
  maxBpm: 140,
};
/** And for the warm-up and cool-down, an easy zone below the easy stretches. */
const DEFAULT_WARM_HEART_RATE_BAND: HeartRateBand = {
  minBpm: 100,
  maxBpm: 125,
};

/** One of a plan's heart-rate ranges as chosen on this screen. */
interface HeartRateTargetChoice {
  enabled: boolean;
  band: HeartRateBand | null;
}

/** One of a plan's pace ranges as chosen on this screen. */
interface PaceTargetChoice {
  enabled: boolean;
  /** In the display unit; null until the person moves it. */
  band: PaceBandChoice | null;
}

/** Starting ranges for a plan's fast stretches: 4:30-5:00/km, 7:15-8:00/mi. */
const defaultWorkPaceBand = (unit: 'km' | 'miles'): PaceBandChoice =>
  unit === 'miles'
    ? { fastest: 435, slowest: 480 }
    : { fastest: 270, slowest: 300 };

/** And for its easy stretches: 6:00-7:00/km, 9:40-11:15/mi. */
const defaultEasyPaceBand = (unit: 'km' | 'miles'): PaceBandChoice =>
  unit === 'miles'
    ? { fastest: 580, slowest: 675 }
    : { fastest: 360, slowest: 420 };

/** And for its warm-up and cool-down, up to a walk: 6:30-15:00/km, 10:30-24:10/mi. */
const defaultWarmPaceBand = (unit: 'km' | 'miles'): PaceBandChoice =>
  unit === 'miles'
    ? { fastest: 630, slowest: 1450 }
    : { fastest: 390, slowest: 900 };

/** The band the service takes: seconds per kilometre. */
const paceBandPerKm = (band: PaceBandChoice, unit: 'km' | 'miles') => {
  const perKm = unit === 'miles' ? 1 / 1.609344 : 1;
  return {
    minSecondsPerKm: band.fastest * perKm,
    maxSecondsPerKm: band.slowest * perKm,
  };
};

/**
 * The run's pace range as it is sent to the recording or the watch: slowed for
 * heat, or none when it is too hot to run to pace (or the slowed range is no
 * longer usable). Heart-rate ranges are never changed for heat.
 */
const heatAdjustedBand = (
  band: PaceBand,
  heat: HeatPaceAdjustment | null
): PaceBand | undefined => {
  if (!heat) return band;
  if (heat.kind === 'noPaceTargets') return undefined;
  return adjustPaceBandForHeat(band, heat.percent) ?? undefined;
};

/** A saved band (seconds per km) as the card shows it, in the display unit. */
const paceBandInUnit = (
  band: { minSecondsPerKm: number; maxSecondsPerKm: number },
  unit: 'km' | 'miles'
): PaceBandChoice => {
  const perUnit = unit === 'miles' ? 1.609344 : 1;
  return {
    fastest: Math.round((band.minSecondsPerKm * perUnit) / 5) * 5,
    slowest: Math.round((band.maxSecondsPerKm * perUnit) / 5) * 5,
  };
};

type Props = RootStackScreenProps<'RecordActivity'>;

const FEET_PER_METER = 3.28084;

/** "Outdoor run", "Indoor walk", "Ride": what a recording is, for its header. */
function recordingTitle(
  t: TFunction,
  activity: RecordingActivity,
  indoor: boolean
): string {
  switch (activity) {
    case 'walk':
      return indoor
        ? t('recordActivity.title.indoorWalk', { defaultValue: 'Indoor walk' })
        : t('recordActivity.title.outdoorWalk', {
            defaultValue: 'Outdoor walk',
          });
    case 'ride':
      return indoor
        ? t('recordActivity.title.indoorRide', { defaultValue: 'Indoor ride' })
        : t('recordActivity.title.outdoorRide', {
            defaultValue: 'Outdoor ride',
          });
    default:
      return indoor
        ? t('recordActivity.title.indoorRun', { defaultValue: 'Indoor run' })
        : t('recordActivity.title.outdoorRun', { defaultValue: 'Outdoor run' });
  }
}

const RecordActivityScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { updateMutation: updateShoe } = useShoeMutations();
  const { preferences } = usePreferences();
  const distanceUnit =
    (preferences?.default_distance_unit as 'km' | 'miles') ?? 'km';
  const unitMeters = distanceUnit === 'miles' ? METERS_PER_MILE : METERS_PER_KM;
  const unitLabel =
    distanceUnit === 'miles'
      ? t('recordActivity.unitMi', { defaultValue: 'mi' })
      : t('recordActivity.unitKm', { defaultValue: 'km' });

  const { session, points } = useGpsRecording();
  const caloriesPerHour = useRecordingCaloriesPerHour(
    session?.activity ?? 'run',
    !!session
  );
  const heartRate = useRecordingHeartRate(session?.id ?? null);
  const [activity, setActivity] = useState<RecordingActivity>('run');
  const [busy, setBusy] = useState(false);
  const { isSupported: watchSupported, isPaired: watchPaired } =
    useWatchConnectivity();
  // Outdoors or indoors (a treadmill: no GPS), chosen first; then, for a walk
  // or run with a paired watch, which device records it. A ride is
  // phone-only.
  // A fitness test opens with the surface the last one was run on.
  const [indoor, setIndoor] = useState(route.params?.indoor === true);
  const [recordWith, setRecordWith] = useState<'phone' | 'watch'>('phone');
  // A fitness test is a plain outdoor phone-GPS run: the measurement comes
  // from the recording, so none of the other choices apply.
  const fitnessTestParam = route.params?.fitnessTest ?? null;
  const watchAvailable =
    !fitnessTestParam && watchSupported && watchPaired && activity !== 'ride';
  const onWatch = watchAvailable && recordWith === 'watch';
  // A treadmill test's incline: asked after Finish for a phone run, and before
  // Start for a watch run, which has no step afterwards to ask in.
  const [inclineText, setInclineText] = useState('1');
  const inclineValue =
    inclineText.trim() === '' ? null : parseDecimalInput(inclineText);
  const inclineInvalid =
    inclineValue !== null && inclineSpeedFactor(inclineValue) === null;
  // A test can be recorded by the watch, outdoors or on a treadmill; the phone
  // scores the run when it arrives.
  // iOS only for now: Wear OS ends a step on time alone and always reports
  // the plan as completed, so it cannot time a distance test.
  const testWatchAvailable =
    Platform.OS === 'ios' && watchSupported && watchPaired;
  const testOnWatch =
    !!fitnessTestParam && testWatchAvailable && recordWith === 'watch';
  // A saved route for the watch to follow, for an outdoor walk or run (optional).
  const [routeId, setRouteId] = useState('');
  const { routes: savedRoutes } = useRoutes();
  const routeChoiceShown = onWatch && !indoor;
  const { route: chosenRoute } = useRoute(routeChoiceShown ? routeId : '');
  const [autoPause, setAutoPause] = useState(true);
  const [audioCues, setAudioCues] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState(0);
  const [checkInMinutes, setCheckInMinutes] = useState(0);
  const [heartRateAlert, setHeartRateAlert] = useState(false);
  const [heartRateBand, setHeartRateBand] = useState<HeartRateBand | null>(
    null
  );
  const [workHeartRate, setWorkHeartRate] = useState<HeartRateTargetChoice>({
    enabled: false,
    band: null,
  });
  const [easyHeartRate, setEasyHeartRate] = useState<HeartRateTargetChoice>({
    enabled: false,
    band: null,
  });
  const [warmHeartRate, setWarmHeartRate] = useState<HeartRateTargetChoice>({
    enabled: false,
    band: null,
  });
  const [paceAlert, setPaceAlert] = useState(false);
  const [paceBand, setPaceBand] = useState<PaceBandChoice | null>(null);
  // The range last saved (seconds per km), shown until the person changes it.
  const [savedPaceBand, setSavedPaceBand] = useState<{
    minSecondsPerKm: number;
    maxSecondsPerKm: number;
  } | null>(null);
  const currentPaceBand =
    paceBand ??
    (savedPaceBand
      ? paceBandInUnit(savedPaceBand, distanceUnit)
      : defaultPaceBand(distanceUnit));
  const [intervalChoice, setIntervalChoice] = useState<IntervalChoice>('off');
  const [customIntervals, setCustomIntervals] = useState<IntervalOptions>(
    DEFAULT_CUSTOM_INTERVALS
  );
  const {
    status: storedProgram,
    enabled: programEnabled,
    loaded: programLoaded,
    effortSuggestion,
  } = useRunProgram();
  // The program only drives the screen while the person has it switched on.
  const programStatus = programEnabled ? storedProgram : null;
  const programWorkout = programStatus?.workout ?? null;
  // Today's program workout is chosen only when the person came here to do it
  // (the Diary card's Start, or Start today's workout); otherwise it is just
  // offered on its own card, because most recordings are a plain walk or run.
  const wantsProgramWorkout = route.params?.programWorkout === true;
  const [programApplied, setProgramApplied] = useState(false);
  if (wantsProgramWorkout && !programApplied && programLoaded) {
    setProgramApplied(true);
    if (programWorkout && programStatus) {
      setActivity(programStatus.program.activity);
      setIntervalChoice('program');
    }
  }
  // A program that ended or was left while it was chosen.
  if (intervalChoice === 'program' && programLoaded && !programWorkout) {
    setIntervalChoice('off');
  }
  // The run/walk presets are not offered for a walk or ride, so switching to
  // one drops a run/walk preset rather than leaving a choice the picker lacks.
  if (activity !== 'run') {
    const preset = INTERVAL_PRESETS.find((p) => p.id === intervalChoice);
    if (preset?.options.style === 'runWalk') setIntervalChoice('off');
  }
  // Optional pace ranges for a plan's fast and easy stretches, this run only.
  // Paces for tempo, marathon-pace and stride stretches, set from a recent race.
  const [effortPace, setEffortPace] = useState<Partial<
    Record<StepEffort, PaceBand>
  > | null>(null);
  const [workPace, setWorkPace] = useState<PaceTargetChoice>({
    enabled: false,
    band: null,
  });
  const [easyPace, setEasyPace] = useState<PaceTargetChoice>({
    enabled: false,
    band: null,
  });
  const [warmPace, setWarmPace] = useState<PaceTargetChoice>({
    enabled: false,
    band: null,
  });
  const workBand = workPace.band ?? defaultWorkPaceBand(distanceUnit);
  const easyBand = easyPace.band ?? defaultEasyPaceBand(distanceUnit);
  // Distance steps follow GPS distance, so going indoors drops a distance
  // plan: Custom goes back to timed work, a distance preset to no plan.
  if (indoor) {
    if (intervalChoice === 'custom') {
      if (usesWorkDistance(customIntervals)) {
        setCustomIntervals({
          ...customIntervals,
          workMeters: undefined,
          workUnit: undefined,
        });
      }
    } else {
      const preset = INTERVAL_PRESETS.find((p) => p.id === intervalChoice);
      if (preset && usesWorkDistance(preset.options)) setIntervalChoice('off');
    }
  }
  // A race with a goal time can be paced: outdoors on the phone, without an
  // interval plan that would tell the runner something else.
  const [pacerOn, setPacerOn] = useState(route.params?.raceId !== undefined);
  const [pacerRaceId, setPacerRaceId] = useState(route.params?.raceId ?? null);
  const { data: raceLog } = useRaces();
  const today = useToday();
  const pacerRaces = useMemo(
    () =>
      (raceLog?.races ?? [])
        .filter(
          (race) =>
            // The kept copy can be from an earlier day.
            race.race_date >= raceLog!.today &&
            race.race_date >= today &&
            !race.official_seconds &&
            buildRacePacePlan({
              distanceMeters: race.distance_km && race.distance_km * 1000,
              goalSeconds: race.goal_seconds,
              splitMeters: METERS_PER_KM,
            }) !== null
        )
        .sort((a, b) => a.race_date.localeCompare(b.race_date)),
    [raceLog, today]
  );
  const pacerRace =
    pacerRaces.find((race) => race.id === pacerRaceId) ?? pacerRaces[0] ?? null;
  const pacerAvailable =
    pacerRace !== null &&
    !fitnessTestParam &&
    activity === 'run' &&
    !indoor &&
    !onWatch &&
    intervalChoice === 'off';
  const pacing = pacerAvailable && pacerOn;
  const { plan: pacerPlan, courseMissing } = useRacePlan(
    pacing ? pacerRace : null,
    distanceUnit
  );
  const [warmOpen, setWarmOpen] = useState(false);
  const warmBand = warmPace.band ?? defaultWarmPaceBand(distanceUnit);
  const basePlan = useMemo<IntervalPlan | undefined>(() => {
    if (intervalChoice === 'off') return undefined;
    if (intervalChoice === 'program') return programWorkout?.plan;
    const plan =
      intervalChoice === 'custom'
        ? buildIntervalPlan(customIntervals)
        : (() => {
            const preset = INTERVAL_PRESETS.find(
              (p) => p.id === intervalChoice
            );
            return preset ? buildIntervalPlan(preset.options) : undefined;
          })();
    // A walk or ride has no running in it, so a run/walk plan must not say "Run".
    // A walk is named Brisk and Easy; a ride stays Fast and Easy.
    return plan && activity !== 'run' && plan.style === 'runWalk'
      ? { ...plan, style: activity === 'walk' ? 'briskWalk' : 'fastEasy' }
      : plan;
  }, [intervalChoice, customIntervals, programWorkout, activity]);
  const workHeartRateBand = workHeartRate.band ?? DEFAULT_WORK_HEART_RATE_BAND;
  const easyHeartRateBand = easyHeartRate.band ?? DEFAULT_EASY_HEART_RATE_BAND;
  const warmHeartRateBand = warmHeartRate.band ?? DEFAULT_WARM_HEART_RATE_BAND;
  const warmParts: string[] = [];
  if (warmPace.enabled) {
    warmParts.push(
      `${formatClock(warmBand.fastest)}–${formatClock(warmBand.slowest)}/${unitLabel}`
    );
  }
  if (warmHeartRate.enabled && watchAvailable) {
    warmParts.push(
      `${warmHeartRateBand.minBpm}–${warmHeartRateBand.maxBpm} ${t('recordActivity.unitBpm', { defaultValue: 'bpm' })}`
    );
  }
  const warmSummary =
    warmParts.length > 0
      ? warmParts.join(' · ')
      : t('recordActivity.warmRanges.off', { defaultValue: 'Off' });
  const currentHeartRateBand = heartRateBand ?? DEFAULT_HEART_RATE_BAND;
  // A Zone 2 step carries the person's Zone 2 range without a tap: the program
  // defines it, so it is not one of the suggestions offered for fast and easy ones.
  const zone2HeartRateBand = useZone2HeartRateBand();
  const intervalPlan = useMemo<IntervalPlan | undefined>(
    () =>
      basePlan
        ? applyHeartRateTargets(
            applyPaceTargets(basePlan, {
              work: workPace.enabled
                ? paceBandPerKm(workBand, distanceUnit)
                : null,
              easy: easyPace.enabled
                ? paceBandPerKm(easyBand, distanceUnit)
                : null,
              warm: warmPace.enabled
                ? paceBandPerKm(warmBand, distanceUnit)
                : null,
              byEffort: workPace.enabled
                ? (effortPace ?? undefined)
                : undefined,
            }),
            {
              work: workHeartRate.enabled ? workHeartRateBand : null,
              easy: easyHeartRate.enabled ? easyHeartRateBand : null,
              warm: warmHeartRate.enabled ? warmHeartRateBand : null,
              zone2: zone2HeartRateBand,
            }
          )
        : undefined,
    [
      basePlan,
      workPace.enabled,
      easyPace.enabled,
      warmPace.enabled,
      effortPace,
      workBand,
      easyBand,
      warmBand,
      distanceUnit,
      workHeartRate.enabled,
      easyHeartRate.enabled,
      warmHeartRate.enabled,
      workHeartRateBand,
      easyHeartRateBand,
      warmHeartRateBand,
      zone2HeartRateBand,
    ]
  );
  // Starting ranges for the plan's fast and easy stretches, offered with a tap.
  const showPlanTargets = intervalChoice !== 'off' && (!indoor || onWatch);
  // How the last two rated workouts felt re-paces the suggestions: two hard
  // ones slow every zone, two easy ones speed them up.
  const paceShift = zoneShiftForEffort(
    programEnabled ? effortSuggestion : null
  );
  const suggested = useSuggestedRanges(activity, showPlanTargets, paceShift);
  // Heat and humidity slow every pace range of an outdoor walk or run, per run
  // (on unless switched off). A fitness test is run as it is measured.
  const heatEligible =
    !session && !fitnessTestParam && !indoor && activity !== 'ride';
  const heat = useHeatConditions(heatEligible);
  const [adjustForHeat, setAdjustForHeat] = useState(true);
  const heatTooHot = heat?.adjustment.kind === 'noPaceTargets';
  const heatAdjustment =
    heatEligible &&
    adjustForHeat &&
    heat &&
    (heat.adjustment.kind === 'noPaceTargets' || heat.adjustment.percent > 0)
      ? heat.adjustment
      : null;
  const startPlan = useMemo(
    () =>
      intervalPlan && heatAdjustment
        ? adjustPlanPaceForHeat(intervalPlan, heatAdjustment)
        : intervalPlan,
    [intervalPlan, heatAdjustment]
  );
  const suggestedPaceChoice = useMemo(() => {
    if (!suggested.pace) return null;
    const perUnit = distanceUnit === 'miles' ? 1.609344 : 1;
    const choice = (band: {
      minSecondsPerKm: number;
      maxSecondsPerKm: number;
    }) => ({
      fastest: Math.round((band.minSecondsPerKm * perUnit) / 5) * 5,
      slowest: Math.round((band.maxSecondsPerKm * perUnit) / 5) * 5,
    });
    const efforts: Record<string, ReturnType<typeof choice>> = {};
    for (const effort of ['tempo', 'marathon', 'stride'] as const) {
      const band = suggested.byEffort?.[effort];
      if (band) efforts[effort] = choice(band);
    }
    return {
      work: choice(suggested.pace.work),
      easy: choice(suggested.pace.easy),
      warm: choice(suggested.pace.warm),
      sessions: suggested.pace.sessions,
      race: suggested.pace.race,
      fitnessTest: suggested.pace.fitnessTest,
      efforts,
    };
  }, [suggested.pace, suggested.byEffort, distanceUnit]);
  // Tempo, stride and marathon-pace ranges come from the latest fitness test or
  // the saved race; once it is
  // cleared or the activity changes, the ranges applied from it no longer apply.
  const [effortPaceSource, setEffortPaceSource] = useState(suggested.byEffort);
  if (effortPaceSource !== suggested.byEffort) {
    setEffortPaceSource(suggested.byEffort);
    setEffortPace(null);
  }
  const suggestedHeartRate = watchAvailable ? suggested.heartRate : null;
  const useSuggestedRangesNow = () => {
    if (suggestedPaceChoice) {
      setWorkPace({ enabled: true, band: suggestedPaceChoice.work });
      setEasyPace({ enabled: true, band: suggestedPaceChoice.easy });
      setWarmPace({ enabled: true, band: suggestedPaceChoice.warm });
      setEffortPace(suggested.byEffort);
    }
    if (suggestedHeartRate) {
      setWorkHeartRate({ enabled: true, band: suggestedHeartRate.work });
      setEasyHeartRate({ enabled: true, band: suggestedHeartRate.easy });
      setWarmHeartRate({ enabled: true, band: suggestedHeartRate.warm });
    }
  };
  // Seconds left before recording begins, or null when no countdown is running.
  const [countdownLeft, setCountdownLeft] = useState<number | null>(null);
  const [permissionProblem, setPermissionProblem] = useState<
    'denied' | 'services-disabled' | null
  >(null);
  const [now, setNow] = useState(() => Date.now());
  // Whether the check for a recording an earlier run left on disk has finished.
  // Until it has, the screen cannot tell "nothing recording" from "not loaded
  // yet", and would show Start for a moment before jumping to a live recording.
  const [ready, setReady] = useState(false);
  // Set when the person taps Start here, so a session that is already there
  // when the screen opens can be told apart from one started on this visit.
  const [startedHere, setStartedHere] = useState(false);
  // Null until the person types: the field then shows the step-based estimate,
  // and clearing it leaves it empty rather than bringing the estimate back.
  const [indoorDistanceText, setIndoorDistanceText] = useState<string | null>(
    null
  );
  // A change made before the stored preferences load must not be overwritten
  // by that read. Each flag is set in the control that changes it.
  const preferenceEdits = useRef({
    autoPause: false,
    audioCues: false,
    countdownSeconds: false,
    checkInMinutes: false,
    paceAlert: false,
    heartRateAlert: false,
  });

  // While a recording is going, the header names it ("Outdoor run"), so the
  // screen always says what is being recorded.
  const liveTitle = session
    ? session.fitnessTest
      ? fitnessTestName(t, session.fitnessTest)
      : recordingTitle(t, session.activity, session.indoor === true)
    : fitnessTestParam
      ? fitnessTestName(t, fitnessTestParam)
      : t('screens.recordActivity', { defaultValue: 'Record Activity' });
  const header = useScreenHeader({
    title: liveTitle,
    nativeTitle: liveTitle,
    left: { kind: 'back' },
  });

  // Pick up a recording an earlier run left behind (app killed mid-activity).
  useEffect(() => {
    let active = true;
    void getRecordingPreferences().then((preferences) => {
      if (!active) return;
      if (!preferenceEdits.current.autoPause) {
        setAutoPause(preferences.autoPause);
      }
      if (!preferenceEdits.current.audioCues) {
        setAudioCues(preferences.audioCues);
      }
      if (!preferenceEdits.current.checkInMinutes) {
        setCheckInMinutes(preferences.checkInMinutes);
      }
      if (!preferenceEdits.current.countdownSeconds) {
        setCountdownSeconds(preferences.countdownSeconds);
      }
      // Only the ranges come back: an alert is switched on per run.
      if (!preferenceEdits.current.heartRateAlert) {
        setHeartRateBand(preferences.heartRateBand ?? null);
      }
      if (!preferenceEdits.current.paceAlert) {
        setSavedPaceBand(preferences.paceBand ?? null);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void hydrate().finally(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const isLive = session?.status === 'recording';
  // A race clock keeps running through a pause, so its reading keeps moving.
  const racePending =
    session?.pacer !== undefined &&
    session.pacer.doneSeconds === undefined &&
    session.status !== 'finished';
  const ticking = isLive || racePending;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);

  // Each second, let a timed plan move on to its next step.
  const hasIntervals =
    Boolean(session?.intervals) || Boolean(session?.checkInMinutes);
  useEffect(() => {
    if (!isLive || !hasIntervals) return;
    void tickIntervals();
  }, [isLive, hasIntervals, now]);

  const summary = useMemo(() => summarizeRecording(points), [points]);
  // Tell the runner when a fitness test has reached its mark.
  const testType = session?.fitnessTest ?? null;
  const testComplete =
    testType !== null &&
    isLive &&
    fitnessTestProgress(
      testType,
      elapsedSeconds(session!, now),
      summary.distanceMeters
    ).complete;
  const cueTestComplete = Boolean(session?.audioCues);
  useEffect(() => {
    if (!testComplete) return;
    fireSuccessHaptic();
    if (cueTestComplete) {
      speakRecordingCue(
        t('fitnessTest.cue.complete', {
          defaultValue: 'Test complete. Slow down and finish.',
        })
      );
    }
  }, [testComplete, cueTestComplete, t]);
  const mapPoints = useMemo(
    () =>
      points.map((p) => ({
        t: new Date(p.t).toISOString(),
        lat: p.lat,
        lon: p.lon,
      })),
    [points]
  );
  const splits = useMemo(
    () =>
      session?.status === 'finished' ? computeSplits(points, unitMeters) : [],
    [points, session?.status, unitMeters]
  );
  const lapMarks = session?.laps;
  const sessionStatus = session?.status;
  const sessionFinishedAt = session?.finishedAt;
  const laps = useMemo(
    () =>
      sessionStatus === 'finished' && lapMarks && lapMarks.length > 0
        ? computeLaps(points, lapMarks, sessionFinishedAt ?? undefined)
        : [],
    [points, sessionStatus, sessionFinishedAt, lapMarks]
  );
  const lapBarsFor = useMemo(
    () => splitBars(laps, unitMeters),
    [laps, unitMeters]
  );

  const run = useCallback(
    async (work: () => Promise<void>, failure: string) => {
      setBusy(true);
      try {
        await work();
      } catch (error) {
        if (error instanceof RecordingPermissionError) {
          setPermissionProblem(error.reason);
        } else {
          addLog(`[GPS Recording] ${failure}: ${error}`, 'ERROR');
          Toast.show({
            type: 'error',
            text1: failure,
            text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
          });
        }
      } finally {
        setBusy(false);
      }
    },
    [t]
  );

  const runPaceBand = heatAdjustedBand(
    paceBandPerKm(currentPaceBand, distanceUnit),
    heatAdjustment
  );
  const handleStart = useCallback(
    () =>
      run(
        async () => {
          setPermissionProblem(null);
          if (fitnessTestParam && testOnWatch) {
            await startRunOnWatch({
              kind: 'run',
              place: indoor ? 'indoor' : 'outdoor',
              // The test is timed on the run's active time; auto-pause would
              // take time out of it.
              autoPause: false,
              voiceCues: audioCues,
              plan: buildWatchFitnessTestPlan(
                t,
                fitnessTestParam,
                indoor && !inclineInvalid ? inclineValue : null,
                indoor
              ),
            });
            navigation.navigate('WatchRunLive');
            return;
          }
          if (fitnessTestParam) {
            setStartedHere(true);
            await startRecording({
              activity: 'run',
              // The test is timed on the recording's own clock; auto-pause
              // would take time out of it.
              autoPause: false,
              audioCues: audioCues
                ? distanceUnit === 'miles'
                  ? 'miles'
                  : 'km'
                : undefined,
              indoor,
              fitnessTest: fitnessTestParam,
              notification: notificationText(t, 'run'),
            });
            return;
          }
          if (onWatch) {
            // A route that has not loaded must not quietly become a run with
            // no route.
            if (routeChoiceShown && routeId && !chosenRoute) {
              throw new Error('The chosen route has not loaded yet');
            }
            const meta =
              intervalChoice === 'program' && programStatus
                ? {
                    id: programStatus.program.id,
                    name: programTitle(t, programStatus.program),
                    program: {
                      id: programStatus.program.id,
                      index: programStatus.done,
                      activity: programStatus.program.activity,
                    },
                  }
                : {
                    id: intervalChoice,
                    name: t('recordActivity.watch.planName', {
                      defaultValue: 'Intervals',
                    }),
                  };
            await startRunOnWatch({
              kind: activity,
              place: indoor ? 'indoor' : 'outdoor',
              autoPause,
              voiceCues: audioCues,
              checkInMinutes,
              ...(paceAlert && runPaceBand ? { paceBand: runPaceBand } : {}),
              ...(heartRateAlert
                ? { heartRateBand: currentHeartRateBand }
                : {}),
              plan: startPlan
                ? buildWatchStartPlan(t, startPlan, meta)
                : undefined,
              ...(chosenRoute ? { route: chosenRoute } : {}),
            });
            // A heat override holds for one run only.
            setAdjustForHeat(true);
            navigation.navigate('WatchRunLive');
            return;
          }
          // Before the await: the session publishes inside startRecording, and
          // the "already recording" notice must not flash for one render.
          setStartedHere(true);
          await startRecording({
            activity,
            // Indoors there are no location fixes for it to judge by.
            // A race clock keeps running, so a race never pauses itself.
            autoPause: autoPause && !indoor && !pacing,
            audioCues: audioCues
              ? distanceUnit === 'miles'
                ? 'miles'
                : 'km'
              : undefined,
            intervals: startPlan,
            pacer:
              pacing && pacerPlan && pacerRace
                ? { plan: pacerPlan, raceName: raceName(t, pacerRace) }
                : undefined,
            checkInMinutes: audioCues ? checkInMinutes : 0,
            indoor,
            paceBand:
              paceAlert && !indoor && activity !== 'ride'
                ? runPaceBand
                : undefined,
            heartRateBand:
              heartRateAlert && !indoor && activity !== 'ride'
                ? currentHeartRateBand
                : undefined,
            program:
              intervalChoice === 'program' && programStatus && startPlan
                ? { id: programStatus.program.id, index: programStatus.done }
                : undefined,
            notification: notificationText(t, activity),
          });
        },
        t('recordActivity.errors.start', {
          defaultValue: 'Could not start recording',
        })
      ),
    [
      activity,
      audioCues,
      checkInMinutes,
      fitnessTestParam,
      testOnWatch,
      inclineValue,
      inclineInvalid,
      autoPause,
      pacing,
      pacerPlan,
      pacerRace,
      paceAlert,
      runPaceBand,
      heartRateAlert,
      currentHeartRateBand,
      distanceUnit,
      indoor,
      intervalChoice,
      startPlan,
      navigation,
      onWatch,
      chosenRoute,
      routeChoiceShown,
      routeId,
      programStatus,
      run,
      t,
    ]
  );
  // Counts down once a second, then starts. Each number is felt and, with
  // voice cues on, spoken.
  useEffect(() => {
    if (countdownLeft === null) return;
    fireSelectionHaptic();
    if (audioCues) speakRecordingCue(String(countdownLeft));
    const id = setTimeout(() => {
      if (countdownLeft - 1 === 0) {
        setCountdownLeft(null);
        void handleStart();
      } else {
        setCountdownLeft(countdownLeft - 1);
      }
    }, 1000);
    return () => clearTimeout(id);
  }, [countdownLeft, audioCues, handleStart]);

  const handleStartPress = useCallback(() => {
    if (countdownSeconds === 0) {
      void handleStart();
      return;
    }
    setPermissionProblem(null);
    if (audioCues) beginRecordingCues();
    setCountdownLeft(countdownSeconds);
  }, [audioCues, countdownSeconds, handleStart]);

  const cancelCountdown = useCallback(() => {
    setCountdownLeft(null);
    if (audioCues) stopRecordingCues();
  }, [audioCues]);

  const handleResume = useCallback(
    () =>
      run(
        () =>
          resumeRecording(notificationText(t, session?.activity ?? activity)),
        t('recordActivity.errors.resume', {
          defaultValue: 'Could not resume recording',
        })
      ),
    [activity, run, session?.activity, t]
  );

  const handleFinish = useCallback(
    () =>
      run(
        finishRecording,
        t('recordActivity.errors.finish', {
          defaultValue: 'Could not finish recording',
        })
      ),
    [run, t]
  );

  const [testTimeText, setTestTimeText] = useState<string | null>(null);
  const [testSplitText, setTestSplitText] = useState('');
  const [adjustForIncline, setAdjustForIncline] = useState(true);
  const handleDiscard = useCallback(() => {
    Alert.alert(
      t('recordActivity.discard.title', {
        defaultValue: 'Discard this activity?',
      }),
      t('recordActivity.discard.message', {
        defaultValue: 'The recorded route and stats will be deleted.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('recordActivity.discard.confirm', {
            defaultValue: 'Discard',
          }),
          style: 'destructive',
          onPress: () =>
            void run(
              async () => {
                await discardRecording({ discarded: true });
                // The screen stays mounted. A distance typed for this session
                // must not be offered as the next one's estimate.
                setIndoorDistanceText(null);
                setTestTimeText(null);
                setTestSplitText('');
                setInclineText('1');
                setAdjustForIncline(true);
                // Turning heat adjustment off holds for one run only.
                setAdjustForHeat(true);
              },
              t('recordActivity.errors.discard', {
                defaultValue: 'Could not discard recording',
              })
            ),
        },
      ]
    );
  }, [run, t]);

  const indoorEstimate = useIndoorDistanceEstimate(session);
  // The estimate counts steps through finishedAt, cooldown included, so a
  // timed test (Cooper, 30-minute) would be prefilled with too long a distance.
  const timedTest = testType === 'cooper' || testType === '30min';
  const estimateText =
    indoorEstimate && !timedTest
      ? ((indoorEstimate.distanceKm * METERS_PER_KM) / unitMeters).toFixed(2)
      : '';
  const shownDistanceText = indoorDistanceText ?? estimateText;
  const indoorDistance =
    shownDistanceText.trim() === ''
      ? null
      : parseDecimalInput(shownDistanceText);
  const indoorDistanceInvalid =
    indoorDistance !== null &&
    (!Number.isFinite(indoorDistance) || indoorDistance < 0);
  const preferencesHydrated = usePreferencesHydrated();
  const treadmillCorrectionEnabled = useAppPreferencesStore(
    (s) => s.treadmillCorrectionEnabled
  );
  const treadmillCorrectionPercent = useAppPreferencesStore(
    (s) => s.treadmillCorrectionPercent
  );
  // Only a figure the person typed is a treadmill reading; the prefilled
  // step estimate is already the phone's own measurement, so it is never
  // corrected. What is saved, and what the stride learns from, is the corrected
  // figure.
  const typedIndoorMeters =
    indoorDistanceText !== null &&
    indoorDistance !== null &&
    Number.isFinite(indoorDistance)
      ? indoorDistance * unitMeters
      : null;
  // The correction describes a treadmill, so it is for walks and runs only;
  // an indoor ride's figure comes from another machine and is kept as typed.
  const onTreadmill =
    session?.activity === 'walk' || session?.activity === 'run';
  const treadmillCorrection = useMemo(
    () => ({
      enabled: treadmillCorrectionEnabled && onTreadmill,
      percent: treadmillCorrectionPercent,
    }),
    [onTreadmill, treadmillCorrectionEnabled, treadmillCorrectionPercent]
  );
  const indoorCorrected =
    typedIndoorMeters !== null
      ? correctTreadmillDistance(typedIndoorMeters, treadmillCorrection)
      : null;
  const indoorDistanceKm =
    indoorCorrected?.applied === true
      ? indoorCorrected.correctedMeters / METERS_PER_KM
      : indoorDistance !== null && Number.isFinite(indoorDistance)
        ? (indoorDistance * unitMeters) / METERS_PER_KM
        : null;

  // A treadmill test's extra answers, asked after Finish.
  const testIndoor = session?.indoor === true;
  const testEnded = session?.status === 'finished';
  const indoorTestResult = useMemo(() => {
    if (!session || !testType || !testIndoor || !testEnded) return null;
    const splitValue =
      testSplitText.trim() === '' ? null : parseDecimalInput(testSplitText);
    const typedTime =
      testTimeText === null ? null : parseClockText(testTimeText);
    if (testTimeText !== null && typedTime === null) {
      return { ok: false as const, reason: 'badTime' as const };
    }
    return measureIndoorTest(testType, {
      activeSeconds: elapsedSeconds(session),
      distanceMeters:
        indoorDistanceKm === null ? null : indoorDistanceKm * METERS_PER_KM,
      timeSeconds: typedTime,
      // The split is read off the same treadmill as the total, so it takes
      // the same correction; otherwise the last 20 minutes would mix a
      // corrected total with a raw split.
      splitMeters:
        splitValue === null || !Number.isFinite(splitValue)
          ? null
          : correctTreadmillDistance(
              splitValue * unitMeters,
              treadmillCorrection
            ).correctedMeters,
      inclinePercent: inclineInvalid ? null : inclineValue,
      adjustForIncline,
    });
  }, [
    adjustForIncline,
    inclineInvalid,
    inclineValue,
    indoorDistanceKm,
    session,
    testEnded,
    testIndoor,
    testSplitText,
    testTimeText,
    testType,
    treadmillCorrection,
    unitMeters,
  ]);
  const testMeasurement: FitnessTestMeasurement | null = useMemo(() => {
    if (!testType || !testEnded) return null;
    if (testIndoor) {
      return indoorTestResult?.ok && !inclineInvalid
        ? indoorTestResult.measurement
        : null;
    }
    return measureFitnessTest(testType, points);
  }, [
    inclineInvalid,
    indoorTestResult,
    points,
    testEnded,
    testIndoor,
    testType,
  ]);
  const testOutcome = useMemo(
    () => (testMeasurement ? evaluateFitnessTest(testMeasurement) : null),
    [testMeasurement]
  );
  // The same test as measured, to show what the incline correction changed.
  const testRawOutcome = useMemo(
    () =>
      testMeasurement && testMeasurement.inclinePercent != null
        ? evaluateFitnessTest({ ...testMeasurement, adjustForIncline: false })
        : null,
    [testMeasurement]
  );
  const testProblem =
    testIndoor && indoorTestResult && !indoorTestResult.ok
      ? indoorTestResult.reason
      : null;
  // Only a test with a result is filed. One the result check refuses (a
  // treadmill 5K stopped after a few seconds) is saved as an ordinary run,
  // as the finished card says, rather than sent for the server to reject.
  const testToSave = testOutcome ? testMeasurement : null;

  /**
   * After a run was put in the upload queue: tell the person, show the
   * summary from what the phone measured and clear the recording.
   */
  const finishQueuedRun = useCallback(async () => {
    if (!session) return;
    const entryDate = toLocalDateString(new Date(session.startedAt));
    Toast.show({
      type: 'info',
      text1: t('offline.runSavedTitle', {
        defaultValue: 'Saved on this phone',
      }),
      text2: t('offline.runSavedMessage', {
        defaultValue: 'It uploads when your server can be reached.',
      }),
    });
    let summaryParams: RunSummaryParams | null = null;
    try {
      const heartRateSamples = await getHeartRateSamples().catch(() => []);
      summaryParams = {
        ...buildRunSummary({
          activity: session.activity,
          entryDate,
          distanceUnit,
          points,
          lapMarks: session.laps,
          avgHeartRate: averageHeartRate(heartRateSamples),
          heartRateSamples,
          program: null,
          entryId: null,
          clockSeconds: elapsedSeconds(session),
        }),
        waitingToUpload: true,
      };
    } catch (error) {
      addLog(
        `[GPS Recording] Could not build the summary: ${error}`,
        'WARNING'
      );
    }
    await discardRecording().catch((error: unknown) =>
      addLog(
        `[GPS Recording] Could not clear the recording: ${error}`,
        'WARNING'
      )
    );
    if (summaryParams) {
      navigation.replace('RunSummary', summaryParams);
    } else {
      navigation.goBack();
    }
  }, [distanceUnit, navigation, points, session, t]);

  const handleSave = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    try {
      // Refused while the recording bar is discarding this recording.
      beginRecordingSave(session.id);
      // A run is never queued under an account that signed in after it began.
      const askedUnder = accountGeneration();
      const savedIndoorDistanceKm = session.indoor
        ? testToSave?.type === '5k' && indoorDistanceKm === null
          ? FIVE_K_METERS / METERS_PER_KM
          : indoorDistanceKm
        : null;
      const savedIndoorEstimate = session.indoor ? indoorEstimate : null;
      const acceptedIndoorEstimate =
        session.indoor === true && indoorDistanceText === null;
      let saved: Awaited<ReturnType<typeof saveRecordedActivity>>;
      try {
        saved = await saveRecordedActivity(
          session,
          points,
          distanceUnit,
          savedIndoorDistanceKm,
          savedIndoorEstimate,
          acceptedIndoorEstimate
        );
      } catch (error) {
        // The server could not be reached: keep the run in the upload queue
        // and carry on, as the person's own Finish does for a workout. A
        // recording made with an entry id of its own can be queued after any
        // lost connection, a timeout included, because the server recognises
        // the repeat; an older one never after a timeout, which may have
        // created the entry already.
        // The save may have created the entry before it failed, and that is
        // recorded on the stored session, not on this closure's copy.
        const latestSession = getGpsRecordingSnapshot().session;
        const queueRun = async () =>
          (await queueRecordedRun({
            session: latestSession?.id === session.id ? latestSession : session,
            askedUnder,
            points,
            distanceUnit,
            indoorDistanceKm: savedIndoorDistanceKm,
            indoorEstimate: savedIndoorEstimate,
            acceptedIndoorEstimate,
            heartRate: await getHeartRateSamples().catch(() => []),
            appleZones: peekAppleWorkoutZones(session.id),
            fitnessTest:
              session.fitnessTest && testToSave
                ? {
                    test_type: testToSave.type,
                    test_date: toLocalDateString(new Date(session.startedAt)),
                    distance_meters: testToSave.distanceMeters,
                    duration_seconds: testToSave.durationSeconds,
                    split_distance_meters:
                      testToSave.splitDistanceMeters ?? null,
                    surface: session.indoor ? 'indoor' : 'outdoor',
                    incline_percent: session.indoor
                      ? (testToSave.inclinePercent ?? null)
                      : null,
                    incline_adjusted:
                      session.indoor === true &&
                      testToSave.inclinePercent != null &&
                      testToSave.adjustForIncline !== false,
                  }
                : null,
            programTick:
              session.program && planCompleted(session)
                ? {
                    programId: session.program.id,
                    index: session.program.index,
                  }
                : null,
          })) != null;
        const sameAccount = () => accountGeneration() === askedUnder;
        const queued = session.entryClientId
          ? serverMayBeDown(error) && sameAccount() && (await queueRun())
          : await queueAfterConnectionFailure(
              error,
              async () => sameAccount() && (await queueRun())
            );
        if (!queued) throw error;
        await finishQueuedRun();
        return;
      }
      // A completed fitness test is filed against the saved activity. A
      // failure throws like any save failure: the recording is kept, and the
      // retry reuses the saved activity and replaces the test, never doubling it.
      let savedTest: FitnessTestResponse | null = null;
      if (session.fitnessTest && testToSave) {
        savedTest = await saveFitnessTest({
          test_type: testToSave.type,
          test_date: toLocalDateString(new Date(session.startedAt)),
          distance_meters: testToSave.distanceMeters,
          duration_seconds: testToSave.durationSeconds,
          split_distance_meters: testToSave.splitDistanceMeters ?? null,
          exercise_entry_id: saved.entryId,
          surface: session.indoor ? 'indoor' : 'outdoor',
          incline_percent: session.indoor
            ? (testToSave.inclinePercent ?? null)
            : null,
          incline_adjusted:
            session.indoor === true &&
            testToSave.inclinePercent != null &&
            testToSave.adjustForIncline !== false,
        });
      }
      // Everything a Discard should undo is saved now. From here on a session
      // that is still around (a failed clear, the app killed before it) holds
      // a finished save, so a Discard must not delete its entry. Best effort:
      // the save itself went through, so nothing here reports it as failed.
      await markRecordingSaveComplete(session.id).catch((error: unknown) =>
        addLog(
          `[GPS Recording] Could not mark the save complete: ${error}`,
          'WARNING'
        )
      );
      // Ticks a program workout off only if the plan was followed to its end; a run cut short can be tried again. The day is the one the run
      // started on, so a run saved after midnight still counts for its own day.
      let program: RunSummaryParams['program'] = null;
      if (session.program && planCompleted(session)) {
        // The activity is already saved, so a failure here only costs the
        // tick: say so and carry on rather than failing the save.
        try {
          await completeProgramWorkout(
            session.program.id,
            session.program.index,
            toLocalDateString(new Date(session.startedAt)),
            saved.entryId
          );
          program = programSummary(
            t,
            queryClient.getQueryData<RunProgramResponse>(runProgramQueryKey),
            toLocalDateString(new Date()),
            (workoutStatus) => programWorkoutLabel(t, workoutStatus),
            session.program.index
          );
        } catch (error) {
          addLog(
            `[Run Program] Could not tick off the workout: ${error}`,
            'WARNING'
          );
          Toast.show({
            type: 'info',
            text1: t('recordActivity.program.tickFailed', {
              defaultValue: 'Activity saved, program not updated',
            }),
            text2: t('recordActivity.program.tickFailedHint', {
              defaultValue:
                'Use "Count it" on the Diary card to tick the workout off.',
            }),
          });
        }
      }
      invalidateExerciseCache(queryClient, saved.entryDate);
      const { wornOutShoe } = saved;
      if (wornOutShoe) {
        promptToRetireShoe(t, wornOutShoe, () =>
          updateShoe.mutate({
            id: wornOutShoe.id,
            data: { status: 'retired' },
          })
        );
      }
      // The activity is filed. Nothing after this may report the save as
      // failed, or the person would be told to try again for no reason.
      let summaryParams: RunSummaryParams | null = null;
      try {
        const heartRateSamples = await getHeartRateSamples().catch(() => []);
        summaryParams = buildRunSummary({
          activity: session.activity,
          entryDate: saved.entryDate,
          distanceUnit,
          points,
          lapMarks: session.laps,
          avgHeartRate: averageHeartRate(heartRateSamples),
          heartRateSamples,
          program,
          entryId: saved.entryId,
          form: saved.form,
          clockSeconds: elapsedSeconds(session),
        });
      } catch (error) {
        addLog(
          `[GPS Recording] Could not build the summary: ${error}`,
          'WARNING'
        );
      }
      await discardRecording().catch((error: unknown) =>
        addLog(
          `[GPS Recording] Could not clear the recording: ${error}`,
          'WARNING'
        )
      );
      if (savedTest) {
        navigation.replace('FitnessTestResult', { id: savedTest.id });
      } else if (summaryParams) {
        navigation.replace('RunSummary', summaryParams);
      } else {
        navigation.goBack();
      }
    } catch (error) {
      addLog(`[GPS Recording] Save failed: ${error}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('recordActivity.errors.save', {
          defaultValue: 'Could not save activity',
        }),
        text2: t('recordActivity.errors.saveHint', {
          defaultValue: 'Your recording is kept on this phone. Try again.',
        }),
      });
    } finally {
      endRecordingSave(session.id);
      setBusy(false);
    }
  }, [
    distanceUnit,
    finishQueuedRun,
    indoorDistanceKm,
    indoorDistanceText,
    indoorEstimate,
    navigation,
    points,
    queryClient,
    session,
    t,
    testToSave,
    updateShoe,
  ]);

  const number = (value: number, digits = 2) =>
    formatLocalizedNumber(value, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });

  const body = (() => {
    if (!ready) {
      return (
        <View
          testID="record-activity-loading"
          className="items-center justify-center py-16"
        >
          <ActivityIndicator />
        </View>
      );
    }
    if (!session && countdownLeft !== null) {
      return (
        <View className="items-center py-16">
          <Text
            className="text-text-primary text-8xl font-bold"
            accessibilityLiveRegion="assertive"
          >
            {countdownLeft}
          </Text>
          <Text className="text-text-secondary text-sm mt-2 mb-8">
            {t('recordActivity.countdown.getReady', {
              defaultValue: 'Get ready',
            })}
          </Text>
          <Button variant="outline" onPress={cancelCountdown}>
            {t('recordActivity.countdown.cancel', { defaultValue: 'Cancel' })}
          </Button>
        </View>
      );
    }
    if (!session && fitnessTestParam) {
      return (
        <FitnessTestSetup
          type={fitnessTestParam}
          indoor={indoor}
          onIndoorChange={setIndoor}
          suggestedFromLast={
            route.params?.indoor !== undefined && route.params.indoor === indoor
          }
          recordWith={testWatchAvailable ? recordWith : undefined}
          onRecordWithChange={setRecordWith}
          inclineText={inclineText}
          onInclineTextChange={setInclineText}
          inclineInvalid={testOnWatch && indoor && inclineInvalid}
          audioCues={audioCues}
          onAudioCuesChange={(value) => {
            preferenceEdits.current.audioCues = true;
            setAudioCues(value);
            void setRecordingPreference('audioCues', value);
          }}
          busy={busy}
          permissionProblem={permissionProblem}
          onStart={handleStartPress}
          onOpenSettings={() => void Linking.openSettings()}
        />
      );
    }
    if (!session) {
      return (
        <>
          <Text className="text-text-secondary text-sm mb-3">
            {indoor
              ? t('recordActivity.introIndoor', {
                  defaultValue:
                    'Record a treadmill or other indoor session. No GPS is used, and you can enter the distance your machine shows when you finish.',
                })
              : t('recordActivity.intro', {
                  defaultValue:
                    'Record a walk, run or ride with your phone’s GPS. Recording continues with the screen locked.',
                })}
          </Text>
          <SegmentedControl<RecordingActivity>
            segments={[
              {
                key: 'walk',
                label: t('recordActivity.activity.walk', {
                  defaultValue: 'Walk',
                }),
              },
              {
                key: 'run',
                label: t('recordActivity.activity.run', {
                  defaultValue: 'Run',
                }),
              },
              {
                key: 'ride',
                label: t('recordActivity.activity.ride', {
                  defaultValue: 'Ride',
                }),
              },
            ]}
            activeKey={activity}
            onSelect={setActivity}
          />
          <View className="mt-3">
            <SegmentedControl<'outdoor' | 'indoor'>
              segments={[
                {
                  key: 'outdoor',
                  label: t('recordActivity.location.outdoor', {
                    defaultValue: 'Outdoor',
                  }),
                },
                {
                  key: 'indoor',
                  label: t('recordActivity.location.indoor', {
                    defaultValue: 'Indoor',
                  }),
                },
              ]}
              activeKey={indoor ? 'indoor' : 'outdoor'}
              onSelect={(key) => setIndoor(key === 'indoor')}
            />
          </View>
          {watchAvailable ? (
            <View className="bg-surface rounded-xl p-4 mt-4">
              <Text className="text-text-primary text-sm font-semibold mb-1">
                {t('recordActivity.watch.title', {
                  defaultValue: 'Record with',
                })}
              </Text>
              <Text className="text-text-secondary text-xs mb-2">
                {recordWith === 'phone'
                  ? indoor
                    ? t('recordActivity.watch.phoneIndoorHint', {
                        defaultValue:
                          'Your phone counts your steps to estimate the distance. Correct it to the treadmill’s figure afterwards.',
                      })
                    : t('recordActivity.watch.phoneHint', {
                        defaultValue:
                          'Your phone’s GPS records the route and distance.',
                      })
                  : indoor
                    ? t('recordActivity.watch.indoorHint', {
                        defaultValue:
                          'Your watch counts steps and estimates the distance. Correct it to the treadmill’s figure afterwards.',
                      })
                    : t('recordActivity.watch.outdoorHint', {
                        defaultValue:
                          'Your watch records it with its own GPS and heart rate sensor. Your phone can stay behind.',
                      })}
              </Text>
              <SegmentedControl<'phone' | 'watch'>
                segments={[
                  {
                    key: 'phone',
                    label: indoor
                      ? t('recordActivity.watch.phoneIndoor', {
                          defaultValue: 'Phone',
                        })
                      : t('recordActivity.watch.phone', {
                          defaultValue: 'Phone GPS',
                        }),
                  },
                  {
                    key: 'watch',
                    label: indoor
                      ? t('recordActivity.watch.watchIndoor', {
                          defaultValue: 'Watch',
                        })
                      : t('recordActivity.watch.outdoor', {
                          defaultValue: 'Watch GPS',
                        }),
                  },
                ]}
                activeKey={recordWith}
                onSelect={setRecordWith}
              />
            </View>
          ) : null}
          {routeChoiceShown && savedRoutes.length > 0 ? (
            <View className="bg-surface rounded-xl p-4 mt-4">
              <Text className="text-text-primary text-sm font-semibold mb-1">
                {t('recordActivity.route.title', { defaultValue: 'Route' })}
              </Text>
              <Text className="text-text-secondary text-xs mb-2">
                {t('recordActivity.route.watchHint', {
                  defaultValue:
                    'Your watch shows the line and buzzes at each turn.',
                })}
              </Text>
              <BottomSheetPicker<string>
                value={routeId}
                title={t('recordActivity.route.title', {
                  defaultValue: 'Route',
                })}
                options={[
                  {
                    label: t('recordActivity.route.none', {
                      defaultValue: 'No route',
                    }),
                    value: '',
                  },
                  ...savedRoutes.map((saved) => ({
                    label: `${saved.name} · ${formatRouteDistance(saved.distanceM, distanceUnit)}`,
                    value: saved.id,
                  })),
                ]}
                onSelect={setRouteId}
              />
            </View>
          ) : null}
          {pacerAvailable ? (
            <RacePacerSetup
              races={pacerRaces}
              race={pacerRace}
              plan={pacerPlan}
              courseMissing={courseMissing}
              unit={distanceUnit}
              enabled={pacerOn}
              onEnabledChange={setPacerOn}
              onRace={setPacerRaceId}
            />
          ) : null}
          {/* A phone indoors has no location fixes for auto-pause; the
              watch judges by its step counter, so it keeps the switch. */}
          {(indoor && !onWatch) || pacing ? null : (
            <RecordingSwitchRow
              testID="auto-pause-switch"
              title={t('recordActivity.autoPause.title', {
                defaultValue: 'Auto-pause',
              })}
              description={t('recordActivity.autoPause.description', {
                defaultValue:
                  'Pauses the clock when you stop and carries on when you move.',
              })}
              value={autoPause}
              onValueChange={(value) => {
                preferenceEdits.current.autoPause = true;
                setAutoPause(value);
                void setRecordingPreference('autoPause', value);
              }}
            />
          )}
          <RecordingSwitchRow
            testID="audio-cues-switch"
            title={t('recordActivity.audioCues.title', {
              defaultValue: 'Voice cues',
            })}
            description={t('recordActivity.audioCues.description', {
              defaultValue:
                'Speaks your time at each kilometer or mile, and when you pause or resume.',
            })}
            value={audioCues}
            onValueChange={(value) => {
              preferenceEdits.current.audioCues = true;
              setAudioCues(value);
              void setRecordingPreference('audioCues', value);
            }}
          />
          {/* The watch speaks with its own voice. */}
          {audioCues && !onWatch ? <RecordingVoiceCard /> : null}
          {audioCues ? (
            <CheckInCard
              minutes={checkInMinutes}
              onChange={(minutes) => {
                preferenceEdits.current.checkInMinutes = true;
                setCheckInMinutes(minutes);
                void setCheckInPreference(minutes);
              }}
            />
          ) : null}
          {/* A phone indoors has no GPS pace to judge by; the watch has its own. */}
          {(!indoor || onWatch) && activity !== 'ride' ? (
            <PaceBandCard
              enabled={paceAlert && heatAdjustment?.kind !== 'noPaceTargets'}
              onEnabledChange={(value) => {
                preferenceEdits.current.paceAlert = true;
                setPaceAlert(value);
                if (value) {
                  void setPaceBandPreference(
                    paceBandPerKm(currentPaceBand, distanceUnit)
                  );
                  // Too hot to run to pace: turning the alert on anyway keeps
                  // the ranges as set instead of dropping them.
                  if (heatTooHot) setAdjustForHeat(false);
                }
              }}
              band={currentPaceBand}
              onBandChange={(next) => {
                preferenceEdits.current.paceAlert = true;
                setPaceBand(next);
                void setPaceBandPreference(paceBandPerKm(next, distanceUnit));
              }}
              unit={distanceUnit}
            />
          ) : null}
          {heatEligible ? <RunWindowCard todayOnly className="mt-4" /> : null}
          {heatEligible && heat ? (
            <HeatPaceCard
              heat={heat}
              enabled={adjustForHeat}
              onEnabledChange={(value) => {
                setAdjustForHeat(value);
                // Above the chart's top line the run has no pace targets, so
                // the pace alert goes off with them.
                if (value && heatTooHot) setPaceAlert(false);
              }}
            />
          ) : null}
          {/* Heart rate comes from the Apple Watch, so needs one paired. */}
          {watchAvailable && (!indoor || onWatch) ? (
            <HeartRateBandCard
              enabled={heartRateAlert}
              onEnabledChange={(value) => {
                preferenceEdits.current.heartRateAlert = true;
                setHeartRateAlert(value);
                if (value)
                  void setHeartRateBandPreference(currentHeartRateBand);
              }}
              band={currentHeartRateBand}
              onBandChange={(next) => {
                preferenceEdits.current.heartRateAlert = true;
                setHeartRateBand(next);
                void setHeartRateBandPreference(next);
              }}
            />
          ) : null}
          <View className="bg-surface rounded-xl p-4 mt-4">
            <Text className="text-text-primary text-sm font-semibold mb-2">
              {t('recordActivity.countdown.title', {
                defaultValue: 'Start countdown',
              })}
            </Text>
            <SegmentedControl<string>
              segments={COUNTDOWN_CHOICES.map((seconds) => ({
                key: String(seconds),
                label:
                  seconds === 0
                    ? t('recordActivity.countdown.off', {
                        defaultValue: 'Off',
                      })
                    : t('recordActivity.countdown.seconds', {
                        seconds,
                        defaultValue: '{{seconds}} s',
                      }),
              }))}
              activeKey={String(countdownSeconds)}
              onSelect={(key) => {
                const seconds = Number(key);
                preferenceEdits.current.countdownSeconds = true;
                setCountdownSeconds(seconds);
                void setCountdownPreference(seconds);
              }}
            />
          </View>
          <RunProgramSelect
            status={programStatus}
            loaded={programLoaded}
            selected={intervalChoice === 'program'}
            onSelect={() => {
              setActivity(programStatus?.program.activity ?? 'run');
              setIntervalChoice('program');
            }}
            onManage={() => navigation.navigate('RunPrograms')}
          />
          <IntervalSetup
            programLabel={
              programStatus?.workout
                ? programWorkoutLabel(t, programStatus)
                : undefined
            }
            choice={intervalChoice}
            onChoice={setIntervalChoice}
            custom={customIntervals}
            onCustom={setCustomIntervals}
            activity={activity}
            distanceAllowed={!indoor}
            milesAvailable={distanceUnit === 'miles'}
          />
          {/* A plan can hold a pace in its fast and easy stretches and its warm-up and cool-down. */}
          {showPlanTargets ? (
            <>
              <SuggestedRangesCard
                unit={distanceUnit}
                pace={suggestedPaceChoice}
                heartRate={suggestedHeartRate}
                onUse={useSuggestedRangesNow}
              />
              <PaceBandCard
                testIDPrefix="work-pace"
                title={t('recordActivity.paceBand.workTitle', {
                  defaultValue: 'Fast stretch pace',
                })}
                description={t('recordActivity.paceBand.workDescription', {
                  defaultValue:
                    'Alerts you when a fast stretch is outside this range.',
                })}
                enabled={workPace.enabled}
                onEnabledChange={(enabled) =>
                  setWorkPace((current) => ({ ...current, enabled }))
                }
                band={workBand}
                onBandChange={(band) =>
                  setWorkPace((current) => ({ ...current, band }))
                }
                unit={distanceUnit}
              />
              <PaceBandCard
                testIDPrefix="easy-pace"
                title={t('recordActivity.paceBand.easyTitle', {
                  defaultValue: 'Easy stretch pace',
                })}
                description={t('recordActivity.paceBand.easyDescription', {
                  defaultValue:
                    'Alerts you when an easy stretch is outside this range.',
                })}
                enabled={easyPace.enabled}
                onEnabledChange={(enabled) =>
                  setEasyPace((current) => ({ ...current, enabled }))
                }
                band={easyBand}
                onBandChange={(band) =>
                  setEasyPace((current) => ({ ...current, band }))
                }
                unit={distanceUnit}
              />
              {watchAvailable ? (
                <>
                  <HeartRateBandCard
                    testIDPrefix="work-hr"
                    title={t('recordActivity.heartRateBand.workTitle', {
                      defaultValue: 'Fast stretch heart rate',
                    })}
                    description={t(
                      'recordActivity.heartRateBand.workDescription',
                      {
                        defaultValue:
                          'Alerts you when your heart rate in a fast stretch is outside this range.',
                      }
                    )}
                    enabled={workHeartRate.enabled}
                    onEnabledChange={(enabled) =>
                      setWorkHeartRate((current) => ({ ...current, enabled }))
                    }
                    band={workHeartRateBand}
                    onBandChange={(band) =>
                      setWorkHeartRate((current) => ({ ...current, band }))
                    }
                  />
                  <HeartRateBandCard
                    testIDPrefix="easy-hr"
                    title={t('recordActivity.heartRateBand.easyTitle', {
                      defaultValue: 'Easy stretch heart rate',
                    })}
                    description={t(
                      'recordActivity.heartRateBand.easyDescription',
                      {
                        defaultValue:
                          'Alerts you when your heart rate in an easy stretch is outside this range.',
                      }
                    )}
                    enabled={easyHeartRate.enabled}
                    onEnabledChange={(enabled) =>
                      setEasyHeartRate((current) => ({ ...current, enabled }))
                    }
                    band={easyHeartRateBand}
                    onBandChange={(band) =>
                      setEasyHeartRate((current) => ({ ...current, band }))
                    }
                  />
                </>
              ) : null}
              <View className="bg-surface rounded-xl px-4 mt-4">
                <ProgramActionRow
                  testID="warm-ranges-toggle"
                  label={t('recordActivity.warmRanges.title', {
                    defaultValue: 'Warm-up and cool-down',
                  })}
                  hint={warmSummary}
                  onPress={() => setWarmOpen((open) => !open)}
                />
              </View>
              {warmOpen ? (
                <>
                  <PaceBandCard
                    testIDPrefix="warm-pace"
                    title={t('recordActivity.paceBand.warmTitle', {
                      defaultValue: 'Warm-up and cool-down pace',
                    })}
                    description={t('recordActivity.paceBand.warmDescription', {
                      defaultValue:
                        'Alerts you when the warm-up or cool-down is outside this range.',
                    })}
                    enabled={warmPace.enabled}
                    onEnabledChange={(enabled) =>
                      setWarmPace((current) => ({ ...current, enabled }))
                    }
                    band={warmBand}
                    onBandChange={(band) =>
                      setWarmPace((current) => ({ ...current, band }))
                    }
                    unit={distanceUnit}
                  />
                  {watchAvailable ? (
                    <HeartRateBandCard
                      testIDPrefix="warm-hr"
                      title={t('recordActivity.heartRateBand.warmTitle', {
                        defaultValue: 'Warm-up and cool-down heart rate',
                      })}
                      description={t(
                        'recordActivity.heartRateBand.warmDescription',
                        {
                          defaultValue:
                            'Alerts you when your heart rate in the warm-up or cool-down is outside this range.',
                        }
                      )}
                      enabled={warmHeartRate.enabled}
                      onEnabledChange={(enabled) =>
                        setWarmHeartRate((current) => ({ ...current, enabled }))
                      }
                      band={warmHeartRateBand}
                      onBandChange={(band) =>
                        setWarmHeartRate((current) => ({ ...current, band }))
                      }
                    />
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          {permissionProblem ? (
            <View className="bg-surface rounded-xl p-4 mt-4">
              <Text className="text-text-primary text-sm mb-3">
                {permissionProblem === 'denied'
                  ? t('recordActivity.permission.denied', {
                      defaultValue:
                        'SparkyFitness needs location access to record your route. You can allow it in Settings.',
                    })
                  : t('recordActivity.permission.servicesOff', {
                      defaultValue:
                        'Location services are turned off. Turn them on in Settings to record.',
                    })}
              </Text>
              <Button
                variant="outline"
                onPress={() => void Linking.openSettings()}
              >
                {t('recordActivity.permission.openSettings', {
                  defaultValue: 'Open Settings',
                })}
              </Button>
            </View>
          ) : null}
          {Platform.OS === 'android' && !indoor ? (
            <View className="bg-surface rounded-xl p-4 mt-4">
              <Text className="text-text-primary text-sm font-semibold mb-1">
                {t('recordActivity.androidTips.title', {
                  defaultValue: 'Recording with the screen off',
                })}
              </Text>
              <Text className="text-text-secondary text-sm mb-3">
                {t('recordActivity.androidTips.body', {
                  defaultValue:
                    'Some phones stop apps that run in the background. If a recording has gaps, set SparkyFitness to “Unrestricted” in the phone’s battery settings.',
                })}
              </Text>
              <Button
                variant="link"
                onPress={() =>
                  void Linking.openURL('https://dontkillmyapp.com')
                }
              >
                {t('recordActivity.androidTips.link', {
                  defaultValue: 'Phone-specific steps',
                })}
              </Button>
            </View>
          ) : null}
          <Button className="mt-6" loading={busy} onPress={handleStartPress}>
            {t('recordActivity.start', { defaultValue: 'Start' })}
          </Button>
        </>
      );
    }

    const active = elapsedSeconds(session, now);
    const distance = summary.distanceMeters;
    const avgPace = paceSecondsPerUnit(
      distance,
      summary.activeSeconds,
      unitMeters
    );
    const currentPace = currentPaceSecondsPerUnit(points, unitMeters);
    const elevation =
      distanceUnit === 'miles'
        ? summary.elevationGainMeters * FEET_PER_METER
        : summary.elevationGainMeters;
    const elevationUnit =
      distanceUnit === 'miles'
        ? t('recordActivity.unitFt', { defaultValue: 'ft' })
        : t('recordActivity.unitM', { defaultValue: 'm' });
    const isRide = session.activity === 'ride';
    const rate = rateDisplay(t, isRide, distanceUnit);
    const finished = session.status === 'finished';
    const intervalPos = session.intervals
      ? intervalPosition(session.intervals.plan, active, {
          cursor: session.intervals.cursor,
          meters: distance,
        })
      : null;
    const pacerReading = readRacePacer(session, distance, now);
    const indoorSession = session.indoor === true;
    const kcal = estimateRecordingKcal(caloriesPerHour, active);
    // Still running from before this visit (or from earlier in it): say when it
    // began so a leftover recording is never mistaken for a new one.
    const carriedOver = !startedHere && !finished;

    return (
      <>
        {carriedOver ? (
          <View className="bg-surface rounded-xl p-4 mb-4">
            <Text className="text-text-primary text-sm">
              {t('recordActivity.carriedOver', {
                defaultValue:
                  'This recording started at {{time}} and was still running on this phone.',
                time: new Date(session.startedAt).toLocaleTimeString(
                  getAppLocale(),
                  { hour: 'numeric', minute: '2-digit' }
                ),
              })}
            </Text>
          </View>
        ) : null}
        {indoorSession ? null : points.length > 1 ? (
          <View className="mb-4">
            <RouteMap
              points={mapPoints}
              accessibilityLabel={t('recordActivity.routeA11y', {
                defaultValue: 'Map of your route so far',
              })}
            />
          </View>
        ) : (
          <View className="bg-surface rounded-xl p-4 mb-4 items-center">
            <ActivityIndicator />
            <Text className="text-text-muted text-sm mt-2">
              {t('recordActivity.waitingForGps', {
                defaultValue: 'Waiting for a GPS fix…',
              })}
            </Text>
          </View>
        )}
        {indoorSession || finished ? null : (
          <View className="items-center mb-2">
            <GpsSignalBadge />
          </View>
        )}
        <View className="items-center mb-4">
          <Text className="text-text-muted text-xs">
            {session.status === 'paused'
              ? session.autoPaused
                ? t('recordActivity.status.autoPaused', {
                    defaultValue: 'Auto-paused',
                  })
                : t('recordActivity.status.paused', { defaultValue: 'Paused' })
              : finished
                ? t('recordActivity.status.finished', {
                    defaultValue: 'Finished',
                  })
                : t('recordActivity.time', { defaultValue: 'Time' })}
          </Text>
          <Text
            className="text-text-primary text-5xl font-bold"
            accessibilityLabel={formatClock(active)}
          >
            {formatClock(active)}
          </Text>
        </View>
        {session.pacer && pacerReading ? (
          <RacePacerCard
            pacer={session.pacer}
            reading={pacerReading}
            unit={distanceUnit}
            onMarker={(meters) => void markRaceMarker(meters)}
          />
        ) : null}
        {session.intervals && intervalPos && !finished ? (
          <IntervalCard
            plan={session.intervals.plan}
            position={intervalPos}
            heartRate={heartRate}
            heartRateSource={watchAvailable}
          />
        ) : null}
        {session.fitnessTest ? (
          finished ? (
            <FitnessTestFinishedCard
              type={session.fitnessTest}
              outcome={testOutcome}
              unit={distanceUnit}
              problem={testProblem}
              adjustment={
                testOutcome &&
                testRawOutcome &&
                testMeasurement?.inclinePercent != null &&
                testMeasurement.adjustForIncline !== false &&
                testRawOutcome.resultValue !== testOutcome.resultValue
                  ? {
                      incline: formatLocalizedNumber(
                        testMeasurement.inclinePercent,
                        { maximumFractionDigits: 1 }
                      ),
                      raw: fitnessTestResultText(
                        t,
                        {
                          test_type: testOutcome.type,
                          result_value: testRawOutcome.resultValue,
                        },
                        distanceUnit
                      ),
                      adjusted: fitnessTestResultText(
                        t,
                        {
                          test_type: testOutcome.type,
                          result_value: testOutcome.resultValue,
                        },
                        distanceUnit
                      ),
                    }
                  : null
              }
            />
          ) : (
            <FitnessTestCard
              type={session.fitnessTest}
              activeSeconds={active}
              distanceMeters={distance}
              unit={distanceUnit}
              indoor={indoorSession}
            />
          )
        ) : null}
        {indoorSession ? null : (
          <>
            <View className="flex-row flex-wrap gap-y-2 mb-3">
              <Stat
                label={t('recordActivity.distance', {
                  defaultValue: 'Distance',
                })}
                value={number(distance / unitMeters)}
                unit={unitLabel}
              />
              <Stat
                label={
                  isRide
                    ? t('recordActivity.avgSpeed', {
                        defaultValue: 'Avg speed',
                      })
                    : t('recordActivity.avgPace', { defaultValue: 'Avg pace' })
                }
                value={rate.format(avgPace)}
                unit={rate.unit}
              />
            </View>
            <View className="flex-row flex-wrap gap-y-2 mb-4">
              {finished ? (
                <Stat
                  label={t('recordActivity.elevationLoss', {
                    defaultValue: 'Elevation loss',
                  })}
                  value={number(
                    distanceUnit === 'miles'
                      ? summary.elevationLossMeters * FEET_PER_METER
                      : summary.elevationLossMeters,
                    0
                  )}
                  unit={elevationUnit}
                />
              ) : (
                <Stat
                  label={
                    isRide
                      ? t('recordActivity.speed', { defaultValue: 'Speed' })
                      : t('recordActivity.currentPace', {
                          defaultValue: 'Pace',
                        })
                  }
                  value={rate.format(currentPace)}
                  unit={rate.unit}
                />
              )}
              <Stat
                label={t('recordActivity.elevationGain', {
                  defaultValue: 'Elevation gain',
                })}
                value={number(elevation, 0)}
                unit={elevationUnit}
              />
            </View>
          </>
        )}
        {kcal != null || (heartRate != null && !finished) ? (
          <View className="flex-row flex-wrap gap-y-2 mb-4">
            {kcal != null ? (
              <Stat
                label={t('recordActivity.calories', {
                  defaultValue: 'Calories (est.)',
                })}
                value={formatEnergyNumber(kcal, energyUnit)}
                unit={energyUnitLabel(energyUnit, t)}
              />
            ) : null}
            {heartRate != null && !finished ? (
              <Stat
                label={t('recordActivity.heartRate', {
                  defaultValue: 'Heart rate',
                })}
                value={number(heartRate, 0)}
                unit={t('recordActivity.unitBpm', { defaultValue: 'bpm' })}
              />
            ) : null}
          </View>
        ) : null}
        {finished && laps.length > 0 ? (
          <View className="bg-surface rounded-xl p-4 mb-4">
            <Text className="text-text-primary text-base font-bold mb-2">
              {t('recordActivity.laps', { defaultValue: 'Laps' })}
            </Text>
            {laps.map((lap, i) => (
              <SplitRow
                key={lap.index}
                label={t('recordActivity.lapLabel', {
                  defaultValue: 'Lap {{number}}',
                  number: lap.index,
                })}
                detail={`${number(lap.distanceMeters / unitMeters, 2)} ${unitLabel} · ${formatClock(lap.durationSeconds)}`}
                pace={rate.text(
                  paceSecondsPerUnit(
                    lap.distanceMeters,
                    lap.durationSeconds,
                    unitMeters
                  )
                )}
                fraction={lapBarsFor[i].fraction}
                fastest={lapBarsFor[i].fastest}
                fastestLabel={t('recordActivity.fastest', {
                  defaultValue: 'Fastest',
                })}
              />
            ))}
          </View>
        ) : null}
        {finished && splits.length > 0 ? (
          <View className="bg-surface rounded-xl p-4 mb-4">
            <Text className="text-text-primary text-base font-bold mb-2">
              {t('recordActivity.splits', { defaultValue: 'Splits' })}
            </Text>
            <SplitsTable
              splits={splits}
              unitMeters={unitMeters}
              unit={distanceUnit}
              asSpeed={isRide}
            />
          </View>
        ) : null}
        {finished && indoorSession ? (
          <View className="bg-surface rounded-xl p-4 mb-4">
            <Text className="text-text-primary text-base font-bold mb-1">
              {t('recordActivity.indoorDistance.title', {
                defaultValue: 'Distance',
              })}
            </Text>
            <Text className="text-text-secondary text-sm mb-3">
              {indoorEstimate
                ? indoorEstimate.calibrated
                  ? t('recordActivity.indoorDistance.estimateLearned', {
                      count: indoorEstimate.steps,
                      formattedCount: formatLocalizedNumber(
                        indoorEstimate.steps,
                        {
                          maximumFractionDigits: 0,
                        }
                      ),
                      defaultValue:
                        'Estimated from {{formattedCount}} steps using your stride. Change it to match your treadmill and the app keeps learning.',
                      defaultValue_one:
                        'Estimated from {{formattedCount}} step using your stride. Change it to match your treadmill and the app keeps learning.',
                      defaultValue_other:
                        'Estimated from {{formattedCount}} steps using your stride. Change it to match your treadmill and the app keeps learning.',
                    })
                  : t('recordActivity.indoorDistance.estimateRough', {
                      count: indoorEstimate.steps,
                      formattedCount: formatLocalizedNumber(
                        indoorEstimate.steps,
                        {
                          maximumFractionDigits: 0,
                        }
                      ),
                      defaultValue:
                        'A rough estimate from {{formattedCount}} steps with a typical stride. Enter what your treadmill shows and the app learns yours.',
                      defaultValue_one:
                        'A rough estimate from {{formattedCount}} step with a typical stride. Enter what your treadmill shows and the app learns yours.',
                      defaultValue_other:
                        'A rough estimate from {{formattedCount}} steps with a typical stride. Enter what your treadmill shows and the app learns yours.',
                    })
                : t('recordActivity.indoorDistance.hint', {
                    defaultValue:
                      'Optional. Enter the distance your treadmill or machine shows.',
                  })}
            </Text>
            <View className="flex-row items-center">
              <FormInput
                className="flex-1"
                keyboardType="decimal-pad"
                value={shownDistanceText}
                placeholder="0.00"
                accessibilityLabel={t('recordActivity.indoorDistance.title', {
                  defaultValue: 'Distance',
                })}
                onChangeText={(text) => {
                  if (text !== '' && !DECIMAL_INPUT_REGEX.test(text)) return;
                  setIndoorDistanceText(text);
                }}
              />
              <Text className="text-text-secondary text-base ml-3">
                {unitLabel}
              </Text>
            </View>
            {indoorCorrected?.applied ? (
              <Text className="text-text-secondary text-sm mt-2">
                {t('recordActivity.indoorDistance.corrected', {
                  defaultValue:
                    'Treadmill showed {{shown}} {{unit}}. Saved as {{saved}} {{unit}} with your {{percent}} treadmill correction.',
                  shown: formatLocalizedNumber(
                    indoorCorrected.displayedMeters / unitMeters,
                    { minimumFractionDigits: 2, maximumFractionDigits: 2 }
                  ),
                  saved: formatLocalizedNumber(
                    indoorCorrected.correctedMeters / unitMeters,
                    { minimumFractionDigits: 2, maximumFractionDigits: 2 }
                  ),
                  unit: unitLabel,
                  percent: formatTreadmillPercent(indoorCorrected.percent),
                })}
              </Text>
            ) : null}
            {indoorDistanceInvalid ? (
              <Text className="text-text-danger-subtle text-sm mt-2">
                {t('recordActivity.indoorDistance.invalid', {
                  defaultValue: 'Enter a distance of zero or more.',
                })}
              </Text>
            ) : null}
          </View>
        ) : null}
        {finished && indoorSession && session.fitnessTest ? (
          <IndoorTestFields
            type={session.fitnessTest}
            unitLabel={unitLabel}
            timeText={testTimeText ?? formatClock(active)}
            onTimeChange={setTestTimeText}
            splitText={testSplitText}
            onSplitChange={setTestSplitText}
            inclineText={inclineText}
            onInclineChange={setInclineText}
            adjustForIncline={adjustForIncline}
            onAdjustChange={setAdjustForIncline}
            inclineInvalid={inclineInvalid}
          />
        ) : null}
        {finished ? (
          <>
            <Button
              loading={busy}
              disabled={
                indoorSession &&
                (indoorDistanceInvalid ||
                  inclineInvalid ||
                  // A typed treadmill figure is corrected with the saved
                  // setting; not before it is read, or the raw figure is stored.
                  !preferencesHydrated)
              }
              onPress={() => void handleSave()}
            >
              {t('recordActivity.save', { defaultValue: 'Save activity' })}
            </Button>
            <Button
              variant="destructive"
              className="mt-2"
              disabled={busy}
              onPress={handleDiscard}
            >
              {t('recordActivity.discard.action', { defaultValue: 'Discard' })}
            </Button>
          </>
        ) : (
          <View>
            {session.status === 'recording' ? (
              <Button
                variant="outline"
                className="mb-2"
                disabled={busy}
                onPress={() => void markLap()}
              >
                {t('recordActivity.lap', { defaultValue: 'Lap' })}
              </Button>
            ) : null}
            <View className="flex-row">
              <Button
                variant="secondary"
                className="flex-1 mr-2"
                loading={busy}
                onPress={() =>
                  void (session.status === 'recording'
                    ? run(
                        pauseRecording,
                        t('recordActivity.errors.pause', {
                          defaultValue: 'Could not pause recording',
                        })
                      )
                    : handleResume())
                }
              >
                {session.status === 'recording'
                  ? t('recordActivity.pause', { defaultValue: 'Pause' })
                  : t('recordActivity.resume', { defaultValue: 'Resume' })}
              </Button>
              <Button
                className="flex-1 ml-2"
                disabled={busy}
                onPress={() => void handleFinish()}
              >
                {t('recordActivity.finish', { defaultValue: 'Finish' })}
              </Button>
            </View>
          </View>
        )}
        {finished ? null : (
          <Button
            variant="destructive"
            className="mt-2"
            disabled={busy}
            onPress={handleDiscard}
          >
            {t('recordActivity.discard.action', { defaultValue: 'Discard' })}
          </Button>
        )}
        {/* This recording only: the saved preferences stay as they are. */}
        {finished || session.indoor || session.pacer ? null : (
          <RecordingSwitchRow
            testID="live-auto-pause-switch"
            title={t('recordActivity.autoPause.title', {
              defaultValue: 'Auto-pause',
            })}
            value={session.autoPause === true}
            onValueChange={(value) =>
              void run(
                () =>
                  setRecordingAutoPause(
                    value,
                    notificationText(t, session.activity)
                  ),
                t('recordActivity.errors.resume', {
                  defaultValue: 'Could not resume recording',
                })
              )
            }
          />
        )}
        {finished ? null : (
          <RecordingSwitchRow
            testID="live-audio-cues-switch"
            title={t('recordActivity.audioCues.title', {
              defaultValue: 'Voice cues',
            })}
            value={session.audioCues != null}
            onValueChange={(value) =>
              void setRecordingAudioCues(
                value ? (distanceUnit === 'miles' ? 'miles' : 'km') : undefined
              )
            }
          />
        )}
        {finished || session.audioCues == null ? null : (
          <CheckInCard
            testID="live-check-in"
            minutes={session.checkInMinutes ?? 0}
            onChange={(minutes) => {
              preferenceEdits.current.checkInMinutes = true;
              setCheckInMinutes(minutes);
              void setCheckInPreference(minutes);
              void setRecordingCheckIn(minutes);
            }}
          />
        )}
        {/* Change the range without stopping: a new range starts the wait again. */}
        {finished || session.indoor || session.activity === 'ride' ? null : (
          <PaceBandCard
            testIDPrefix="live-pace"
            enabled={session.paceBand != null}
            onEnabledChange={(on) =>
              void setRecordingPaceBand(
                on ? paceBandPerKm(currentPaceBand, distanceUnit) : undefined
              )
            }
            band={
              session.paceBand
                ? paceBandInUnit(session.paceBand, distanceUnit)
                : currentPaceBand
            }
            onBandChange={(next) =>
              void setRecordingPaceBand(paceBandPerKm(next, distanceUnit))
            }
            unit={distanceUnit}
          />
        )}
        {finished || session.indoor || session.activity === 'ride' ? null : (
          <HeartRateBandCard
            testIDPrefix="live-hr"
            enabled={session.heartRateBand != null}
            onEnabledChange={(on) =>
              void setRecordingHeartRateBand(
                on ? currentHeartRateBand : undefined
              )
            }
            band={session.heartRateBand ?? currentHeartRateBand}
            onBandChange={(next) => void setRecordingHeartRateBand(next)}
          />
        )}
      </>
    );
  })();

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
        {body}
      </ScrollView>
    </View>
  );
};

export default RecordActivityScreen;
