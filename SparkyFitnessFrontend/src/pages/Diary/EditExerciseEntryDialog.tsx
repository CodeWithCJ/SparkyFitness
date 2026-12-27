import React, { useState, useMemo } from 'react';
import { useOnChange } from '@/hooks/useOnChange';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TimeInput } from '@/components/ui/TimeInput';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { usePreferences } from '@/contexts/PreferencesContext';
import { debug, info, error } from '@/utils/logging';
import type { WorkoutPresetSet } from '@/types/workout';
import ExerciseActivityDetailsEditor from '@/components/ExerciseActivityDetailsEditor';
import ExerciseHistoryDisplay from '@/components/ExerciseHistoryDisplay';
import {
  Plus,
  ChevronDown,
  XCircle,
  X,
  Clock,
  ShieldCheck,
  Copy,
  Check,
  Heart,
  Zap,
  Footprints,
  Mountain,
  Activity,
  Sun,
  Gauge,
} from 'lucide-react';
import {
  activityDetailsOptions as fetchActivityDetailsOptions,
  useActivityDetailsQuery,
} from '@/hooks/Exercises/useExercises';
import {
  useSetVo2EstimateMutation,
  useUpdateExerciseEntryMutation,
} from '@/hooks/Exercises/useExerciseEntries';
import { exerciseEntrySport } from '@workspace/shared';
import { Switch } from '@/components/ui/switch';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  arrayMove,
} from '@dnd-kit/sortable';
import { WorkoutLapsTable } from '@/components/Exercises/WorkoutLapsTable';
import { WorkoutGpsMap } from '@/components/Exercises/WorkoutGpsMap';
import { useWorkoutLaps, useWorkoutGpsPoints } from '@/hooks/useGenericHealth';
import { ActivityDetailKeyValuePair, ExerciseEntry } from '@/types/exercises';

interface RawActivityDetailItem {
  id?: string;
  provider_name?: string;
  detail_type: string;
  detail_data?: unknown;
}
import { SortableSetItem } from '../Exercises/SortableWorkoutSet';
import { SetColumnHeaders } from '../Exercises/SetHeader';
import {
  defaultSetForModality,
  toSetTableModality,
} from '@/constants/exercises';
import { CardioLog } from '../Exercises/CardioLog';
import { BikeSelect } from '@/components/Bikes/BikeSelect';
import { ShoeSelect } from '@/components/Shoes/ShoeSelect';
import { useAssignBikeMutation } from '@/hooks/Bikes/useBikes';
import { useAssignShoeMutation } from '@/hooks/Shoes/useShoes';
import { cn } from '@/lib/utils';
import { v4 as uuidv4 } from 'uuid';
import {
  resolveExerciseModality,
  setsDurationMinutes,
  toHourMinute,
  userHourMinute,
  exerciseDistanceFromKm,
  exerciseDistanceToKm,
  exerciseDistanceDecimals,
  ownDistanceUnit,
  type ExerciseDistanceUnit,
} from '@workspace/shared';
import { kcalFromEnergyInput, shownEnergyInput } from '@/utils/energyInput';
import { shouldRederiveDurationFromSets } from '@/utils/exerciseDuration';
interface EditExerciseEntryDialogProps {
  entry: ExerciseEntry;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: () => void;
}
type SortableSet = WorkoutPresetSet & { _dndId: string };
const RAW_PROVIDER_TYPES = [
  'full_activity_data',
  'full_workout_data',
  'fit_file_data',
];

// The form shows some stored values rounded: distance in the exercise's
// unit, duration to two decimals. These are the values it starts with,
// so saving can tell a field the user left alone from one they edited.
const seedDistanceInput = (
  entry: ExerciseEntry,
  unit: ExerciseDistanceUnit
): number | '' =>
  entry.distance !== undefined && entry.distance !== null
    ? Number(
        exerciseDistanceFromKm(Number(entry.distance), unit).toFixed(
          exerciseDistanceDecimals(unit)
        )
      )
    : '';

const seedDurationInput = (entry: ExerciseEntry): number | '' =>
  entry.duration_minutes != null
    ? Math.round(Number(entry.duration_minutes) * 100) / 100
    : '';

function extractTelemetry(entry: ExerciseEntry, activityData: unknown) {
  const e = entry as Record<string, unknown>;
  const detailsList =
    (entry.activity_details as Array<Record<string, unknown>>) || [];

  const providerDump = detailsList.find(
    (d) =>
      d['detail_type'] === 'full_activity_data' ||
      d['detail_type'] === 'full_workout_data'
  );

  const rawData =
    ((activityData as Record<string, unknown>)?.['activity'] as
      Record<string, unknown> | undefined) || providerDump?.['detail_data'];

  const rawObj = (rawData as Record<string, unknown>) || {};
  const summary =
    (rawObj['summaryDTO'] as Record<string, unknown>) ||
    (rawObj['activity'] as Record<string, unknown>) ||
    rawObj;

  const getNum = (decimals = 2, ...keys: string[]): number | '' => {
    const factor = Math.pow(10, decimals);
    for (const key of keys) {
      if (e[key] != null && e[key] !== '') {
        const val = Number(e[key]);
        if (Number.isFinite(val)) return Math.round(val * factor) / factor;
      }
      if (summary[key] != null && summary[key] !== '') {
        const val = Number(summary[key]);
        if (Number.isFinite(val)) return Math.round(val * factor) / factor;
      }
    }
    return '';
  };

  const getStr = (...keys: string[]): string => {
    for (const key of keys) {
      if (typeof e[key] === 'string' && e[key]) return e[key] as string;
      if (typeof summary[key] === 'string' && summary[key])
        return summary[key] as string;
    }
    return '';
  };

  return {
    maxHeartRate: getNum(0, 'max_heart_rate', 'maxHR', 'maxHeartRate'),
    avgRespiration: getNum(
      0,
      'avg_respiration_brpm',
      'avgRespirationRate',
      'avgRespiration'
    ),
    maxRespiration: getNum(
      0,
      'max_respiration_brpm',
      'maxRespirationRate',
      'maxRespiration'
    ),
    avgSpeedMps: getNum(2, 'avg_speed_mps', 'averageSpeed', 'avgSpeed'),
    maxSpeedMps: getNum(2, 'max_speed_mps', 'maxSpeed'),
    avgCadence: getNum(
      0,
      'avg_cadence',
      'averageRunCadenceInStepsPerMinute',
      'averageRunCadence',
      'avgRunCadence',
      'averageCadence',
      'avgCadence'
    ),
    maxCadence: getNum(
      0,
      'max_cadence',
      'maxRunningCadenceInStepsPerMinute',
      'maxRunCadence',
      'maxCadence'
    ),
    avgPowerWatts: getNum(0, 'avg_power_watts', 'averagePower', 'avgPower'),
    maxPowerWatts: getNum(0, 'max_power_watts', 'maxPower'),
    elevationGain: getNum(
      2,
      'elevation_gain_meters',
      'elevationGain',
      'totalElevationGain'
    ),
    elevationLoss: getNum(
      2,
      'elevation_loss_meters',
      'elevationLoss',
      'totalElevationLoss'
    ),
    floorsClimbed: getNum(0, 'floors_climbed', 'floorsClimbed'),
    strokeCount: getNum(0, 'stroke_count', 'strokes', 'strokeCount'),
    trainingLoad: getNum(0, 'training_load', 'trainingLoad'),
    aerobicEffect: getNum(
      2,
      'aerobic_training_effect',
      'aerobicTrainingEffect'
    ),
    anaerobicEffect: getNum(
      2,
      'anaerobic_training_effect',
      'anaerobicTrainingEffect'
    ),
    vo2Max: getNum(2, 'vo2_max_estimate', 'vo2MaxValue', 'vo2MaxPrecision'),
    avgTemp: getNum(
      1,
      'avg_temperature_celsius',
      'avgTemperature',
      'minTemperature'
    ),
    weatherCondition: getStr(
      'weather_condition',
      'weatherCondition',
      'weatherConditionName'
    ),
    gearName: getStr('gear_name', 'gearName', 'gear_name'),
    steps: getNum(0, 'steps', 'stepsCount'),
    waterEstimated: getNum(0, 'water_estimated', 'waterEstimated'),
    movingTime: getNum(
      0,
      'moving_time_seconds',
      'movingDuration',
      'movingTime'
    ),
    elapsedTime: getNum(
      0,
      'elapsed_time_seconds',
      'elapsedDuration',
      'elapsedTime'
    ),
    activeCalories: getNum(0, 'active_calories', 'activeCalories'),
    restingCalories: getNum(
      0,
      'resting_calories',
      'bmrCalories',
      'restingCalories'
    ),
    groundContact: getNum(0, 'ground_contact_time_ms', 'avgGroundContactTime'),
    verticalOscillation: getNum(
      1,
      'vertical_oscillation_mm',
      'avgVerticalOscillation'
    ),
    strideLength: getNum(1, 'stride_length_cm', 'avgStrideLength'),
    normPower: getNum(0, 'normalized_power_watts', 'normalizedPower'),
    tss: getNum(1, 'tss_score', 'tssScore', 'trainingStressScore'),
    minElevation: getNum(2, 'min_elevation_meters', 'minElevation'),
    maxElevation: getNum(2, 'max_elevation_meters', 'maxElevation'),
    avgMovingSpeed: getNum(2, 'avg_moving_speed_mps', 'avgMovingSpeed'),
    weatherTemp: getNum(1, 'weather_temp_celsius', 'weatherTemp'),
    windSpeed: getNum(1, 'weather_wind_speed_mps', 'windSpeed'),
    humidity: getNum(0, 'weather_humidity_percentage', 'humidityPercentage'),
  };
}

