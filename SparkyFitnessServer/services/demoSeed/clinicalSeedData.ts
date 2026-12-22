import type { PoolClient } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import { addDays, LAB_MARKER_PRESETS } from '@workspace/shared';
import {
  atTime,
  dayOfWeek,
  formatMinutes,
  insertRows,
  intBetween,
  type SeedSqlValue,
} from './seedUtils.js';

// ---------------------------------------------------------------------------
// Lab draws
// ---------------------------------------------------------------------------

export interface LabResultSeed {
  markerKey: string;
  value: number;
  unit: string;
  refLow: number | null;
  refHigh: number | null;
  flag: 'low' | 'normal' | 'high';
}

export interface LabDrawSeed {
  day: string;
  labName: string;
  results: LabResultSeed[];
}

/** Four draws about three months apart, with improving trends. */
export function buildLabDraws(today: string): LabDrawSeed[] {
  const offsets = [280, 190, 100, 10];
  const markers: {
    key: string;
    values: readonly [number, number, number, number];
  }[] = [
    { key: 'hba1c', values: [5.6, 5.5, 5.4, 5.3] },
    { key: 'fasting_glucose', values: [103, 99, 95, 91] },
    { key: 'total_cholesterol', values: [226, 214, 202, 188] },
    { key: 'hdl', values: [38, 40, 42, 46] },
    { key: 'ldl', values: [142, 128, 114, 104] },
    { key: 'triglycerides', values: [185, 165, 148, 132] },
    { key: 'vitamin_d', values: [22, 25, 27, 28] },
    { key: 'tsh', values: [2.4, 2.1, 1.9, 1.8] },
    { key: 'ferritin', values: [38, 46, 58, 72] },
    { key: 'vitamin_b12', values: [322, 380, 445, 510] },
    { key: 'hemoglobin', values: [14.2, 14.5, 14.8, 15.0] },
    { key: 'creatinine', values: [1.02, 0.98, 0.94, 0.9] },
    { key: 'alt', values: [58, 48, 39, 31] },
    { key: 'crp', values: [4.2, 3.1, 2.2, 1.4] },
  ];
  return offsets.map((offset, index) => {
    const day = addDays(today, -offset);
    return {
      day,
      labName: 'City Diagnostics',
      results: markers.map(({ key, values }) => {
        const preset = LAB_MARKER_PRESETS.find((p) => p.key === key);
        if (!preset) throw new Error(`Unknown lab marker: ${key}`);
        const value = values[index];
        const refLow = preset.refRangeLow ?? null;
        const refHigh = preset.refRangeHigh ?? null;
        const flag: LabResultSeed['flag'] =
          refHigh !== null && value > refHigh
            ? 'high'
            : refLow !== null && value < refLow
              ? 'low'
              : 'normal';
        return {
          markerKey: key,
          value,
          unit: preset.unit,
          refLow,
          refHigh,
          flag,
        };
      }),
    };
  });
}

export interface LabReportRowSeed {
  id: string;
  draw: LabDrawSeed;
}

// ---------------------------------------------------------------------------
// Immunizations
// ---------------------------------------------------------------------------

export interface ImmunizationSeed {
  vaccineName: string;
  vaccineCode: string;
  administeredOn: string;
  doseNumber: number;
  lotNumber: string;
  administeredBy: string;
  site: string;
  nextDueOn: string | null;
  notes: string | null;
}

