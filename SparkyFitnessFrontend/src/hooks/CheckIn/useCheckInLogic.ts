import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { parseISO } from 'date-fns';
import { toast } from '@/hooks/use-toast';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  calculateBodyFatPercentage,
  computeDerivedBodyIndices,
  resolveBodyFatInputs,
  type BodyFatCalculationFailure,
  type BodyFatGender,
  type BodyFatMeasurementInputs,
  type DerivedBodyIndices,
} from '@/services/bodyCompositionService';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { usePregnancyOverview } from '@/hooks/usePregnancy';
import {
  useCustomCategories,
  useDeleteCustomMeasurementMutation,
  useCheckInMeasurementsForDate,
  useLatestCheckInMeasurements,
  useExistingCustomMeasurements,
  useLatestManualCustomEntriesOnOrBefore,
  useRecentCustomMeasurements,
  useRecentStandardMeasurements,
  useSaveCheckInMeasurementsMutation,
  useSaveCustomMeasurementMutation,
  useUpdateCheckInMeasurementFieldMutation,
} from '@/hooks/CheckIn/useCheckIn';
import { useFieldDrafts } from '@/hooks/CheckIn/useFieldDrafts';
import {
  useCreateMoodCheckinMutation,
  useDeleteMoodCheckinMutation,
  useMoodCheckinsByDate,
  useUpdateMoodCheckinMutation,
} from '@/hooks/CheckIn/useMood';
import {
  useFastingHistory,
  useDeleteFastMutation,
} from '@/hooks/Fasting/useFasting';
import { CheckInPlaceholders, CombinedMeasurement } from '@/types/checkin';
import type { FastingLog } from '@/types/fasting';
import type { MoodEntry } from '@/types/mood';
import {
  buildCheckinCreateBody,
  buildCheckinUpdateBody,
  type CheckinDraft,
} from '@workspace/shared';
import { error as logError } from '@/utils/logging';
import { getUserLoggingLevel } from '@/utils/userPreferences';
import {
  CheckInMeasurementsResponse,
  CustomMeasurementsResponse,
  UpdateCheckInMeasurementsRequest,
  UpdateCustomMeasurementsRequest,
  ageFromDateOfBirth,
  isRawSeriesCategory,
  withoutHiddenCategories,
} from '@workspace/shared';
import { useAuth } from '../useAuth';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { useSearchParams } from 'react-router-dom';
import { isManualSeriesRow } from '@/utils/rawStressSeries';
import { addDays, isWithinPregnancy, todayInZone } from '@workspace/shared';
import { sortRecentMeasurements } from '@/utils/recentMeasurements';

type StandardForm = {
  weight: string;
  neck: string;
  waist: string;
  hips: string;
  steps: string;
  height: string;
  bodyFatPercentage: string;
  muscleMassKg: string;
  boneMassKg: string;
  bodyWaterPercentage: string;
  bmr: string;
};

const formKeyByField: Partial<
  Record<NonNullable<CombinedMeasurement['standardField']>, keyof StandardForm>
> = {
  weight: 'weight',
  neck: 'neck',
  waist: 'waist',
  hips: 'hips',
  steps: 'steps',
  height: 'height',
  body_fat_percentage: 'bodyFatPercentage',
  muscle_mass_kg: 'muscleMassKg',
  bone_mass_kg: 'boneMassKg',
  body_water_percentage: 'bodyWaterPercentage',
  bmr: 'bmr',
};

// Omitted fields belong to the server. Only a deliberately emptied field
// with a value on this day should be sent as a clear.
export function buildCheckInMeasurementsPayload(
  entryDate: string,
  form: Partial<StandardForm>,
  existing: CheckInMeasurementsResponse | null | undefined
): UpdateCheckInMeasurementsRequest {
  const payload: UpdateCheckInMeasurementsRequest = { entry_date: entryDate };

  const apply = (
    key:
      | 'weight'
      | 'neck'
      | 'waist'
      | 'hips'
      | 'steps'
      | 'height'
      | 'body_fat_percentage'
      | 'muscle_mass_kg'
      | 'bone_mass_kg'
      | 'body_water_percentage'
      | 'bmr',
    raw: string | undefined,
    parse: (value: string) => number
  ) => {
    if (raw === undefined) return;
    if (raw.trim() !== '') {
      const parsed = parse(raw);
      if (
        Number.isFinite(parsed) &&
        (existing?.[key] == null || Number(existing[key]) !== parsed)
      ) {
        payload[key] = parsed;
      }
      return;
    }
    if (existing?.[key] != null) {
      payload[key] = null;
    }
  };

  apply('weight', form.weight, parseFloat);
  apply('neck', form.neck, parseFloat);
  apply('waist', form.waist, parseFloat);
  apply('hips', form.hips, parseFloat);
  apply('steps', form.steps, (value) => parseInt(value, 10));
  apply('height', form.height, parseFloat);
  apply('body_fat_percentage', form.bodyFatPercentage, parseFloat);
  apply('muscle_mass_kg', form.muscleMassKg, parseFloat);
  apply('bone_mass_kg', form.boneMassKg, parseFloat);
  apply('body_water_percentage', form.bodyWaterPercentage, parseFloat);
  apply('bmr', form.bmr, parseFloat);

  return payload;
}