const EditExerciseEntryDialog = ({
  entry,
  open,
  onOpenChange,
  onSave,
}: EditExerciseEntryDialogProps) => {
  const { t } = useTranslation();
  const {
    loggingLevel,
    weightUnit,
    distanceUnit: accountDistanceUnit,
    timezone,
    energyUnit,
    getEnergyUnitString,
  } = usePreferences();
  // The exercise's own unit (#4307), else the account's.
  const distanceUnit =
    ownDistanceUnit(entry.exercise_snapshot) ?? accountDistanceUnit;
  // Energy fields keep kcal in state and show the account's unit
  // (`shownEnergyInput` / `kcalFromEnergyInput`).
  const energyLabel = getEnergyUnitString(energyUnit);

  const modality = resolveExerciseModality(
    entry.exercise_snapshot?.modality,
    entry.exercise_snapshot?.category
  );
  const isCardio = modality === 'duration_distance';
  // A ride is given a bike instead of a pair of shoes.
  // An entry already linked to a bike keeps the bike control, even if its
  // name or notes no longer read as cycling.
  const isRide = !!entry.bike_id || exerciseEntrySport(entry) === 'cycling';
  // A ride keeps the shoe control only to change or clear a shoe it already has.
  const showShoeControl = isCardio && (!isRide || !!entry.shoe_id);
  // The server's reading of the sport, from the same provider data as the
  // VO2 max report; the diary's own copy of that data is stripped.
  const isRun = exerciseEntrySport(entry) === 'running';

  // Laps/GPS only exist for cardio (duration_distance) entries; skip the request
  // entirely for strength-set edits instead of firing two calls that always come back
  // empty.
  const { data: lapsData, isLoading: lapsLoading } = useWorkoutLaps(
    isCardio ? entry.id : ''
  );
  const { data: gpsData, isLoading: gpsLoading } = useWorkoutGpsPoints(
    isCardio ? entry.id : ''
  );

  const [sets, setSets] = useState<SortableSet[]>(() => {
    const entrySets = ((entry.sets as WorkoutPresetSet[]) || []).map((set) => ({
      ...set,
      weight: set.weight != null ? Number(set.weight) : null,
      _dndId: uuidv4(),
    }));
    // A legacy cardio entry logged before sets-backed cardio has no rows;
    // seed one so the save below has a set to write duration/distance into.
    if (entrySets.length === 0 && isCardio) {
      return [{ ...defaultSetForModality(modality), _dndId: uuidv4() }];
    }
    return entrySets;
  });

  // Cardio renders the entry-level Duration/Distance form only while it has
  // at most one set; a multi-set cardio entry (import, intervals) keeps the
  // duration set table so no rows are hidden.
  const cardioForm = isCardio && sets.length <= 1;
  const [notes, setNotes] = useState(entry.notes || '');
  const [entryTime, setEntryTime] = useState<string>(
    toHourMinute(entry.entry_time) || ''
  );
  const [imageUrl, setImageUrl] = useState<string | null>(
    entry.image_url || null
  );
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [caloriesBurnedInput, setCaloriesBurnedInput] = useState<number | ''>(
    entry.calories_burned || ''
  );
  // What the daily balance counts instead of the estimate; blank counts the estimate.
  const [caloriesAppliedInput, setCaloriesAppliedInput] = useState<number | ''>(
    entry.calories_applied ?? ''
  );
  const [distanceInput, setDistanceInput] = useState<number | ''>(() =>
    seedDistanceInput(entry, distanceUnit)
  );
  const [shoeId, setShoeId] = useState<string | null>(entry.shoe_id ?? null);
  const [bikeId, setBikeId] = useState<string | null>(entry.bike_id ?? null);
  // Only the fields the calorie estimate and the duration are derived from;
  // notes, RPE and the like must not count as a change to the sets.
  const setsSignature = (rows: readonly SortableSet[]) =>
    JSON.stringify(
      rows.map(({ reps, weight, duration, rest_time }) => [
        reps,
        weight,
        duration,
        rest_time,
      ])
    );
  const [initialSetsSignature] = useState(() => setsSignature(sets));
  const [initialCaloriesInput] = useState(entry.calories_burned || '');

  const [avgHeartRateInput, setAvgHeartRateInput] = useState<number | ''>(
    entry.avg_heart_rate != null ? entry.avg_heart_rate : ''
  );
  const [durationInput, setDurationInput] = useState<number | ''>(() =>
    seedDurationInput(entry)
  );
  const providerDumps = useMemo<RawActivityDetailItem[]>(
    () =>
      ((entry.activity_details as RawActivityDetailItem[]) || []).filter(
        (detail) => RAW_PROVIDER_TYPES.includes(detail.detail_type)
      ),
    [entry.activity_details]
  );

  const [activityDetails, setActivityDetails] = useState<
    ActivityDetailKeyValuePair[]
  >(
    ((entry.activity_details as RawActivityDetailItem[]) || [])
      .filter(
        (detail) =>
          !RAW_PROVIDER_TYPES.includes(detail.detail_type) &&
          detail.detail_data !== null &&
          detail.detail_data !== 'null'
      )
      .map((detail) => ({
        id: detail.id,
        key: detail.detail_type,
        value:
          typeof detail.detail_data === 'string'
            ? detail.detail_data
            : JSON.stringify(detail.detail_data),
        provider_name: detail.provider_name,
        detail_type: detail.detail_type,
      }))
  );
  const [showCaloriesWarning, setShowCaloriesWarning] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isCopying, setIsCopying] = useState(false);

  // Extended Telemetry / Garmin Parity Fields
  const [maxHeartRateInput, setMaxHeartRateInput] = useState<number | ''>(
    entry.max_heart_rate != null ? entry.max_heart_rate : ''
  );
  const [avgRespirationInput, setAvgRespirationInput] = useState<number | ''>(
    entry.avg_respiration_brpm != null ? entry.avg_respiration_brpm : ''
  );
  const [maxRespirationInput, setMaxRespirationInput] = useState<number | ''>(
    entry.max_respiration_brpm != null ? entry.max_respiration_brpm : ''
  );
  const [avgSpeedMpsInput, setAvgSpeedMpsInput] = useState<number | ''>(
    entry.avg_speed_mps != null ? entry.avg_speed_mps : ''
  );
  const [maxSpeedMpsInput, setMaxSpeedMpsInput] = useState<number | ''>(
    entry.max_speed_mps != null ? entry.max_speed_mps : ''
  );
  const [avgCadenceInput, setAvgCadenceInput] = useState<number | ''>(
    entry.avg_cadence != null ? entry.avg_cadence : ''
  );
  const [maxCadenceInput, setMaxCadenceInput] = useState<number | ''>(
    entry.max_cadence != null ? entry.max_cadence : ''
  );
  const [avgPowerWattsInput, setAvgPowerWattsInput] = useState<number | ''>(
    entry.avg_power_watts != null ? entry.avg_power_watts : ''
  );
  const [maxPowerWattsInput, setMaxPowerWattsInput] = useState<number | ''>(
    entry.max_power_watts != null ? entry.max_power_watts : ''
  );
  const [elevationGainInput, setElevationGainInput] = useState<number | ''>(
    entry.elevation_gain_meters != null ? entry.elevation_gain_meters : ''
  );
  const [elevationLossInput, setElevationLossInput] = useState<number | ''>(
    entry.elevation_loss_meters != null ? entry.elevation_loss_meters : ''
  );
  const [floorsClimbedInput, setFloorsClimbedInput] = useState<number | ''>(
    entry.floors_climbed != null ? entry.floors_climbed : ''
  );
  const [strokeCountInput, setStrokeCountInput] = useState<number | ''>(
    entry.stroke_count != null ? entry.stroke_count : ''
  );
  const [trainingLoadInput, setTrainingLoadInput] = useState<number | ''>(
    entry.training_load != null ? entry.training_load : ''
  );
  const [aerobicEffectInput, setAerobicEffectInput] = useState<number | ''>(
    entry.aerobic_training_effect != null ? entry.aerobic_training_effect : ''
  );
  const [anaerobicEffectInput, setAnaerobicEffectInput] = useState<number | ''>(
    entry.anaerobic_training_effect != null
      ? entry.anaerobic_training_effect
      : ''
  );
  const [vo2MaxInput, setVo2MaxInput] = useState<number | ''>(
    entry.vo2_max_estimate != null ? entry.vo2_max_estimate : ''
  );
  const [tempCelsiusInput, setTempCelsiusInput] = useState<number | ''>(
    entry.avg_temperature_celsius != null ? entry.avg_temperature_celsius : ''
  );
  const [weatherCondInput, setWeatherCondInput] = useState<string>(
    entry.weather_condition || ''
  );
  const [gearNameInput, setGearNameInput] = useState<string>(
    entry.gear_name || ''
  );
  const [stepsInput, setStepsInput] = useState<number | ''>(
    entry.steps != null ? entry.steps : ''
  );
  const [waterEstimatedInput, setWaterEstimatedInput] = useState<number | ''>(
    entry.water_estimated != null ? entry.water_estimated : ''
  );
  const [movingTimeInput, setMovingTimeInput] = useState<number | ''>(
    entry.moving_time_seconds != null ? entry.moving_time_seconds : ''
  );
  const [elapsedTimeInput, setElapsedTimeInput] = useState<number | ''>(
    entry.elapsed_time_seconds != null ? entry.elapsed_time_seconds : ''
  );
  const [activeCaloriesInput, setActiveCaloriesInput] = useState<number | ''>(
    entry.active_calories != null ? entry.active_calories : ''
  );
  const [restingCaloriesInput, setRestingCaloriesInput] = useState<number | ''>(
    entry.resting_calories != null ? entry.resting_calories : ''
  );
  const [groundContactInput, setGroundContactInput] = useState<number | ''>(
    entry.ground_contact_time_ms != null ? entry.ground_contact_time_ms : ''
  );
  const [verticalOscillationInput, setVerticalOscillationInput] = useState<
    number | ''
  >(entry.vertical_oscillation_mm != null ? entry.vertical_oscillation_mm : '');
  const [strideLengthInput, setStrideLengthInput] = useState<number | ''>(
    entry.stride_length_cm != null ? entry.stride_length_cm : ''
  );
  const [normPowerInput, setNormPowerInput] = useState<number | ''>(
    entry.normalized_power_watts != null ? entry.normalized_power_watts : ''
  );
  const [tssInput, setTssInput] = useState<number | ''>(
    entry.tss_score != null ? entry.tss_score : ''
  );
  const [minElevationInput, setMinElevationInput] = useState<number | ''>(
    entry.min_elevation_meters != null ? entry.min_elevation_meters : ''
  );
  const [maxElevationInput, setMaxElevationInput] = useState<number | ''>(
    entry.max_elevation_meters != null ? entry.max_elevation_meters : ''
  );
  const [avgMovingSpeedInput, setAvgMovingSpeedInput] = useState<number | ''>(
    entry.avg_moving_speed_mps != null ? entry.avg_moving_speed_mps : ''
  );
  const [weatherTempInput, setWeatherTempInput] = useState<number | ''>(
    entry.weather_temp_celsius != null ? entry.weather_temp_celsius : ''
  );
  const [windSpeedInput, setWindSpeedInput] = useState<number | ''>(
    entry.weather_wind_speed_mps != null ? entry.weather_wind_speed_mps : ''
  );
  const [humidityInput, setHumidityInput] = useState<number | ''>(
    entry.weather_humidity_percentage != null
      ? entry.weather_humidity_percentage
      : ''
  );

  const providerName = providerDumps[0]?.provider_name || 'Garmin';
  const { data: activityData, isFetched: activityDataFetched } =
    useActivityDetailsQuery(open ? entry.id : '', providerName);

  // Seed the telemetry inputs once per dialog opening, not on every
  // `activityData` identity change. TanStack Query can refetch
  // useActivityDetailsQuery in the background (refocus, revalidation) while
  // the dialog stays open; without this guard, that refetch re-runs the
  // whole seeding block below and overwrites any field the user has already
  // typed into but not yet saved.
  const [hasSeeded, setHasSeeded] = useState(false);
  useOnChange([open], () => {
    if (!open) setHasSeeded(false);
  });

  useOnChange(
    [open, hasSeeded, entry, activityData, activityDataFetched],
    () => {
      if (!open || hasSeeded || !activityDataFetched) return;
      setHasSeeded(true);
      const extracted = extractTelemetry(entry, activityData);
      if (extracted.maxHeartRate !== '')
        setMaxHeartRateInput(extracted.maxHeartRate);
      if (extracted.avgRespiration !== '')
        setAvgRespirationInput(extracted.avgRespiration);
      if (extracted.maxRespiration !== '')
        setMaxRespirationInput(extracted.maxRespiration);
      if (extracted.avgSpeedMps !== '')
        setAvgSpeedMpsInput(extracted.avgSpeedMps);
      if (extracted.maxSpeedMps !== '')
        setMaxSpeedMpsInput(extracted.maxSpeedMps);
      if (extracted.avgCadence !== '') setAvgCadenceInput(extracted.avgCadence);
      if (extracted.maxCadence !== '') setMaxCadenceInput(extracted.maxCadence);
      if (extracted.avgPowerWatts !== '')
        setAvgPowerWattsInput(extracted.avgPowerWatts);
      if (extracted.maxPowerWatts !== '')
        setMaxPowerWattsInput(extracted.maxPowerWatts);
      if (extracted.elevationGain !== '')
        setElevationGainInput(extracted.elevationGain);
      if (extracted.elevationLoss !== '')
        setElevationLossInput(extracted.elevationLoss);
      if (extracted.floorsClimbed !== '')
        setFloorsClimbedInput(extracted.floorsClimbed);
      if (extracted.strokeCount !== '')
        setStrokeCountInput(extracted.strokeCount);
      if (extracted.trainingLoad !== '')
        setTrainingLoadInput(extracted.trainingLoad);
      if (extracted.aerobicEffect !== '')
        setAerobicEffectInput(extracted.aerobicEffect);
      if (extracted.anaerobicEffect !== '')
        setAnaerobicEffectInput(extracted.anaerobicEffect);
      if (extracted.vo2Max !== '') setVo2MaxInput(extracted.vo2Max);
      if (extracted.avgTemp !== '') setTempCelsiusInput(extracted.avgTemp);
      if (extracted.weatherCondition)
        setWeatherCondInput(extracted.weatherCondition);
      if (extracted.gearName) setGearNameInput(extracted.gearName);
      if (extracted.steps !== '') setStepsInput(extracted.steps);
      if (extracted.waterEstimated !== '')
        setWaterEstimatedInput(extracted.waterEstimated);
      if (extracted.movingTime !== '') setMovingTimeInput(extracted.movingTime);
      if (extracted.elapsedTime !== '')
        setElapsedTimeInput(extracted.elapsedTime);
      if (extracted.activeCalories !== '')
        setActiveCaloriesInput(extracted.activeCalories);
      if (extracted.restingCalories !== '')
        setRestingCaloriesInput(extracted.restingCalories);
      if (extracted.groundContact !== '')
        setGroundContactInput(extracted.groundContact);
      if (extracted.verticalOscillation !== '')
        setVerticalOscillationInput(extracted.verticalOscillation);
      if (extracted.strideLength !== '')
        setStrideLengthInput(extracted.strideLength);
      if (extracted.normPower !== '') setNormPowerInput(extracted.normPower);
      if (extracted.tss !== '') setTssInput(extracted.tss);
      if (extracted.minElevation !== '')
        setMinElevationInput(extracted.minElevation);
      if (extracted.maxElevation !== '')
        setMaxElevationInput(extracted.maxElevation);
      if (extracted.avgMovingSpeed !== '')
        setAvgMovingSpeedInput(extracted.avgMovingSpeed);
      if (extracted.weatherTemp !== '')
        setWeatherTempInput(extracted.weatherTemp);
      if (extracted.windSpeed !== '') setWindSpeedInput(extracted.windSpeed);
      if (extracted.humidity !== '') setHumidityInput(extracted.humidity);
      if (entry.duration_minutes != null && entry.duration_minutes > 0) {
        setDurationInput(seedDurationInput(entry));
      }
    }
  );

  const { mutateAsync: updateExerciseEntry } = useUpdateExerciseEntryMutation();
  // Covers the entry update and the shoe/bike assignment that follows it.
  const [loading, setLoading] = useState(false);
  const { mutateAsync: assignShoe } = useAssignShoeMutation();
  const { mutateAsync: assignBike } = useAssignBikeMutation();
  const { mutate: setVo2Estimate, isPending: vo2EstimatePending } =
    useSetVo2EstimateMutation();
  const [excludeFromVo2, setExcludeFromVo2] = useState(
    entry.exclude_from_vo2_estimate === true
  );
  const queryClient = useQueryClient();

  const handleCopyRawData = async () => {
    setIsCopying(true);
    try {
      const providerName = providerDumps[0]?.provider_name || 'Garmin';
      let details: unknown = null;
      try {
        details = await queryClient.fetchQuery(
          fetchActivityDetailsOptions(entry.id, providerName)
        );
      } catch {
        details = entry.activity_details || providerDumps;
      }

      const jsonString = JSON.stringify(details, null, 2);
      await navigator.clipboard.writeText(jsonString);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (err) {
      error(loggingLevel, 'Failed to copy raw activity data:', err);
    } finally {
      setIsCopying(false);
    }
  };

  const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files[0]) {
      const file = event.target.files[0];
      setImageFile(file);
      setImageUrl(URL.createObjectURL(file));
    }
  };
  const triggerCalorieWarning = () => {
    if (!entry.calories_burned) {
      setCaloriesBurnedInput('');
      setShowCaloriesWarning(true);
    }
  };

  const handleClearImage = () => {
    setImageFile(null);
    setImageUrl(null);
  };

  const handleSetChange = (
    setIndex: number,
    field: keyof WorkoutPresetSet,
    value: string | number | undefined
  ) => {
    setSets((prev) =>
      prev.map((set, i) => (i !== setIndex ? set : { ...set, [field]: value }))
    );
    triggerCalorieWarning();
  };

  const handleAddSet = () => {
    setSets((prev) => {
      const lastSet = prev[prev.length - 1] ?? {
        ...defaultSetForModality(modality),
        notes: null,
        is_pr: false,
        completed_at: null,
        _dndId: uuidv4(),
      };
      return [
        ...prev,
        {
          ...lastSet,
          set_number: prev.length + 1,
          _dndId: uuidv4(),
        },
      ];
    });
    triggerCalorieWarning();
  };

  const handleDuplicateSet = (setIndex: number) => {
    setSets((prev) => {
      const setToDuplicate = prev[setIndex];
      if (!setToDuplicate) return prev;
      return [
        ...prev.slice(0, setIndex + 1),
        { ...setToDuplicate, _dndId: uuidv4() },
        ...prev.slice(setIndex + 1),
      ].map((s, i) => ({ ...s, set_number: i + 1 }));
    });
    triggerCalorieWarning();
  };

  const handleRemoveSet = (setIndex: number) => {
    setSets((prev) =>
      prev
        .filter((_, i) => i !== setIndex)
        .map((s, i) => ({ ...s, set_number: i + 1 }))
    );
    triggerCalorieWarning();
  };

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setSets((items) => {
        const oldIndex = items.findIndex((s) => s._dndId === active.id);
        const newIndex = items.findIndex((s) => s._dndId === over.id);
        return arrayMove(items, oldIndex, newIndex).map((set, index) => ({
          ...set,
          set_number: index + 1,
        }));
      });
    }
  };

  const handleSave = async () => {
    if (loading) return;
    setLoading(true);
    info(loggingLevel, 'EditExerciseEntryDialog: saving entry:', entry.id);
    try {
      // Adding or changing sets makes the stored duration and calorie figures
      // stale: re-derive the duration from the sets and let the server
      // re-estimate the calories, unless the user typed their own.
      const setsChanged = setsSignature(sets) !== initialSetsSignature;
      const derivedSetsDuration = setsDurationMinutes(sets);
      const durationEdited =
        durationInput !== '' && durationInput !== seedDurationInput(entry);

      // Keep an independently recorded workout duration (e.g. elapsed session
      // time or external synced workout) when editing rep-based sets that only
      // carry rest timers.
      const usesDerivedDuration = shouldRederiveDurationFromSets({
        initialDurationMinutes: entry.duration_minutes,
        initialSets: entry.sets,
        nextSets: sets,
        setsChanged,
        durationEdited,
        source: entry.source,
      });

      const totalDuration = usesDerivedDuration
        ? derivedSetsDuration
        : durationInput !== ''
          ? Number(durationInput)
          : cardioForm
            ? 0
            : derivedSetsDuration;

      const caloriesEdited = caloriesBurnedInput !== initialCaloriesInput;
      const storedCalories =
        entry.calories_burned != null ? Number(entry.calories_burned) : null;
      // Untouched calories go back as stored (a stored 0 shows as a blank
      // input but is still the saved value) unless the sets or the duration
      // changed, which makes them stale and lets the server re-estimate.
      // Typed values, including 0, are the user's override; clearing the
      // field asks for an estimate.
      const caloriesBurned = caloriesEdited
        ? caloriesBurnedInput === ''
          ? undefined
          : caloriesBurnedInput
        : setsChanged || durationEdited
          ? undefined
          : (storedCalories ?? undefined);

      // A field still showing its starting value goes back as stored, not as
      // its rounded display value: for a synced workout the server would
      // count the rounding as the user's edit and keep the field from every
      // later sync. An empty duration keeps deriving from the sets.
      const distanceUntouched =
        distanceInput === seedDistanceInput(entry, distanceUnit);
      const seededDuration = seedDurationInput(entry);
      const durationUntouched =
        seededDuration !== '' && durationInput === seededDuration;
      const avgHeartRateUntouched =
        avgHeartRateInput === (entry.avg_heart_rate ?? '');
      const seededSteps = extractTelemetry(entry, activityData).steps;
      const stepsUntouched =
        stepsInput === (seededSteps !== '' ? seededSteps : (entry.steps ?? ''));

      const durationMinutes =
        durationUntouched && !usesDerivedDuration
          ? entry.duration_minutes
          : totalDuration;
      const distanceKm = distanceUntouched
        ? (entry.distance ?? null)
        : distanceInput === ''
          ? null
          : exerciseDistanceToKm(Number(distanceInput), distanceUnit);

      // Cardio performance also lives on its single backing set (issue
      // #1903): duration in seconds + distance in km, no between-set rest.
      // These agree with the entry-level totals below by construction. A
      // multi-set cardio entry keeps its rows untouched instead.
      const cardioSetValues = cardioForm
        ? {
            duration:
              durationInput === ''
                ? null
                : Math.round(Number(durationMinutes) * 60),
            distance: distanceKm,
            rest_time: 0,
          }
        : null;

      await updateExerciseEntry({
        id: entry.id,
        data: {
          duration_minutes: durationMinutes,
          ...(caloriesBurned !== undefined && {
            calories_burned: caloriesBurned,
          }),
          calories_applied:
            caloriesAppliedInput === '' ? null : Number(caloriesAppliedInput),
          notes,
          entry_time: entryTime || null,
          sets: sets.map(({ _dndId, ...set }) => ({
            ...set,
            weight: set.weight ?? null,
            reps: set.reps ?? null,
            rest_time: set.rest_time ?? null,
            duration: set.duration ?? null,
            rpe: set.rpe ?? null,
            rir: set.rir ?? null,
            distance: set.distance ?? null,
            ...(cardioSetValues ?? {}),
          })),
          imageFile,
          image_url: imageUrl,
          distance: distanceKm,
          avg_heart_rate: avgHeartRateUntouched
            ? (entry.avg_heart_rate ?? null)
            : avgHeartRateInput === ''
              ? 0
              : Number(avgHeartRateInput),
          max_heart_rate:
            maxHeartRateInput === '' ? null : Number(maxHeartRateInput),
          avg_respiration_brpm:
            avgRespirationInput === '' ? null : Number(avgRespirationInput),
          max_respiration_brpm:
            maxRespirationInput === '' ? null : Number(maxRespirationInput),
          avg_speed_mps:
            avgSpeedMpsInput === '' ? null : Number(avgSpeedMpsInput),
          max_speed_mps:
            maxSpeedMpsInput === '' ? null : Number(maxSpeedMpsInput),
          avg_cadence: avgCadenceInput === '' ? null : Number(avgCadenceInput),
          max_cadence: maxCadenceInput === '' ? null : Number(maxCadenceInput),
          avg_power_watts:
            avgPowerWattsInput === '' ? null : Number(avgPowerWattsInput),
          max_power_watts:
            maxPowerWattsInput === '' ? null : Number(maxPowerWattsInput),
          elevation_gain_meters:
            elevationGainInput === '' ? null : Number(elevationGainInput),
          elevation_loss_meters:
            elevationLossInput === '' ? null : Number(elevationLossInput),
          floors_climbed:
            floorsClimbedInput === '' ? null : Number(floorsClimbedInput),
          stroke_count:
            strokeCountInput === '' ? null : Number(strokeCountInput),
          training_load:
            trainingLoadInput === '' ? null : Number(trainingLoadInput),
          aerobic_training_effect:
            aerobicEffectInput === '' ? null : Number(aerobicEffectInput),
          anaerobic_training_effect:
            anaerobicEffectInput === '' ? null : Number(anaerobicEffectInput),
          vo2_max_estimate: vo2MaxInput === '' ? null : Number(vo2MaxInput),
          avg_temperature_celsius:
            tempCelsiusInput === '' ? null : Number(tempCelsiusInput),
          weather_condition: weatherCondInput || null,
          gear_name: gearNameInput || null,
          steps: stepsUntouched
            ? (entry.steps ?? null)
            : stepsInput === ''
              ? null
              : Number(stepsInput),
          water_estimated:
            waterEstimatedInput === '' ? null : Number(waterEstimatedInput),
          moving_time_seconds:
            movingTimeInput === '' ? null : Number(movingTimeInput),
          elapsed_time_seconds:
            elapsedTimeInput === '' ? null : Number(elapsedTimeInput),
          active_calories:
            activeCaloriesInput === '' ? null : Number(activeCaloriesInput),
          resting_calories:
            restingCaloriesInput === '' ? null : Number(restingCaloriesInput),
          ground_contact_time_ms:
            groundContactInput === '' ? null : Number(groundContactInput),
          vertical_oscillation_mm:
            verticalOscillationInput === ''
              ? null
              : Number(verticalOscillationInput),
          stride_length_cm:
            strideLengthInput === '' ? null : Number(strideLengthInput),
          normalized_power_watts:
            normPowerInput === '' ? null : Number(normPowerInput),
          tss_score: tssInput === '' ? null : Number(tssInput),
          min_elevation_meters:
            minElevationInput === '' ? null : Number(minElevationInput),
          max_elevation_meters:
            maxElevationInput === '' ? null : Number(maxElevationInput),
          avg_moving_speed_mps:
            avgMovingSpeedInput === '' ? null : Number(avgMovingSpeedInput),
          weather_temp_celsius:
            weatherTempInput === '' ? null : Number(weatherTempInput),
          weather_wind_speed_mps:
            windSpeedInput === '' ? null : Number(windSpeedInput),
          weather_humidity_percentage:
            humidityInput === '' ? null : Number(humidityInput),
          activity_details: [
            ...activityDetails.map((detail) => ({
              id: detail.id,
              provider_name: detail.provider_name,
              detail_type: detail.key,
              detail_data: detail.value,
            })),
            ...providerDumps.map((dump: RawActivityDetailItem) => ({
              id: dump.id,
              provider_name: dump.provider_name,
              detail_type: dump.detail_type,
              detail_data: null,
            })),
          ],
        },
      });

      if (showShoeControl && shoeId !== (entry.shoe_id ?? null)) {
        await assignShoe({ exerciseEntryId: entry.id, shoeId });
      }
      if (isRide && bikeId !== (entry.bike_id ?? null)) {
        await assignBike({ exerciseEntryId: entry.id, bikeId });
      }

      info(
        loggingLevel,
        'EditExerciseEntryDialog: saved successfully:',
        entry.id
      );
      onOpenChange(false);
      onSave();
    } catch (err) {
      error(loggingLevel, 'EditExerciseEntryDialog: error saving:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        debug(loggingLevel, 'EditExerciseEntryDialog: open state changed:', o);
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-[1000px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t('exercise.editExerciseEntryDialog.title', 'Edit Exercise Entry')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'exercise.editExerciseEntryDialog.description',
              "Make changes to your exercise entry here. Click save when you're done."
            )}
          </DialogDescription>
        </DialogHeader>

        {showCaloriesWarning && (
          <Alert
            variant="default"
            className="bg-yellow-100 border-yellow-400 text-yellow-700 relative py-2"
          >
            <AlertDescription>
              {t(
                'exercise.editExerciseEntryDialog.caloriesWarning',
                'Calories burned will be recalculated on save. Enter a value to override.'
              )}
            </AlertDescription>
            <button
              onClick={() => setShowCaloriesWarning(false)}
              className="absolute top-1/2 right-2 -translate-y-1/2"
            >
              <X className="h-4 w-4" />
            </button>
          </Alert>
        )}

        <div className="space-y-4 py-2">
          {/* Exercise name (read-only) */}
          <div className="space-y-1.5">
            <Label htmlFor="exercise-name" className="text-sm">
              {t('exercise.editExerciseEntryDialog.exerciseLabel', 'Exercise')}
            </Label>
            <Input
              id="exercise-name"
              value={
                entry.exercise_snapshot?.name ||
                t(
                  'exercise.editExerciseEntryDialog.unknownExercise',
                  'Unknown Exercise'
                )
              }
              disabled
              className="bg-muted"
            />
          </div>

          {isRide && (
            <div className="space-y-2">
              <Label htmlFor="exercise-entry-bike">
                {t('bikes.bike', 'Bike')}
              </Label>
              <BikeSelect
                id="exercise-entry-bike"
                value={bikeId}
                onChange={setBikeId}
              />
            </div>
          )}
          {showShoeControl && (
            <div className="space-y-2">
              <Label htmlFor="exercise-entry-shoe">
                {t('shoes.shoe', 'Shoe')}
              </Label>
              <ShoeSelect
                id="exercise-entry-shoe"
                value={shoeId}
                onChange={setShoeId}
              />
            </div>
          )}

          {isCardio && isRun && (
            <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 p-3">
              <div className="space-y-0.5">
                <Label htmlFor="exercise-entry-vo2-estimate">
                  {t('exercise.vo2Estimate.include', 'Use in VO₂ max estimate')}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'exercise.vo2Estimate.hint',
                    'Turn off for a race, a trail run or a run with a bad heart rate reading. It still counts as a run everywhere else.'
                  )}
                </p>
              </div>
              <Switch
                id="exercise-entry-vo2-estimate"
                checked={!excludeFromVo2}
                disabled={vo2EstimatePending}
                onCheckedChange={(include) => {
                  setExcludeFromVo2(!include);
                  setVo2Estimate(
                    { entryId: entry.id, excluded: !include },
                    { onError: () => setExcludeFromVo2(include) }
                  );
                }}
              />
            </div>
          )}

          {/* ── Cardio log or strength sets ── */}
          {cardioForm ? (
            <CardioLog
              durationMinutes={durationInput}
              distance={distanceInput}
              caloriesBurned={caloriesBurnedInput}
              avgHeartRate={avgHeartRateInput}
              rpe={sets[0]?.rpe ?? ''}
              distanceUnit={distanceUnit}
              onDurationChange={setDurationInput}
              onDistanceChange={setDistanceInput}
              onCaloriesChange={setCaloriesBurnedInput}
              onAvgHeartRateChange={setAvgHeartRateInput}
              onRpeChange={(v) =>
                setSets((prev) =>
                  prev.map((s, i) =>
                    i === 0 ? { ...s, rpe: v === '' ? null : Number(v) } : s
                  )
                )
              }
            />
          ) : (
            <div className="space-y-1">
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SetColumnHeaders
                  modality={toSetTableModality(modality)}
                  showRir
                />
                <SortableContext items={sets.map((set) => set._dndId)}>
                  <div className="space-y-0.5">
                    {sets.map((set, setIndex) => (
                      <SortableSetItem
                        showRir
                        showSide
                        id={set._dndId}
                        key={set._dndId}
                        set={set}
                        setIndex={setIndex}
                        exerciseIndex={0}
                        onSetChange={(_, sIdx, field, value) =>
                          handleSetChange(
                            sIdx,
                            field as Parameters<typeof handleSetChange>[1],
                            value ?? undefined
                          )
                        }
                        onDuplicateSet={(_, sIdx) => handleDuplicateSet(sIdx)}
                        onRemoveSet={(_, sIdx) => handleRemoveSet(sIdx)}
                        weightUnit={weightUnit}
                        modality={toSetTableModality(modality)}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddSet}
                className="mt-1"
              >
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                {t('exercise.editExerciseEntryDialog.addSetButton', 'Add Set')}
              </Button>
            </div>
          )}

          {/* Start Time (optional) */}
          <div className="space-y-1.5 max-w-[280px]">
            <div className="flex items-center justify-between">
              <Label id="entryTime-label" className="text-sm">
                {t(
                  'diary.editExerciseEntryDialog.startTimeOptional',
                  'Start Time (optional)'
                )}
              </Label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEntryTime('')}
                  disabled={!entryTime}
                  className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-3 py-1 text-sm font-medium text-muted-foreground shadow-sm hover:bg-destructive/10 hover:text-destructive transition-colors disabled:opacity-40 disabled:pointer-events-none"
                  title={t(
                    'diary.editExerciseEntryDialog.clearTime',
                    'Clear time'
                  )}
                >
                  <X className="h-4 w-4" />
                  {t('diary.editExerciseEntryDialog.clear', 'Clear')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const { hour, minute } = userHourMinute(timezone);
                    setEntryTime(
                      `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
                    );
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-3 py-1 text-sm font-medium text-foreground shadow-sm hover:bg-accent hover:text-accent-foreground transition-colors"
                  title={t(
                    'diary.editExerciseEntryDialog.setToCurrentLocalTime',
                    'Set to current local time'
                  )}
                >
                  <Clock className="h-4 w-4" />
                  {t('diary.editExerciseEntryDialog.now', 'Now')}
                </button>
              </div>
            </div>
            <TimeInput
              id="entryTime"
              aria-labelledby="entryTime-label"
              value={entryTime}
              onChange={setEntryTime}
              className="text-sm h-9"
            />
          </div>

          {/* Notes */}
          <div className="space-y-1.5">
            <Label htmlFor="notes" className="text-sm">
              {t('exercise.editExerciseEntryDialog.notesLabel', 'Notes')}
            </Label>
            <Textarea
              id="notes"
              value={notes}
              rows={2}
              className="resize-none text-sm"
              placeholder={t(
                'exercise.editExerciseEntryDialog.notesPlaceholder',
                'Add any notes about this exercise...'
              )}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {/* Exercise history — keyed to the library exercise, so there is
              nothing to show once that has been deleted. */}
          {entry.exercise_id && (
            <ExerciseHistoryDisplay exerciseId={entry.exercise_id} />
          )}

          {/* ── Advanced (collapsible) ── */}
          <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start text-muted-foreground hover:text-foreground px-2"
              >
                <ChevronDown
                  className={cn(
                    'h-3.5 w-3.5 transition-transform duration-200',
                    advancedOpen && 'rotate-180'
                  )}
                />
                <span className="text-xs font-medium uppercase tracking-wide">
                  {t('common.advanced', 'Advanced')}
                </span>
              </Button>
            </CollapsibleTrigger>

            <CollapsibleContent className="space-y-3 pt-2">
              {/* Calories override — strength only */}
              {!cardioForm && (
                <div className="space-y-1.5">
                  <Label htmlFor="calories-burned" className="text-sm">
                    {t(
                      'exercise.editExerciseEntryDialog.caloriesBurnedOptionalWithUnit',
                      'Calories burned ({{unit}}, optional)',
                      { unit: energyLabel }
                    )}
                  </Label>
                  <div className="relative">
                    <Input
                      id="calories-burned"
                      type="number"
                      value={shownEnergyInput(caloriesBurnedInput, energyUnit)}
                      onChange={(e) =>
                        setCaloriesBurnedInput(
                          kcalFromEnergyInput(
                            e.target.value === '' ? '' : Number(e.target.value),
                            energyUnit
                          )
                        )
                      }
                      placeholder={t(
                        'exercise.editExerciseEntryDialog.caloriesBurnedPlaceholder',
                        'Auto-calculated if left blank'
                      )}
                      className="pr-8"
                    />
                    {caloriesBurnedInput !== '' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => {
                          setCaloriesBurnedInput('');
                          setShowCaloriesWarning(true);
                        }}
                        className="absolute right-1 top-1/2 -translate-y-1/2 h-6 w-6"
                      >
                        <XCircle className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {/* Calories counted in the daily total — any entry */}
              <div className="space-y-1.5">
                <Label htmlFor="calories-applied" className="text-sm">
                  {t(
                    'exercise.editExerciseEntryDialog.caloriesAppliedWithUnit',
                    'Calories counted in daily total ({{unit}}, optional)',
                    { unit: energyLabel }
                  )}
                </Label>
                <div className="relative">
                  <Input
                    id="calories-applied"
                    type="number"
                    min={0}
                    value={shownEnergyInput(caloriesAppliedInput, energyUnit)}
                    disabled={Boolean(entry.calorie_link_id)}
                    onChange={(e) =>
                      setCaloriesAppliedInput(
                        kcalFromEnergyInput(
                          e.target.value === '' ? '' : Number(e.target.value),
                          energyUnit
                        )
                      )
                    }
                    placeholder={t(
                      'exercise.editExerciseEntryDialog.caloriesAppliedPlaceholder',
                      'Blank counts the calories burned above'
                    )}
                    className="pr-8"
                  />
                  {caloriesAppliedInput !== '' && !entry.calorie_link_id && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setCaloriesAppliedInput('')}
                      className="absolute right-1 top-1/2 -translate-y-1/2 h-6 w-6"
                    >
                      <XCircle className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {entry.calorie_link_id
                    ? t(
                        'exercise.editExerciseEntryDialog.caloriesAppliedLinkedHint',
                        'Counted calories come from the workout link. Manage that link from the manual workout.'
                      )
                    : t(
                        'exercise.editExerciseEntryDialog.caloriesAppliedHint',
                        'Use 0 when a watch workout already counts this session. The calories burned estimate is kept.'
                      )}
                </p>
              </div>

              {/* Duration & Avg heart rate — strength only */}
              {!cardioForm && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="duration-minutes" className="text-sm">
                      {t(
                        'exercise.editExerciseEntryDialog.durationLabel',
                        'Total Duration (minutes)'
                      )}
                    </Label>
                    <Input
                      id="duration-minutes"
                      type="number"
                      step="0.1"
                      value={durationInput}
                      onChange={(e) =>
                        setDurationInput(
                          e.target.value === '' ? '' : Number(e.target.value)
                        )
                      }
                      placeholder={t(
                        'diary.editExerciseEntryDialog.autoCalculatedFromSets',
                        'Auto-calculated from sets'
                      )}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="avg-heart-rate" className="text-sm">
                      {t(
                        'exercise.editExerciseEntryDialog.avgHeartRateLabel',
                        'Average heart rate (bpm)'
                      )}
                    </Label>
                    <Input
                      id="avg-heart-rate"
                      type="number"
                      value={avgHeartRateInput}
                      onChange={(e) =>
                        setAvgHeartRateInput(
                          e.target.value === '' ? '' : Number(e.target.value)
                        )
                      }
                      placeholder="0"
                    />
                  </div>
                </>
              )}

              {/* GPS Route Map & Lap Splits */}
              <WorkoutGpsMap
                gpsPoints={gpsData?.points}
                isLoading={gpsLoading}
              />
              <WorkoutLapsTable laps={lapsData} isLoading={lapsLoading} />

              {/* Telemetry & Detailed Metrics */}
              <div className="border border-border rounded-xl p-3.5 bg-muted/20 space-y-4">
                <div className="flex items-center gap-2 pb-1.5 border-b border-border/60">
                  <Activity className="w-4 h-4 text-primary" />
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                    {t(
                      'exercise.editExerciseEntryDialog.telemetryHeader',
                      'Telemetry & Activity Metrics'
                    )}
                  </h4>
                </div>

                {/* 🫀 Heart Rate & Respiration */}
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-rose-500">
                    <Heart className="w-4.5 h-4.5" />
                    <span>
                      {t(
                        'diary.editExerciseEntryDialog.heartRateRespiration',
                        'Heart Rate & Respiration'
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.maxHRBpm',
                          'Max HR (bpm)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={maxHeartRateInput}
                        onChange={(e) =>
                          setMaxHeartRateInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 175"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.avgRespirationBrpm',
                          'Avg Respiration (brpm)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={avgRespirationInput}
                        onChange={(e) =>
                          setAvgRespirationInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 18"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.maxRespirationBrpm',
                          'Max Respiration (brpm)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={maxRespirationInput}
                        onChange={(e) =>
                          setMaxRespirationInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 35"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* ⚡ Speed, Cadence & Power */}
                <div className="space-y-2 pt-2.5 border-t border-border/40">
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-500">
                    <Zap className="w-4.5 h-4.5" />
                    <span>
                      {t(
                        'diary.editExerciseEntryDialog.speedCadencePower',
                        'Speed, Cadence & Power'
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.avgSpeedMS',
                          'Avg Speed (m/s)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={avgSpeedMpsInput}
                        onChange={(e) =>
                          setAvgSpeedMpsInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 3.2"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.maxSpeedMS',
                          'Max Speed (m/s)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={maxSpeedMpsInput}
                        onChange={(e) =>
                          setMaxSpeedMpsInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 5.1"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.avgMovingSpeedMS',
                          'Avg Moving Speed (m/s)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={avgMovingSpeedInput}
                        onChange={(e) =>
                          setAvgMovingSpeedInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 3.4"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.avgCadenceSpmRpm',
                          'Avg Cadence (spm/rpm)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={avgCadenceInput}
                        onChange={(e) =>
                          setAvgCadenceInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 165"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.maxCadence',
                          'Max Cadence'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={maxCadenceInput}
                        onChange={(e) =>
                          setMaxCadenceInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 180"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.avgPowerW',
                          'Avg Power (W)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={avgPowerWattsInput}
                        onChange={(e) =>
                          setAvgPowerWattsInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 210"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.maxPowerW',
                          'Max Power (W)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={maxPowerWattsInput}
                        onChange={(e) =>
                          setMaxPowerWattsInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 450"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.normPowerW',
                          'Norm Power (W)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={normPowerInput}
                        onChange={(e) =>
                          setNormPowerInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 225"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.tssScore',
                          'TSS Score'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={tssInput}
                        onChange={(e) =>
                          setTssInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 65"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* 🏃 Running Dynamics */}
                <div className="space-y-2 pt-2 border-t border-border/40">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-500">
                    <Footprints className="w-3.5 h-3.5" />
                    <span>
                      {t(
                        'diary.editExerciseEntryDialog.runningDynamics',
                        'Running Dynamics'
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.groundContactMs',
                          'Ground Contact (ms)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={groundContactInput}
                        onChange={(e) =>
                          setGroundContactInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 240"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.vertOscillationMm',
                          'Vert Oscillation (mm)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={verticalOscillationInput}
                        onChange={(e) =>
                          setVerticalOscillationInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 8.2"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.strideLengthCm',
                          'Stride Length (cm)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={strideLengthInput}
                        onChange={(e) =>
                          setStrideLengthInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 115"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* ⛰️ Elevation & Swimming */}
                <div className="space-y-2 pt-2.5 border-t border-border/40">
                  <div className="flex items-center gap-2 text-sm font-semibold text-emerald-500">
                    <Mountain className="w-4.5 h-4.5" />
                    <span>
                      {t(
                        'diary.editExerciseEntryDialog.elevationSwimming',
                        'Elevation & Swimming'
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.elevationGainM',
                          'Elevation Gain (m)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={elevationGainInput}
                        onChange={(e) =>
                          setElevationGainInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 120"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.elevationLossM',
                          'Elevation Loss (m)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={elevationLossInput}
                        onChange={(e) =>
                          setElevationLossInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 115"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.minElevationM',
                          'Min Elevation (m)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={minElevationInput}
                        onChange={(e) =>
                          setMinElevationInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 15"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.maxElevationM',
                          'Max Elevation (m)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={maxElevationInput}
                        onChange={(e) =>
                          setMaxElevationInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 145"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.floorsClimbed',
                          'Floors Climbed'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={floorsClimbedInput}
                        onChange={(e) =>
                          setFloorsClimbedInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 12"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.strokeCount',
                          'Stroke Count'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={strokeCountInput}
                        onChange={(e) =>
                          setStrokeCountInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 450"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t('diary.editExerciseEntryDialog.steps', 'Steps')}
                      </Label>
                      <Input
                        type="number"
                        value={stepsInput}
                        onChange={(e) =>
                          setStepsInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 4500"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.estWaterLossML',
                          'Est. Water Loss (mL)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={waterEstimatedInput}
                        onChange={(e) =>
                          setWaterEstimatedInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 650"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* ⏱️ Time & Calorie Breakdown */}
                <div className="space-y-2 pt-2 border-t border-border/40">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-purple-500">
                    <Clock className="w-3.5 h-3.5" />
                    <span>
                      {t(
                        'diary.editExerciseEntryDialog.timeCalorieBreakdown',
                        'Time & Calorie Breakdown'
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.movingTimeSec',
                          'Moving Time (sec)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={movingTimeInput}
                        onChange={(e) =>
                          setMovingTimeInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 1200"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.elapsedTimeSec',
                          'Elapsed Time (sec)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={elapsedTimeInput}
                        onChange={(e) =>
                          setElapsedTimeInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 1350"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.activeCaloriesWithUnit',
                          'Active Calories ({{unit}})',
                          { unit: energyLabel }
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={shownEnergyInput(
                          activeCaloriesInput,
                          energyUnit
                        )}
                        onChange={(e) =>
                          setActiveCaloriesInput(
                            kcalFromEnergyInput(
                              e.target.value === ''
                                ? ''
                                : Number(e.target.value),
                              energyUnit
                            )
                          )
                        }
                        placeholder="e.g. 350"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.restingCaloriesWithUnit',
                          'Resting Calories ({{unit}})',
                          { unit: energyLabel }
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={shownEnergyInput(
                          restingCaloriesInput,
                          energyUnit
                        )}
                        onChange={(e) =>
                          setRestingCaloriesInput(
                            kcalFromEnergyInput(
                              e.target.value === ''
                                ? ''
                                : Number(e.target.value),
                              energyUnit
                            )
                          )
                        }
                        placeholder="e.g. 45"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* 🎯 Training Load & Performance */}
                <div className="space-y-2 pt-2 border-t border-border/40">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-orange-500">
                    <Gauge className="w-3.5 h-3.5" />
                    <span>
                      {t(
                        'diary.editExerciseEntryDialog.trainingLoadPerformance',
                        'Training Load & Performance'
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.trainingLoad',
                          'Training Load'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={trainingLoadInput}
                        onChange={(e) =>
                          setTrainingLoadInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 85"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.aerobicEffect05',
                          'Aerobic Effect (0-5)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={aerobicEffectInput}
                        onChange={(e) =>
                          setAerobicEffectInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 3.2"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.anaerobicEffect05',
                          'Anaerobic Effect (0-5)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={anaerobicEffectInput}
                        onChange={(e) =>
                          setAnaerobicEffectInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 1.5"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.vO2MaxEstimate',
                          'VO2 Max Estimate'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={vo2MaxInput}
                        onChange={(e) =>
                          setVo2MaxInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 48.5"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* 🌤️ Environment & Gear */}
                <div className="space-y-2 pt-2 border-t border-border/40">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-500">
                    <Sun className="w-3.5 h-3.5" />
                    <span>
                      {t(
                        'diary.editExerciseEntryDialog.environmentGear',
                        'Environment & Gear'
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.avgTempC',
                          'Avg Temp (°C)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={tempCelsiusInput}
                        onChange={(e) =>
                          setTempCelsiusInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 24"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.weatherTempC',
                          'Weather Temp (°C)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={weatherTempInput}
                        onChange={(e) =>
                          setWeatherTempInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 22"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.weatherCondition',
                          'Weather Condition'
                        )}
                      </Label>
                      <Input
                        type="text"
                        value={weatherCondInput}
                        onChange={(e) => setWeatherCondInput(e.target.value)}
                        placeholder={t(
                          'diary.editExerciseEntryDialog.eGSunny',
                          'e.g. Sunny'
                        )}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.windSpeedMS',
                          'Wind Speed (m/s)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={windSpeedInput}
                        onChange={(e) =>
                          setWindSpeedInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 3.5"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.humidity',
                          'Humidity (%)'
                        )}
                      </Label>
                      <Input
                        type="number"
                        value={humidityInput}
                        onChange={(e) =>
                          setHumidityInput(
                            e.target.value === '' ? '' : Number(e.target.value)
                          )
                        }
                        placeholder="e.g. 60"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">
                        {t(
                          'diary.editExerciseEntryDialog.gearName',
                          'Gear Name'
                        )}
                      </Label>
                      <Input
                        type="text"
                        value={gearNameInput}
                        onChange={(e) => setGearNameInput(e.target.value)}
                        placeholder={t(
                          'diary.editExerciseEntryDialog.eGNikePegasus40',
                          'e.g. Nike Pegasus 40'
                        )}
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Custom activity details */}
              <div className="space-y-1.5">
                <Label className="text-sm">
                  {t(
                    'exercise.editExerciseEntryDialog.customActivityDetailsLabel',
                    'Custom activity details'
                  )}
                </Label>

                {providerDumps.length > 0 && (
                  <div className="p-3 bg-muted/40 rounded-lg border border-border text-xs space-y-2 mb-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-green-500" />
                        {t(
                          'exercise.editExerciseEntryDialog.syncedProviderBackup',
                          'Synced Provider Backup (Protected)'
                        )}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isCopying}
                        onClick={handleCopyRawData}
                        className="h-7 px-2.5 text-xs gap-1.5"
                      >
                        {copied ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-green-500" />
                            {t('common.copied', 'Copied!')}
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            {t('common.copyRawJson', 'Copy Raw JSON')}
                          </>
                        )}
                      </Button>
                    </div>
                    <p className="text-muted-foreground">
                      {providerDumps
                        .map((d: RawActivityDetailItem) => {
                          const name = d.provider_name
                            ? d.provider_name.charAt(0).toUpperCase() +
                              d.provider_name.slice(1)
                            : 'Provider';
                          return `${name} (${d.detail_type})`;
                        })
                        .join(', ')}
                    </p>
                  </div>
                )}

                <ExerciseActivityDetailsEditor
                  initialData={activityDetails}
                  onChange={setActivityDetails}
                />
              </div>

              {/* Image */}
              <div className="space-y-1.5">
                <Label htmlFor="image" className="text-sm">
                  {t('exercise.editExerciseEntryDialog.imageLabel', 'Photo')}
                </Label>
                <Input
                  id="image"
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                />
                {(imageUrl || imageFile) && (
                  <div className="mt-1 relative w-24 h-24">
                    <img
                      src={
                        imageFile
                          ? URL.createObjectURL(imageFile)
                          : imageUrl || ''
                      }
                      alt={t(
                        'diary.editExerciseEntryDialog.exercise',
                        'Exercise'
                      )}
                      className="h-full w-full object-cover rounded-md"
                    />
                    <Button
                      variant="destructive"
                      size="icon"
                      onClick={handleClearImage}
                      className="absolute -top-2 -right-2 h-6 w-6 rounded-full"
                    >
                      <XCircle className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
            </CollapsibleContent>
          </Collapsible>
        </div>

        <div className="flex justify-end space-x-2 mt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button onClick={handleSave} disabled={loading}>
            {loading
              ? t('common.saving', 'Saving...')
              : t('common.saveChanges', 'Save Changes')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default EditExerciseEntryDialog;