export function buildImmunizations(today: string): ImmunizationSeed[] {
  const entries: {
    name: string;
    code: string;
    daysAgo: number;
    dose: number;
    lot: string;
    clinic: string;
    site: string;
    nextDueAfterDays: number | null;
    notes: string | null;
  }[] = [
    {
      name: 'Influenza (quadrivalent)',
      code: '141',
      daysAgo: 45,
      dose: 1,
      lot: 'FLU-2026-A',
      clinic: 'Downtown Health Clinic',
      site: 'left arm',
      nextDueAfterDays: 365,
      notes: 'Annual flu shot',
    },
    {
      name: 'Influenza (quadrivalent)',
      code: '141',
      daysAgo: 410,
      dose: 1,
      lot: 'FLU-2025-B',
      clinic: 'Downtown Health Clinic',
      site: 'right arm',
      nextDueAfterDays: 365,
      notes: 'Annual flu shot',
    },
    {
      name: 'Influenza (quadrivalent)',
      code: '141',
      daysAgo: 775,
      dose: 1,
      lot: 'FLU-2024-C',
      clinic: 'Downtown Health Clinic',
      site: 'left arm',
      nextDueAfterDays: 365,
      notes: 'Annual flu shot',
    },
    {
      name: 'COVID-19 mRNA booster',
      code: '300',
      daysAgo: 130,
      dose: 3,
      lot: 'COV-2026-X',
      clinic: 'City Pharmacy',
      site: 'left arm',
      nextDueAfterDays: 365,
      notes: 'Seasonal booster',
    },
    {
      name: 'COVID-19 mRNA booster',
      code: '300',
      daysAgo: 495,
      dose: 3,
      lot: 'COV-2025-Y',
      clinic: 'City Pharmacy',
      site: 'right arm',
      nextDueAfterDays: 365,
      notes: 'Seasonal booster',
    },
    {
      name: 'COVID-19 mRNA (primary series)',
      code: '300',
      daysAgo: 1480,
      dose: 2,
      lot: 'COV-2021-B',
      clinic: 'Community Vaccination Center',
      site: 'left arm',
      nextDueAfterDays: null,
      notes: null,
    },
    {
      name: 'COVID-19 mRNA (primary series)',
      code: '300',
      daysAgo: 1510,
      dose: 1,
      lot: 'COV-2021-A',
      clinic: 'Community Vaccination Center',
      site: 'right arm',
      nextDueAfterDays: null,
      notes: null,
    },
    {
      name: 'Tdap (tetanus, diphtheria, pertussis)',
      code: '115',
      daysAgo: 900,
      dose: 1,
      lot: 'TDP-2019-K',
      clinic: 'Downtown Health Clinic',
      site: 'left arm',
      nextDueAfterDays: 3650,
      notes: 'Booster every 10 years',
    },
    {
      name: 'Hepatitis B',
      code: '08',
      daysAgo: 3900,
      dose: 3,
      lot: 'HEPB-2016-C',
      clinic: 'Travel Health Clinic',
      site: 'left arm',
      nextDueAfterDays: null,
      notes: null,
    },
    {
      name: 'Hepatitis B',
      code: '08',
      daysAgo: 3960,
      dose: 2,
      lot: 'HEPB-2016-B',
      clinic: 'Travel Health Clinic',
      site: 'right arm',
      nextDueAfterDays: null,
      notes: null,
    },
    {
      name: 'Hepatitis B',
      code: '08',
      daysAgo: 4020,
      dose: 1,
      lot: 'HEPB-2016-A',
      clinic: 'Travel Health Clinic',
      site: 'left arm',
      nextDueAfterDays: null,
      notes: null,
    },
    {
      name: 'MMR (measles, mumps, rubella)',
      code: '03',
      daysAgo: 4300,
      dose: 2,
      lot: 'MMR-2015-B',
      clinic: 'Travel Health Clinic',
      site: 'left arm',
      nextDueAfterDays: null,
      notes: null,
    },
    {
      name: 'MMR (measles, mumps, rubella)',
      code: '03',
      daysAgo: 4330,
      dose: 1,
      lot: 'MMR-2015-A',
      clinic: 'Travel Health Clinic',
      site: 'right arm',
      nextDueAfterDays: null,
      notes: null,
    },
    {
      name: 'Hepatitis A',
      code: '52',
      daysAgo: 650,
      dose: 2,
      lot: 'HEPA-2024-B',
      clinic: 'Travel Health Clinic',
      site: 'left arm',
      nextDueAfterDays: null,
      notes: null,
    },
    {
      name: 'Hepatitis A',
      code: '52',
      daysAgo: 680,
      dose: 1,
      lot: 'HEPA-2024-A',
      clinic: 'Travel Health Clinic',
      site: 'right arm',
      nextDueAfterDays: null,
      notes: null,
    },
  ];
  return entries.map((entry) => {
    const administeredOn = addDays(today, -entry.daysAgo);
    return {
      vaccineName: entry.name,
      vaccineCode: entry.code,
      administeredOn,
      doseNumber: entry.dose,
      lotNumber: entry.lot,
      administeredBy: entry.clinic,
      site: entry.site,
      nextDueOn:
        entry.nextDueAfterDays !== null
          ? addDays(administeredOn, entry.nextDueAfterDays)
          : null,
      notes: entry.notes,
    };
  });
}