const NO_FASTS: FastingLog[] = [];

export const useCheckInLogic = (currentUserId: string | undefined) => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { isActingOnBehalf } = useActiveUser();
  const {
    weightUnit: defaultWeightUnit,
    measurementUnit: defaultMeasurementUnit,
    formatDateInUserTimezone,
    bodyFatAlgorithm,
    timezone,
  } = usePreferences();

  const [searchParams] = useSearchParams();

  const [selectedDate, setSelectedDate] = useState(
    searchParams.get('date') ?? todayInZone(timezone)
  );

  const { mutateAsync: saveCheckInMeasurements, isPending: isSavingCheckIn } =
    useSaveCheckInMeasurementsMutation();
  const { mutateAsync: saveCustomMeasurement, isPending: isSavingCustom } =
    useSaveCustomMeasurementMutation();
  const { mutateAsync: deleteCustomMeasurement, isPending: isDeletingCustom } =
    useDeleteCustomMeasurementMutation();
  const {
    mutateAsync: updateCheckInMeasurementField,
    isPending: isUpdatingField,
  } = useUpdateCheckInMeasurementFieldMutation();
  const { mutateAsync: createMoodCheckin, isPending: isCreatingCheckin } =
    useCreateMoodCheckinMutation();
  const { mutateAsync: updateMoodCheckin, isPending: isUpdatingCheckin } =
    useUpdateMoodCheckinMutation();
  const { mutateAsync: deleteMoodCheckin } = useDeleteMoodCheckinMutation();
  const isSavingMoodCheckin = isCreatingCheckin || isUpdatingCheckin;
  const { mutateAsync: deleteFast } = useDeleteFastMutation();

  const loading =
    isSavingCheckIn ||
    isSavingCustom ||
    isDeletingCustom ||
    isUpdatingField ||
    isSavingMoodCheckin;

  const { data: allCustomCategories = [] } = useCustomCategories(
    user?.activeUserId
  );
  // The reproductive Health categories leave the check-in while cycle is
  // turned off (Settings > Features). Saving only touches listed categories,
  // so their data is kept; Settings > Custom Categories still lists them.
  // Raw data series (Garmin's "Raw Stress Data") are never check-in fields:
  // a sync writes a whole day of readings there for the stress chart, and a
  // value saved here would be a second, manual series for the same day.
  const { hiddenCustomCategories, isShown } = useWebFeatures();
  const customCategories = useMemo(
    () =>
      withoutHiddenCategories(
        allCustomCategories,
        hiddenCustomCategories
      ).filter((category) => !isRawSeriesCategory(category)),
    [allCustomCategories, hiddenCustomCategories]
  );
  // Form values come from what was actually recorded on the selected date;
  // the latest carried-forward values are only shown as input placeholders.
  const { data: existingCheckIn } = useCheckInMeasurementsForDate(selectedDate);
  const { data: latestCheckIn } = useLatestCheckInMeasurements(selectedDate);
  const { data: existingCustom } = useExistingCustomMeasurements(selectedDate);
  // Previous manual values per custom category, shown as placeholders so past
  // entries give context without being resubmitted.
  const { data: latestManualCustom = [] } =
    useLatestManualCustomEntriesOnOrBefore(selectedDate);
  const { data: moodCheckins = [], isLoading: isLoadingMoodCheckins } =
    useMoodCheckinsByDate(selectedDate);

  const { data: recentCustom = [] } = useRecentCustomMeasurements();
  const endDate = todayInZone(timezone);
  const startDate = addDays(endDate, -30);
  const { data: recentStandard = [] } = useRecentStandardMeasurements(
    startDate,
    endDate
  );
  // Recent Fasts leaves the check-in while fasting is turned off (Settings >
  // Features): the history is not fetched, and fasts already cached take no
  // rows from the list below.
  const showFasting = isShown('fasting');
  const { data: fastingHistory = NO_FASTS } = useFastingHistory(10, 0, {
    enabled: showFasting,
  });
  const recentFasting = showFasting ? fastingHistory : NO_FASTS;

  /**
   * Per-category previous values, keyed by category id.
   *
   * Only categories the check-in actually renders are considered, and a
   * category whose selected day already holds a value keeps that value as the
   * editable one: the hint is only offered while its input is empty.
   */
  const customPlaceholders = useMemo(() => {
    const placeholders: Record<string, number | string | null> = {};

    for (const entry of latestManualCustom) {
      const category = customCategories.find((c) => c.id === entry.category_id);
      if (!category) continue;
      if (existingCustom?.some((m) => m.category_id === entry.category_id)) {
        continue;
      }

      // Numeric categories keep the metric string the API returned; UnitInput
      // converts it for display. Text categories use it verbatim.
      placeholders[entry.category_id] =
        category.data_type === 'numeric' ? entry.value : entry.value;
    }

    return placeholders;
  }, [latestManualCustom, customCategories, existingCustom]);

  const [useMostRecentForCalculation, setUseMostRecentForCalculation] =
    useState(true);

  const shouldConvertCustomMeasurement = useCallback((unit: string) => {
    const convertibleUnits = ['kg', 'lbs', 'st_lbs', 'cm', 'inches', 'ft_in'];
    return convertibleUnits.includes(unit.toLowerCase());
  }, []);

  // Keep just the user's edits. Background check-ins can refresh every other
  // field, and a successful save must not pin an old value over a later sync.
  const dayKey = JSON.stringify([currentUserId, selectedDate]);
  const [drafts, setDrafts] = useState<Record<string, Partial<StandardForm>>>(
    {}
  );
  const draft = drafts[dayKey] ?? {};
  const pendingDeletes = useRef(new Map<string, { edited: boolean }>());
  const pendingDrafts = useRef(
    new Map<
      string,
      { submitted: Partial<StandardForm>; latest: StandardForm }
    >()
  );
  const loaded: StandardForm = {
    weight: existingCheckIn?.weight?.toString() ?? '',
    neck: existingCheckIn?.neck?.toString() ?? '',
    waist: existingCheckIn?.waist?.toString() ?? '',
    hips: existingCheckIn?.hips?.toString() ?? '',
    steps: existingCheckIn?.steps?.toString() ?? '',
    height: existingCheckIn?.height?.toString() ?? '',
    bodyFatPercentage: existingCheckIn?.body_fat_percentage?.toString() ?? '',
    muscleMassKg: existingCheckIn?.muscle_mass_kg?.toString() ?? '',
    boneMassKg: existingCheckIn?.bone_mass_kg?.toString() ?? '',
    bodyWaterPercentage:
      existingCheckIn?.body_water_percentage?.toString() ?? '',
    bmr: existingCheckIn?.bmr?.toString() ?? '',
  };
  // A background sync can change the baseline while the POST is in flight.
  useEffect(() => {
    const pending = pendingDrafts.current.get(dayKey);
    if (pending) pending.latest = loaded;
  });
  const {
    weight,
    neck,
    waist,
    hips,
    steps,
    height,
    bodyFatPercentage,
    muscleMassKg,
    boneMassKg,
    bodyWaterPercentage,
    bmr,
  } = { ...loaded, ...draft };
  const edit = (key: keyof StandardForm, value: string) => {
    // While this field is being saved, even typing the displayed baseline
    // is an edit. The pending write may replace that baseline.
    const deleting = pendingDeletes.current.get(dayKey + key);
    if (deleting) deleting.edited = true;
    const pending =
      deleting !== undefined ||
      pendingDrafts.current.get(dayKey)?.submitted[key] !== undefined;
    setDrafts((prev) => {
      const next = { ...prev[dayKey] };
      if (!pending && value === loaded[key]) delete next[key];
      else next[key] = value;
      return { ...prev, [dayKey]: next };
    });
  };
  const setBodyFatPercentage = (value: string) =>
    edit('bodyFatPercentage', value);

  const { derivedCustomValues, derivedCustomNotes, derivedCustomUnits } =
    useMemo(() => {
      const newCustomValues: Record<string, string> = {};
      const newCustomNotes: Record<string, string> = {};
      const newCustomUnits: Record<string, string> = {};

      if (
        existingCustom &&
        existingCustom.length > 0 &&
        customCategories &&
        customCategories.length > 0
      ) {
        existingCustom.forEach((measurement: CustomMeasurementsResponse) => {
          const category = customCategories.find(
            (c) => c.id === measurement.category_id
          );
          if (category && category.frequency !== 'Unlimited') {
            if (category.data_type === 'numeric') {
              // Keep value in Metric (cm/kg) as stored in DB. UnitInput handles preferred display.
              newCustomValues[measurement.category_id] =
                measurement.value !== null && measurement.value !== undefined
                  ? measurement.value.toString()
                  : '';
            } else {
              newCustomValues[measurement.category_id] =
                measurement.value?.toString() || '';
            }
            newCustomNotes[measurement.category_id] = measurement.notes || '';
            const readingUnit = measurement.custom_categories?.measurement_type;
            if (typeof readingUnit === 'string') {
              newCustomUnits[measurement.category_id] = readingUnit;
            }
          }
        });
      }
      return {
        derivedCustomValues: newCustomValues,
        derivedCustomNotes: newCustomNotes,
        derivedCustomUnits: newCustomUnits,
      };
    }, [existingCustom, customCategories]);

  const customCategoriesById = useMemo(
    () => new Map(customCategories.map((c) => [c.id, c])),
    [customCategories]
  );
  const isCustomLoaded =
    existingCustom !== undefined && customCategories.length > 0;
  const [customValues, setCustomValuesRaw, markValuesSent, dropSentValue] =
    useFieldDrafts(derivedCustomValues, selectedDate, isCustomLoaded);
  const nextDraftUnitRev = useRef(0);
  // Covers the custom saves too: a second Save would mark newer text as sent.
  const submittingDays = useRef(new Set<string>());
  const [customDraftUnitsByDate, setCustomDraftUnitsByDate] = useState<
    Record<string, Record<string, { unit: string; rev: number }>>
  >({});
  const setCustomValues = useCallback(
    (next: React.SetStateAction<Record<string, string>>) => {
      const resolved = typeof next === 'function' ? next(customValues) : next;
      setCustomValuesRaw(resolved);
      setCustomDraftUnitsByDate((prevByDate) => {
        const prevUnits = prevByDate[selectedDate] ?? {};
        const nextUnits: Record<string, { unit: string; rev: number }> = {
          ...prevUnits,
        };
        const isPendingSave = submittingDays.current.has(dayKey);
        let changed = false;
        for (const [id, nextVal] of Object.entries(resolved)) {
          const prevVal = customValues[id] ?? '';
          const baseVal = derivedCustomValues[id] ?? '';
          if (nextVal === '' || (nextVal === baseVal && !isPendingSave)) {
            if (id in nextUnits) {
              delete nextUnits[id];
              changed = true;
            }
          } else if (nextVal !== prevVal) {
            const cat = customCategoriesById.get(id);
            if (cat && typeof cat.measurement_type === 'string') {
              nextUnits[id] = {
                unit: cat.measurement_type,
                rev: ++nextDraftUnitRev.current,
              };
              changed = true;
            }
          }
        }
        return changed
          ? { ...prevByDate, [selectedDate]: nextUnits }
          : prevByDate;
      });
    },
    [
      customValues,
      dayKey,
      derivedCustomValues,
      customCategoriesById,
      selectedDate,
      setCustomValuesRaw,
    ]
  );
  const [customNotes, setCustomNotes, markNotesSent, dropSentNote] =
    useFieldDrafts(derivedCustomNotes, selectedDate, isCustomLoaded);

  // What a save still running reads for the fields that were not edited, per
  // day so that opening another one meanwhile changes nothing.
  const latestCustom = useRef(
    new Map<
      string,
      {
        values: Record<string, string>;
        notes: Record<string, string>;
        units: Record<string, string>;
      }
    >()
  );
  useEffect(() => {
    if (!isCustomLoaded) return;
    latestCustom.current.set(dayKey, {
      values: derivedCustomValues,
      notes: derivedCustomNotes,
      units: derivedCustomUnits,
    });
  });

  // Latest recorded values (on or before the selected date), shown as input
  // placeholders so past measurements give context without being resubmitted.
  const placeholders: CheckInPlaceholders = useMemo(
    () => ({
      weight: latestCheckIn?.weight ?? null,
      neck: latestCheckIn?.neck ?? null,
      waist: latestCheckIn?.waist ?? null,
      hips: latestCheckIn?.hips ?? null,
      height: latestCheckIn?.height ?? null,
      bodyFatPercentage: latestCheckIn?.body_fat_percentage ?? null,
      bmr: latestCheckIn?.bmr ?? null,
    }),
    [latestCheckIn]
  );

  // Derived body indices (#4440): computed on read from the values in the
  // form, falling back to the latest recorded value (the placeholders) for a
  // field left empty, through the resolver Calculate also uses, so a day with
  // only a weight still gets a BMI from the height recorded earlier. Height has
  // no profile field to fall back to.
  // Sex and age-at-the-selected-date come from the profile; age is worked out
  // at the entry's date, not today, so history keeps the age it had then.
  const { data: profile } = useProfileQuery(currentUserId);
  // The adult BMI category does not apply in pregnancy (the numeric BMI still
  // shows), so it is hidden until pregnancy is ruled out: for a profile that
  // is not male, only once the overview has loaded. Pregnancy data is
  // owner-only, so someone acting for the person can never rule it out and
  // sees no category at all, which gives nothing about a pregnancy away.
  const couldBePregnant = profile?.gender !== 'male';
  const { data: pregnancyOverview } = usePregnancyOverview(selectedDate, {
    enabled: !!profile && couldBePregnant && !isActingOnBehalf,
    silent: true,
  });
  const ageYears = ageFromDateOfBirth(profile?.date_of_birth, selectedDate);
  const formInputs: BodyFatMeasurementInputs = useMemo(() => {
    const numberOrNull = (formValue: string) => {
      const parsed = parseFloat(formValue);
      return Number.isFinite(parsed) ? parsed : null;
    };
    return {
      weightKg: numberOrNull(weight),
      heightCm: numberOrNull(height),
      waistCm: numberOrNull(waist),
      neckCm: numberOrNull(neck),
      hipsCm: numberOrNull(hips),
    };
  }, [weight, height, waist, neck, hips]);
  const recentInputs: BodyFatMeasurementInputs = useMemo(
    () => ({
      weightKg: placeholders.weight,
      heightCm: placeholders.height,
      waistCm: placeholders.waist,
      neckCm: placeholders.neck,
      hipsCm: placeholders.hips,
    }),
    [placeholders]
  );
  const derivedIndices: DerivedBodyIndices = useMemo(() => {
    const gender: BodyFatGender | null =
      profile?.gender === 'male' || profile?.gender === 'female'
        ? profile.gender
        : null;
    const pregnancyRuledOut =
      !!profile &&
      (!couldBePregnant ||
        (!isActingOnBehalf &&
          !!pregnancyOverview &&
          !(
            pregnancyOverview.pregnancy &&
            isWithinPregnancy(pregnancyOverview.pregnancy, selectedDate)
          )));
    return computeDerivedBodyIndices({
      ...resolveBodyFatInputs({
        useRecent: true,
        formValues: formInputs,
        recentValues: recentInputs,
      }),
      gender,
      ageYears,
      pregnant: !pregnancyRuledOut,
      bodyFatAlgorithm,
    });
  }, [
    formInputs,
    recentInputs,
    ageYears,
    profile,
    selectedDate,
    pregnancyOverview,
    couldBePregnant,
    isActingOnBehalf,
    bodyFatAlgorithm,
  ]);

  const recentMeasurements = useMemo(() => {
    const allMeasurements: CombinedMeasurement[] = [];

    recentCustom.forEach((m) => {
      if (hiddenCustomCategories.has(m.custom_categories?.name ?? '')) return;
      // A synced raw data series (Garmin's "Raw Stress Data") is chart data
      // and stays out. A row saved by hand (source 'manual': a copy the
      // check-in field saved before #3848, or a value from the app or the chat
      // tools) is listed, summarised by RecentActivity, so it can be deleted.
      // Its category comes with the row, so it is summarised, never printed,
      // even before the category list has loaded, when that list failed or
      // when it lacks the category.
      const rawSeries = isRawSeriesCategory(m.custom_categories);
      if (rawSeries && !isManualSeriesRow(m)) return;
      const category = rawSeries
        ? (allCustomCategories.find((c) => c.id === m.category_id) ??
          (m.custom_categories && {
            ...m.custom_categories,
            id: m.category_id,
          }))
        : customCategories.find((c) => c.id === m.category_id);
      allMeasurements.push({
        id: m.id,
        entry_date: m.entry_date.toString(),
        entry_hour: m.entry_hour,
        entry_timestamp: m.entry_timestamp?.toString() ?? '',
        value: m.value,
        type: 'custom',
        display_name: (category?.display_name || category?.name) ?? '',
        display_unit: category?.measurement_type,
        custom_categories: category,
      });
    });

    // Keep the database field alongside the translated label. A single
    // check-in can produce several rows, each with its own delete action.
    const standardFields = [
      [
        'weight',
        t('exerciseReportsDashboard.weight', 'Weight'),
        defaultWeightUnit,
      ],
      ['neck', t('reportsTables.neck', 'Neck'), defaultMeasurementUnit],
      ['waist', t('reportsTables.waist', 'Waist'), defaultMeasurementUnit],
      ['hips', t('reportsTables.hips', 'Hips'), defaultMeasurementUnit],
      ['steps', t('reportsTables.steps', 'Steps'), 'steps'],
      ['height', t('reportsTables.height', 'Height'), defaultMeasurementUnit],
      [
        'body_fat_percentage',
        t('reportsTables.bodyFatPercentage', 'Body Fat %'),
        '%',
      ],
      [
        'muscle_mass_kg',
        t('reportsTables.muscleMass', 'Muscle Mass'),
        defaultWeightUnit,
      ],
      [
        'bone_mass_kg',
        t('reportsTables.boneMass', 'Bone Mass'),
        defaultWeightUnit,
      ],
      [
        'body_water_percentage',
        t('reportsTables.bodyWaterPercentage', 'Body Water %'),
        '%',
      ],
      ['bmr', t('reportsTables.bmr', 'BMR'), 'kcal'],
    ] as const;
    recentStandard.forEach((s: CheckInMeasurementsResponse) => {
      for (const [field, label, unit] of standardFields) {
        const value = s[field];
        if (value == null) continue;
        allMeasurements.push({
          id: `${s.id}-${field}`,
          originalId: s.id,
          standardField: field,
          entry_date: s.entry_date,
          value,
          type: 'standard',
          display_name: label,
          display_unit: unit,
          entry_hour: null,
          entry_timestamp: s.updated_at,
        });
      }
    });

    recentFasting.forEach((fast) => {
      allMeasurements.push({
        id: `fast-${fast.id}`,
        originalId: fast.id,
        entry_date: formatDateInUserTimezone(
          parseISO(fast.end_time || fast.start_time),
          'yyyy-MM-dd'
        ),
        entry_hour: parseISO(fast.end_time || fast.start_time).getHours(),
        entry_timestamp: fast.end_time || fast.start_time,
        value: fast.duration_minutes || 0,
        type: 'fasting',
        display_name: 'Fasting',
        display_unit: 'min',
        fasting_type: fast.fasting_type,
        duration_minutes: fast.duration_minutes || 0,
        originalFast: fast,
      });
    });

    const sorted = sortRecentMeasurements(allMeasurements, (timestamp) =>
      formatDateInUserTimezone(timestamp, 'HH:mm:ss')
    );
    // The two tabs have separate histories. Fasts are already limited by
    // useFastingHistory and must not compete with individual measurement rows.
    return [
      ...sorted.filter((m) => m.type !== 'fasting').slice(0, 20),
      ...sorted.filter((m) => m.type === 'fasting'),
    ];
  }, [
    recentCustom,
    recentStandard,
    recentFasting,
    t,
    defaultWeightUnit,
    defaultMeasurementUnit,
    formatDateInUserTimezone,
    allCustomCategories,
    customCategories,
    hiddenCustomCategories,
  ]);

  const handleDeleteMeasurementClick = async (
    measurement: CombinedMeasurement
  ) => {
    if (!currentUserId) return;

    if (measurement.type === 'custom') {
      await deleteCustomMeasurement(measurement.id);
    } else if (measurement.type === 'fasting') {
      const fastId = measurement.originalId || measurement.id;
      await deleteFast(fastId);
    } else if (measurement.type === 'standard') {
      const standardId = measurement.originalId || measurement.id;
      const { standardField: field, entry_date: date } = measurement;
      if (!field) return;
      const key = formKeyByField[field];
      if (!key) return;
      const targetDay = JSON.stringify([currentUserId, date]);
      const target = targetDay + key;
      if (pendingDeletes.current.has(target)) return;
      // Re-entering the same text is still a new edit, even when it matches
      // the old recorded value that this request is about to clear.
      const deletion = { edited: false };
      pendingDeletes.current.set(target, deletion);
      try {
        await updateCheckInMeasurementField({
          id: standardId,
          field,
          value: null,
          entry_date: date,
        });
      } finally {
        pendingDeletes.current.delete(target);
      }
      if (deletion.edited) return;
      setDrafts((prev) => {
        if (prev[targetDay]?.[key] === undefined) return prev;
        const remaining = { ...prev[targetDay] };
        delete remaining[key];
        return { ...prev, [targetDay]: remaining };
      });
    }
  };

  // Check-ins: each handler resolves to whether the request succeeded. The
  // mutations' meta shows the success or error toast.
  const runCheckinRequest = async (
    request: () => Promise<unknown>
  ): Promise<boolean> => {
    if (!currentUserId) return false;
    try {
      await request();
      return true;
    } catch (err) {
      logError(getUserLoggingLevel(), 'Mood check-in request failed:', err);
      return false;
    }
  };

  const handleCreateMoodCheckin = (draft: CheckinDraft) =>
    runCheckinRequest(() =>
      createMoodCheckin(buildCheckinCreateBody(draft, selectedDate, timezone))
    );

  const handleUpdateMoodCheckin = (entry: MoodEntry, draft: CheckinDraft) =>
    runCheckinRequest(() =>
      updateMoodCheckin({
        id: entry.id,
        body: buildCheckinUpdateBody(entry, draft, selectedDate, timezone),
      })
    );

  const handleDeleteMoodCheckin = (entry: MoodEntry) =>
    runCheckinRequest(() => deleteMoodCheckin(entry.id));

  const handleSubmit = async (e: Pick<React.SubmitEvent, 'preventDefault'>) => {
    e.preventDefault();

    if (
      !currentUserId ||
      pendingDrafts.current.has(dayKey) ||
      submittingDays.current.has(dayKey)
    ) {
      return;
    }
    submittingDays.current.add(dayKey);

    // What is typed after this is a newer edit than what is being saved.
    markValuesSent();
    markNotesSent();

    try {
      const measurementData = buildCheckInMeasurementsPayload(
        selectedDate,
        draft,
        existingCheckIn
      );
      const pending = { submitted: draft, latest: loaded };
      if (Object.keys(measurementData).some((key) => key !== 'entry_date')) {
        pendingDrafts.current.set(dayKey, pending);
        try {
          await saveCheckInMeasurements(measurementData);
        } finally {
          pendingDrafts.current.delete(dayKey);
        }
      }

      // A numerically equivalent edit (1600.0 vs 1600) needs no POST but
      // must still release the field. A rejected POST skips this cleanup.
      const submitted = Object.keys(draft) as (keyof StandardForm)[];
      if (submitted.length) {
        const { latest } = pending;
        setDrafts((prev) => {
          const next = { ...prev[dayKey] };
          for (const key of submitted) {
            // Preserve an intentional revert to the pre-save value. A match
            // against a newer reading can follow the server again.
            if (
              next[key] === draft[key] ||
              (latest[key] !== loaded[key] && next[key] === latest[key])
            ) {
              delete next[key];
            }
          }
          return { ...prev, [dayKey]: next };
        });
      }

      const currentTime = new Date();
      const currentHour = currentTime.getHours();
      const currentTimestamp = currentTime.toISOString();

      const hourlyDateTime = new Date(currentTime);
      hourlyDateTime.setHours(currentHour, 0, 0, 0);
      const hourlyTimestamp = hourlyDateTime.toISOString();

      const categoryMap = new Map(customCategories.map((c) => [c.id, c]));
      const submittedDraftUnits = customDraftUnitsByDate[selectedDate] ?? {};

      // A Yes / No note typed with no answer has no value entry; include it so
      // the person is told it was not saved.
      const answers: Record<string, string> = { ...customValues };
      for (const categoryId of Object.keys(customNotes)) {
        if (categoryMap.get(categoryId)?.data_type === 'boolean') {
          answers[categoryId] ??= '';
        }
      }

      const savePromises = Object.entries(answers)
        .filter(([categoryId, inputValue]) => {
          const isChanged =
            inputValue !== (derivedCustomValues[categoryId] || '') ||
            (customNotes[categoryId] || '') !==
              (derivedCustomNotes[categoryId] || '');
          return isChanged;
        })
        .map(async ([categoryId, typedValue]) => {
          const category = categoryMap.get(categoryId);
          // A scan or a sync may have landed while the check-in was saving.
          const latest = latestCustom.current.get(dayKey) ?? {
            values: derivedCustomValues,
            notes: derivedCustomNotes,
            units: derivedCustomUnits,
          };
          const valueEdited =
            typedValue !== (derivedCustomValues[categoryId] || '');
          const inputValue = valueEdited
            ? typedValue
            : (latest.values[categoryId] ?? '');
          const note =
            (customNotes[categoryId] || '') !==
            (derivedCustomNotes[categoryId] || '')
              ? (customNotes[categoryId] ?? '')
              : (latest.notes[categoryId] ?? '');

          if (!category) return;
          // A cleared Yes / No answer is removed: the server takes no empty value.
          if (category.data_type === 'boolean' && !inputValue) {
            if (!derivedCustomValues[categoryId]) {
              // A note cannot be saved alone; say so, and it stays typed.
              if (note) {
                toast({
                  title: category.display_name || category.name,
                  description: t(
                    'checkIn.chooseYesNoForNote',
                    'Choose Yes or No to save the note.'
                  ),
                  variant: 'destructive',
                });
              }
              return;
            }
            const entries = (existingCustom ?? []).filter(
              (entry) => entry.category_id === categoryId
            );
            // A category with several entries a day keeps the others: only
            // the one the form shows, the last read, is removed.
            const shown =
              category.frequency === 'Daily' ? entries : entries.slice(-1);
            await Promise.all(
              shown.map((entry) => deleteCustomMeasurement(entry.id))
            );
            // The note went with the entry, so it is not sent again.
            dropSentNote(categoryId);
            // An entry left behind may hold the same answer, which would keep
            // the cleared one and delete it on the next Save. With none left
            // it stays until the day is read again, so the old answer does
            // not flash back.
            if (entries.length > shown.length) dropSentValue(categoryId);
            return;
          }
          if (!inputValue && !note) return;

          const isHourly = category.frequency === 'Hourly';
          const draftMeta = valueEdited
            ? submittedDraftUnits[categoryId]
            : undefined;
          const expectedUnit =
            draftMeta?.unit ??
            (valueEdited ? undefined : latest.units[categoryId]) ??
            category.measurement_type;

          const customMeasurementData: UpdateCustomMeasurementsRequest & {
            expected_unit?: string;
          } = {
            category_id: categoryId,
            notes: note,
            entry_date: selectedDate,
            entry_hour: isHourly ? currentHour : null,
            entry_timestamp: isHourly ? hourlyTimestamp : currentTimestamp,
            expected_unit: expectedUnit,
          };

          if (category.data_type === 'numeric') {
            const numericValue = parseFloat(inputValue);
            if (!isNaN(numericValue)) {
              // Now that custom measurements also use UnitInput in the form,
              // they are already normalized to Metric (kg/cm) in the state.
              customMeasurementData.value = numericValue.toString();
            }
          } else {
            customMeasurementData.value = inputValue;
          }

          const saved = await saveCustomMeasurement(customMeasurementData);
          if (draftMeta !== undefined) {
            setCustomDraftUnitsByDate((prevByDate) => {
              const prevUnits = prevByDate[selectedDate];
              if (!prevUnits || prevUnits[categoryId]?.rev !== draftMeta.rev) {
                return prevByDate;
              }
              const nextUnits = { ...prevUnits };
              delete nextUnits[categoryId];
              return { ...prevByDate, [selectedDate]: nextUnits };
            });
          }
          return saved;
        });

      // All of them, so the day stays locked while any is still out.
      const results = await Promise.allSettled(savePromises);
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
    } catch (error) {
      console.error(error);
    } finally {
      submittingDays.current.delete(dayKey);
    }
  };

  const bodyFatFailureMessage = (reason: BodyFatCalculationFailure): string => {
    switch (reason) {
      case 'profile-required':
        return t(
          'checkIn.bodyFatProfileRequired',
          'Set your gender in your profile to use this calculation.'
        );
      case 'bmi-required-fields':
        return t(
          'checkIn.bmiMethodRequiredFields',
          'Weight, height, age, and gender are required for BMI Method.'
        );
      case 'navy-required-fields':
        return t(
          'checkIn.usNavyMethodRequiredFields',
          'Gender, height, waist, neck, and (if female) hips measurements are required for U.S. Navy Method.'
        );
      case 'uncomputable':
        return t(
          'checkIn.bodyFatUncomputable',
          'These measurements do not produce a valid body fat percentage. Check the waist, neck, height, and hips values.'
        );
    }
  };

  // Only fills the field; saving stays with the person.
  const handleCalculateBodyFat = () => {
    if (!currentUserId) return;

    if (!profile) {
      toast({
        title: t('common.error', 'Error'),
        description: t(
          'checkIn.couldNotLoadUserProfileOrPrefs',
          'Could not load user profile or preferences for calculation.'
        ),
        variant: 'destructive',
      });
      return;
    }

    const result = calculateBodyFatPercentage({
      algorithm: bodyFatAlgorithm,
      gender: profile.gender,
      age: ageYears,
      inputs: resolveBodyFatInputs({
        useRecent: useMostRecentForCalculation,
        formValues: formInputs,
        recentValues: recentInputs,
      }),
    });

    if (!result.ok) {
      toast({
        title: t('common.error', 'Error'),
        description: t(
          'checkIn.failedToCalculateBodyFatWithError',
          'Failed to calculate body fat: {{error}}',
          { error: bodyFatFailureMessage(result.reason) }
        ),
        variant: 'destructive',
      });
      return;
    }

    setBodyFatPercentage(result.percentage.toFixed(2));
    toast({
      title: t('common.success', 'Success'),
      description: t(
        'checkIn.bodyFatCalculated',
        'Body fat percentage calculated.'
      ),
    });
  };

  return {
    bodyFatPercentage,
    boneMassKg,
    bodyWaterPercentage,
    muscleMassKg,
    bmr,
    customCategories,
    customNotes,
    customPlaceholders,
    customValues,
    derivedIndices,
    hasRecordedBodyFat: Number(existingCheckIn?.body_fat_percentage) > 0,
    handleCalculateBodyFat,
    handleDeleteMeasurementClick,
    handleSubmit,
    height,
    hips,
    loading,
    neck,
    placeholders,
    recentMeasurements,
    selectedDate,
    setBodyFatPercentage,
    setBoneMassKg: (value: string) => edit('boneMassKg', value),
    setBodyWaterPercentage: (value: string) =>
      edit('bodyWaterPercentage', value),
    setMuscleMassKg: (value: string) => edit('muscleMassKg', value),
    setBmr: (value: string) => edit('bmr', value),
    setCustomNotes,
    setCustomValues,
    setHeight: (value: string) => edit('height', value),
    setHips: (value: string) => edit('hips', value),
    setNeck: (value: string) => edit('neck', value),
    setSelectedDate,
    setSteps: (value: string) => edit('steps', value),
    setUseMostRecentForCalculation,
    setWaist: (value: string) => edit('waist', value),
    setWeight: (value: string) => edit('weight', value),
    shouldConvertCustomMeasurement,
    steps,
    useMostRecentForCalculation,
    waist,
    weight,
    moodCheckins,
    isLoadingMoodCheckins,
    isSavingMoodCheckin,
    handleCreateMoodCheckin,
    handleUpdateMoodCheckin,
    handleDeleteMoodCheckin,
  };
};