// ---------------------------------------------------------------------------
// Symptom episodes
// ---------------------------------------------------------------------------

export interface SymptomSeed {
  id: string;
  name: string;
  severity: number;
  severityLabel: string;
  loggedAt: Date;
  day: string;
  bodyLocation: string;
  contextText: string;
  startedAt: Date;
  endedAt: Date;
  bodyLocations: string[];
  qualities: string[];
  associatedSymptoms: string[];
  triggers: string[];
  impact: string;
  peakSeverity: number;
}

export function buildSymptomEpisodes(today: string): SymptomSeed[] {
  const entries: {
    name: string;
    daysAgo: number;
    startTime: string;
    durationHours: number;
    severity: number;
    location: string;
    triggers: string[];
    qualities: string[];
    associated: string[];
    context: string;
  }[] = [
    {
      name: 'Headache',
      daysAgo: 0,
      startTime: '15:30',
      durationHours: 4,
      severity: 3,
      location: 'head',
      triggers: ['stress', 'screen time'],
      qualities: ['throbbing'],
      associated: ['neck tension'],
      context: 'Long afternoon at the desk.',
    },
    {
      name: 'Tension headache',
      daysAgo: 4,
      startTime: '18:10',
      durationHours: 3,
      severity: 2,
      location: 'head',
      triggers: ['poor sleep'],
      qualities: ['pressure'],
      associated: ['fatigue'],
      context: 'Busy day with little water.',
    },
    {
      name: 'Lower back pain',
      daysAgo: 7,
      startTime: '09:20',
      durationHours: 30,
      severity: 5,
      location: 'lower back',
      triggers: ['heavy lifting'],
      qualities: ['aching', 'stiffness'],
      associated: ['muscle tightness'],
      context: 'Started after a deadlift session.',
    },
    {
      name: 'Migraine',
      daysAgo: 11,
      startTime: '14:00',
      durationHours: 8,
      severity: 7,
      location: 'head',
      triggers: ['stress', 'dehydration'],
      qualities: ['throbbing', 'light sensitivity'],
      associated: ['nausea'],
      context: 'Bright office lights made it worse.',
    },
    {
      name: 'Sore throat',
      daysAgo: 15,
      startTime: '07:40',
      durationHours: 40,
      severity: 3,
      location: 'throat',
      triggers: ['cold weather'],
      qualities: ['scratchy'],
      associated: ['congestion'],
      context: 'Started after a chilly morning run.',
    },
    {
      name: 'Fatigue',
      daysAgo: 19,
      startTime: '16:00',
      durationHours: 24,
      severity: 4,
      location: 'whole body',
      triggers: ['poor sleep', 'workload'],
      qualities: ['low energy'],
      associated: ['brain fog'],
      context: 'Several short nights in a row.',
    },
    {
      name: 'Nausea',
      daysAgo: 23,
      startTime: '11:30',
      durationHours: 5,
      severity: 4,
      location: 'stomach',
      triggers: ['large meal'],
      qualities: ['queasy'],
      associated: ['bloating'],
      context: 'Heavy lunch after breaking a fast.',
    },
    {
      name: 'Insomnia',
      daysAgo: 27,
      startTime: '23:30',
      durationHours: 7,
      severity: 3,
      location: 'whole body',
      triggers: ['late caffeine'],
      qualities: ['restlessness'],
      associated: ['tired'],
      context: 'Late espresso kept me awake.',
    },
    {
      name: 'Knee pain',
      daysAgo: 31,
      startTime: '08:15',
      durationHours: 36,
      severity: 4,
      location: 'left knee',
      triggers: ['running'],
      qualities: ['aching'],
      associated: ['stiffness'],
      context: 'Long run on tired legs.',
    },
    {
      name: 'Muscle soreness',
      daysAgo: 35,
      startTime: '07:30',
      durationHours: 48,
      severity: 3,
      location: 'legs',
      triggers: ['strength training'],
      qualities: ['tightness'],
      associated: ['fatigue'],
      context: 'Leg day soreness.',
    },
    {
      name: 'Stomach ache',
      daysAgo: 39,
      startTime: '19:45',
      durationHours: 4,
      severity: 3,
      location: 'abdomen',
      triggers: ['spicy food'],
      qualities: ['cramping'],
      associated: ['nausea'],
      context: 'Spicy dinner.',
    },
    {
      name: 'Headache',
      daysAgo: 43,
      startTime: '16:20',
      durationHours: 3,
      severity: 2,
      location: 'head',
      triggers: ['dehydration'],
      qualities: ['pressure'],
      associated: ['fatigue'],
      context: 'Forgot to drink water at work.',
    },
    {
      name: 'Nasal congestion',
      daysAgo: 47,
      startTime: '08:00',
      durationHours: 50,
      severity: 4,
      location: 'nose',
      triggers: ['seasonal allergies'],
      qualities: ['blocked'],
      associated: ['sneezing'],
      context: 'Pollen count was high.',
    },
    {
      name: 'Shoulder tightness',
      daysAgo: 51,
      startTime: '17:10',
      durationHours: 12,
      severity: 3,
      location: 'right shoulder',
      triggers: ['desk work'],
      qualities: ['stiffness'],
      associated: ['neck tension'],
      context: 'Long hours at the computer.',
    },
    {
      name: 'Dizziness',
      daysAgo: 55,
      startTime: '12:30',
      durationHours: 2,
      severity: 3,
      location: 'head',
      triggers: ['standing up quickly', 'fasting'],
      qualities: ['lightheaded'],
      associated: ['nausea'],
      context: 'Stood up fast during a fast.',
    },
    {
      name: 'Mild fever',
      daysAgo: 59,
      startTime: '18:00',
      durationHours: 28,
      severity: 4,
      location: 'whole body',
      triggers: ['cold'],
      qualities: ['chills'],
      associated: ['fatigue', 'sore throat'],
      context: 'Caught a chill after a rainy walk.',
    },
  ];
  return entries.map((entry) => {
    const day = addDays(today, -entry.daysAgo);
    const startedAt = atTime(day, entry.startTime);
    const endedAt = new Date(
      startedAt.getTime() + entry.durationHours * 60 * 60 * 1000
    );
    const severityLabel =
      entry.severity <= 3
        ? 'mild'
        : entry.severity <= 6
          ? 'moderate'
          : 'severe';
    return {
      id: uuidv4(),
      name: entry.name,
      severity: entry.severity,
      severityLabel,
      loggedAt: new Date(startedAt.getTime() + 15 * 60_000),
      day,
      bodyLocation: entry.location,
      contextText: entry.context,
      startedAt,
      endedAt,
      bodyLocations: [entry.location],
      qualities: entry.qualities,
      associatedSymptoms: entry.associated,
      triggers: entry.triggers,
      impact: severityLabel,
      peakSeverity: entry.severity,
    };
  });
}

// ---------------------------------------------------------------------------
// Medications, schedules, doses and GLP-1 injections
// ---------------------------------------------------------------------------

export type MedicationKey = 'glp1' | 'omega' | 'vitd';

export interface MedicationSeed {
  key: MedicationKey;
  id: string;
  name: string;
  displayName: string;
  typeId: string;
  routeId: string;
  strengthValue: number;
  strengthUnit: string;
  doseAmount: number;
  doseUnit: string;
  reasonText: string;
  isGlp1: boolean;
  isSupplement: boolean;
  nutrients: string;
  color: string;
  icon: string;
  createdAt: Date;
}

export interface MedicationScheduleSeed {
  id: string;
  medicationKey: MedicationKey;
  scheduleType: 'weekly' | 'daily';
  timeOfDay: string;
  doseAmount: number;
  daysOfWeek: number[] | null;
  startDate: string;
  active: boolean;
}

export interface MedicationEntrySeed {
  id: string;
  medicationKey: MedicationKey;
  status: 'taken';
  takenAt: Date;
  scheduledFor: Date;
  day: string;
  medName: string;
  doseAmount: number;
  doseUnit: string;
  notes: string;
  nutrientsSnapshot: string;
}

export interface InjectionEntrySeed {
  id: string;
  medicationKey: MedicationKey;
  injectedAt: Date;
  day: string;
  site: string;
  doseMg: number;
  notes: string;
}

export interface MedicationPlanSeed {
  startDay: string;
  medications: MedicationSeed[];
  schedules: MedicationScheduleSeed[];
  entries: MedicationEntrySeed[];
  injections: InjectionEntrySeed[];
}

export const MEDICATION_HISTORY_DAYS = 150;

/**
 * Three medications backdated 150 days: daily supplements taken on ~90% of
 * days and a weekly GLP-1 injection on Thursdays (days_of_week [4]) with about
 * one skipped week in ten.
 */
export function buildMedicationPlan(
  today: string,
  days: number
): MedicationPlanSeed {
  const startDay = addDays(today, -MEDICATION_HISTORY_DAYS);
  const createdAt = atTime(startDay, '08:00');
  const medications: MedicationSeed[] = [
    {
      key: 'glp1',
      id: uuidv4(),
      name: 'Semaglutide (Wegovy / Ozempic)',
      displayName: 'Semaglutide 0.5mg',
      typeId: 'injection',
      routeId: 'subcutaneous',
      strengthValue: 0.5,
      strengthUnit: 'mg',
      doseAmount: 0.5,
      doseUnit: 'mg',
      reasonText: 'GLP-1 Metabolic Weight Management',
      isGlp1: true,
      isSupplement: false,
      nutrients: '{}',
      color: '#10b981',
      icon: 'Syringe',
      createdAt,
    },
    {
      key: 'omega',
      id: uuidv4(),
      name: 'Omega-3 Triple Strength Fish Oil',
      displayName: 'Omega-3 Fish Oil',
      typeId: 'capsule',
      routeId: 'oral',
      strengthValue: 1000,
      strengthUnit: 'mg',
      doseAmount: 1,
      doseUnit: 'capsule',
      reasonText: 'Cardiovascular & Joint Recovery',
      isGlp1: false,
      isSupplement: true,
      nutrients: '{"fat": 1.0, "omega3": 1000}',
      color: '#3b82f6',
      icon: 'Pill',
      createdAt,
    },
    {
      key: 'vitd',
      id: uuidv4(),
      name: 'Vitamin D3 + K2',
      displayName: 'Vitamin D3 2000 IU',
      typeId: 'capsule',
      routeId: 'oral',
      strengthValue: 2000,
      strengthUnit: 'IU',
      doseAmount: 1,
      doseUnit: 'capsule',
      reasonText: 'Immune & Bone Density Support',
      isGlp1: false,
      isSupplement: true,
      nutrients: '{"vitaminD": 50}',
      color: '#f59e0b',
      icon: 'Sun',
      createdAt,
    },
  ];
  const schedules: MedicationScheduleSeed[] = [
    {
      id: uuidv4(),
      medicationKey: 'glp1',
      scheduleType: 'weekly',
      timeOfDay: '08:00',
      doseAmount: 0.5,
      daysOfWeek: [4],
      startDate: startDay,
      active: true,
    },
    {
      id: uuidv4(),
      medicationKey: 'omega',
      scheduleType: 'daily',
      timeOfDay: '08:00',
      doseAmount: 1,
      daysOfWeek: null,
      startDate: startDay,
      active: true,
    },
    {
      id: uuidv4(),
      medicationKey: 'vitd',
      scheduleType: 'daily',
      timeOfDay: '08:00',
      doseAmount: 1,
      daysOfWeek: null,
      startDate: startDay,
      active: true,
    },
  ];
  const historyDays = Math.min(Math.max(1, Math.round(days)), 120);
  const entries: MedicationEntrySeed[] = [];
  const injections: InjectionEntrySeed[] = [];
  const dailyMeds: {
    key: 'omega' | 'vitd';
    phase: number;
    name: string;
    doseAmount: number;
    doseUnit: string;
    nutrients: string;
    minuteBase: number;
  }[] = [
    {
      key: 'omega',
      phase: 0,
      name: 'Omega-3 Fish Oil',
      doseAmount: 1,
      doseUnit: 'capsule',
      nutrients: '{"fat": 1.0, "omega3": 1000}',
      minuteBase: 8 * 60 + 30,
    },
    {
      key: 'vitd',
      phase: 5,
      name: 'Vitamin D3 2000 IU',
      doseAmount: 1,
      doseUnit: 'capsule',
      nutrients: '{"vitaminD": 50}',
      minuteBase: 8 * 60 + 20,
    },
  ];
  let injectionWeek = 0;
  for (let offset = historyDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    for (const med of dailyMeds) {
      // Nine out of ten days have a logged dose, so 14-day adherence sits
      // around 90% instead of 0% or 100%.
      if ((offset + med.phase) % 10 === 3) continue;
      const takenMinutes =
        med.minuteBase + intBetween(`${day}:${med.key}:minute`, 0, 20);
      const scheduledFor = atTime(day, '08:00');
      entries.push({
        id: uuidv4(),
        medicationKey: med.key,
        status: 'taken',
        takenAt: atTime(day, formatMinutes(takenMinutes)),
        scheduledFor,
        day,
        medName: med.name,
        doseAmount: med.doseAmount,
        doseUnit: med.doseUnit,
        notes: 'Taken with breakfast',
        nutrientsSnapshot: med.nutrients,
      });
    }
    if (dayOfWeek(day) === 4) {
      const weekIndex = injectionWeek++;
      if (weekIndex % 10 !== 9) {
        const sites = [
          'left_abdomen',
          'right_abdomen',
          'left_thigh',
          'right_thigh',
        ];
        injections.push({
          id: uuidv4(),
          medicationKey: 'glp1',
          injectedAt: atTime(
            day,
            formatMinutes(8 * 60 + 5 + intBetween(`${day}:glp1:minute`, 0, 25))
          ),
          day,
          site: sites[weekIndex % sites.length],
          doseMg: 0.5,
          notes: 'Weekly GLP-1 injection',
        });
      }
    }
  }
  return { startDay, medications, schedules, entries, injections };
}

// ---------------------------------------------------------------------------
// Database inserts
// ---------------------------------------------------------------------------

export async function insertClinicalSeedData(
  client: PoolClient,
  userId: string,
  today: string,
  days: number
): Promise<void> {
  const now = new Date();

  const draws = buildLabDraws(today);
  const reportIds = draws.map(() => uuidv4());
  await insertRows(
    client,
    'lab_reports',
    [
      'id',
      'user_id',
      'lab_name',
      'collected_on',
      'created_by_user_id',
      'updated_by_user_id',
      'created_at',
      'updated_at',
    ],
    draws.map((draw, index): SeedSqlValue[] => [
      reportIds[index],
      userId,
      draw.labName,
      draw.day,
      userId,
      userId,
      atTime(draw.day, '10:00'),
      now,
    ])
  );
  const labResultRows: SeedSqlValue[][] = [];
  draws.forEach((draw, drawIndex) => {
    for (const result of draw.results) {
      labResultRows.push([
        uuidv4(),
        userId,
        result.markerKey,
        draw.day,
        result.value,
        result.unit,
        result.refLow,
        result.refHigh,
        draw.labName,
        'report',
        reportIds[drawIndex],
        userId,
        userId,
        now,
        now,
      ]);
    }
  });
  await insertRows(
    client,
    'lab_results',
    [
      'id',
      'user_id',
      'marker_key',
      'entry_date',
      'value_numeric',
      'unit',
      'ref_range_low',
      'ref_range_high',
      'lab_name',
      'source',
      'report_id',
      'created_by_user_id',
      'updated_by_user_id',
      'created_at',
      'updated_at',
    ],
    labResultRows
  );

  const immunizations = buildImmunizations(today);
  await insertRows(
    client,
    'immunizations',
    [
      'id',
      'user_id',
      'vaccine_name',
      'vaccine_code',
      'administered_on',
      'dose_number',
      'lot_number',
      'administered_by',
      'site',
      'next_due_on',
      'notes',
      'source',
      'created_by_user_id',
      'updated_by_user_id',
      'created_at',
      'updated_at',
    ],
    immunizations.map((imm): SeedSqlValue[] => [
      uuidv4(),
      userId,
      imm.vaccineName,
      imm.vaccineCode,
      imm.administeredOn,
      imm.doseNumber,
      imm.lotNumber,
      imm.administeredBy,
      imm.site,
      imm.nextDueOn,
      imm.notes,
      'manual',
      userId,
      userId,
      atTime(imm.administeredOn, '10:30'),
      now,
    ]),
    {
      // Keep the index used so the array stays explicit when entries change.
      suffix: '',
    }
  );

  const symptoms = buildSymptomEpisodes(today);
  await insertRows(
    client,
    'symptom_entries',
    [
      'id',
      'user_id',
      'symptom_name_snapshot',
      'severity',
      'severity_label',
      'logged_at',
      'entry_date',
      'body_location',
      'context_text',
      'source',
      'custom_fields',
      'started_at',
      'ended_at',
      'body_locations',
      'qualities',
      'associated_symptoms',
      'triggers',
      'phases',
      'impact',
      'peak_severity',
      'severity_timeline',
      'created_at',
      'updated_at',
    ],
    symptoms.map((s): SeedSqlValue[] => [
      s.id,
      userId,
      s.name,
      s.severity,
      s.severityLabel,
      s.loggedAt,
      s.day,
      s.bodyLocation,
      s.contextText,
      'manual',
      '{}',
      s.startedAt,
      s.endedAt,
      s.bodyLocations,
      s.qualities,
      s.associatedSymptoms,
      s.triggers,
      '{}',
      s.impact,
      s.peakSeverity,
      '[]',
      s.startedAt,
      now,
    ]),
    {
      casts: [
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        '::jsonb',
        null,
        null,
        null,
        null,
        null,
        null,
        '::jsonb',
        null,
        null,
        '::jsonb',
        null,
        null,
      ],
    }
  );

  const plan = buildMedicationPlan(today, days);
  const medIds = new Map(plan.medications.map((m) => [m.key, m.id]));
  const scheduleIds = new Map(
    plan.schedules.map((s) => [s.medicationKey, s.id])
  );
  await insertRows(
    client,
    'medications',
    [
      'id',
      'user_id',
      'name',
      'display_name',
      'type_id',
      'route_id',
      'strength_value',
      'strength_unit',
      'dose_amount',
      'dose_unit',
      'reason_text',
      'is_active',
      'is_glp1',
      'is_supplement',
      'nutrients',
      'color',
      'icon',
      'created_at',
      'updated_at',
    ],
    plan.medications.map((m): SeedSqlValue[] => [
      m.id,
      userId,
      m.name,
      m.displayName,
      m.typeId,
      m.routeId,
      m.strengthValue,
      m.strengthUnit,
      m.doseAmount,
      m.doseUnit,
      m.reasonText,
      true,
      m.isGlp1,
      m.isSupplement,
      m.nutrients,
      m.color,
      m.icon,
      m.createdAt,
      m.createdAt,
    ]),
    {
      casts: [
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        '::jsonb',
        null,
        null,
        null,
        null,
      ],
    }
  );

  await insertRows(
    client,
    'medication_schedules',
    [
      'id',
      'medication_id',
      'user_id',
      'schedule_type_id',
      'time_of_day',
      'dose_amount',
      'active',
      'days_of_week',
      'start_date',
      'created_at',
      'updated_at',
    ],
    plan.schedules.map((s): SeedSqlValue[] => [
      s.id,
      medIds.get(s.medicationKey) ?? null,
      userId,
      s.scheduleType,
      s.timeOfDay,
      s.doseAmount,
      s.active,
      s.daysOfWeek,
      s.startDate,
      atTime(s.startDate, '08:00'),
      atTime(s.startDate, '08:00'),
    ])
  );

  await insertRows(
    client,
    'medication_entries',
    [
      'id',
      'medication_id',
      'schedule_id',
      'user_id',
      'status',
      'taken_at',
      'scheduled_for',
      'entry_date',
      'med_name_snapshot',
      'dose_amount_snapshot',
      'dose_unit_snapshot',
      'notes',
      'source',
      'nutrients_snapshot',
      'created_at',
      'updated_at',
    ],
    plan.entries.map((e): SeedSqlValue[] => [
      e.id,
      medIds.get(e.medicationKey) ?? null,
      scheduleIds.get(e.medicationKey) ?? null,
      userId,
      e.status,
      e.takenAt,
      e.scheduledFor,
      e.day,
      e.medName,
      e.doseAmount,
      e.doseUnit,
      e.notes,
      'manual',
      e.nutrientsSnapshot,
      e.takenAt,
      now,
    ]),
    {
      casts: [
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        '::jsonb',
        null,
        null,
      ],
    }
  );

  await insertRows(
    client,
    'injection_entries',
    [
      'id',
      'medication_id',
      'user_id',
      'pen_id',
      'injected_at',
      'entry_date',
      'site',
      'dose_mg',
      'notes',
      'source',
      'custom_fields',
      'created_at',
      'updated_at',
    ],
    plan.injections.map((inj): SeedSqlValue[] => [
      inj.id,
      medIds.get(inj.medicationKey) ?? null,
      userId,
      null,
      inj.injectedAt,
      inj.day,
      inj.site,
      inj.doseMg,
      inj.notes,
      'manual',
      '{}',
      inj.injectedAt,
      now,
    ]),
    {
      casts: [
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        '::jsonb',
        null,
        null,
      ],
    }
  );
}
