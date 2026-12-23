import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  addDays,
  CHALLENGE_DEFAULT_MEMBER_LIMIT,
  CHALLENGE_RULES_VERSION,
  challengePreset,
  type ChallengeGoalType,
  type ChallengePresetId,
  type ChallengeRules,
} from '@workspace/shared';
import { freeExerciseDbImage } from './providerImages.js';
import {
  dayOfWeek,
  formatMinutes,
  hashString,
  insertRows,
  intBetween,
  roundTo,
  unit,
  type SeedSqlValue,
} from './seedUtils.js';

export const DEMO_FAMILY_BIO_MARKER = 'SparkyFitness Demo Family Member';
export const DEMO_FAMILY_HISTORY_DAYS = 45;

export type DemoFamilyKey = 'sarah' | 'kenji' | 'maria' | 'alex';

export interface DemoFamilyAccessPermissions {
  can_manage_diary: boolean;
  can_view_food_library: boolean;
  can_view_exercise_library: boolean;
  can_manage_checkin: boolean;
  can_view_reports: boolean;
  can_manage_medications: boolean;
  can_manage_symptoms: boolean;
  share_external_providers: boolean;
}

interface DemoFamilyMemberDefinition {
  key: DemoFamilyKey;
  fullName: string;
  firstName: string;
  dateOfBirth: string;
  gender: 'female' | 'male';
  hasFamilyAccess: boolean;
  accessPermissions: DemoFamilyAccessPermissions | null;
  stepBase: number;
  stepSwing: number;
  workoutRate: number;
}

const SARAH_PERMISSIONS: DemoFamilyAccessPermissions = {
  can_manage_diary: true,
  can_view_food_library: true,
  can_view_exercise_library: true,
  can_manage_checkin: true,
  can_view_reports: true,
  can_manage_medications: false,
  can_manage_symptoms: false,
  share_external_providers: false,
};

const KENJI_PERMISSIONS: DemoFamilyAccessPermissions = {
  can_manage_diary: true,
  can_view_food_library: true,
  can_view_exercise_library: false,
  can_manage_checkin: true,
  can_view_reports: false,
  can_manage_medications: false,
  can_manage_symptoms: false,
  share_external_providers: false,
};

const MARIA_PERMISSIONS: DemoFamilyAccessPermissions = {
  can_manage_diary: false,
  can_view_food_library: false,
  can_view_exercise_library: false,
  can_manage_checkin: true,
  can_view_reports: true,
  can_manage_medications: true,
  can_manage_symptoms: true,
  share_external_providers: false,
};

export const DEMO_FAMILY_MEMBERS: readonly DemoFamilyMemberDefinition[] = [
  {
    key: 'sarah',
    fullName: 'Sarah Chen',
    firstName: 'Sarah',
    dateOfBirth: '1992-03-14',
    gender: 'female',
    hasFamilyAccess: true,
    accessPermissions: SARAH_PERMISSIONS,
    stepBase: 11400,
    stepSwing: 2400,
    workoutRate: 0.78,
  },
  {
    key: 'kenji',
    fullName: 'Kenji Chen',
    firstName: 'Kenji',
    dateOfBirth: '1990-08-22',
    gender: 'male',
    hasFamilyAccess: true,
    accessPermissions: KENJI_PERMISSIONS,
    stepBase: 10600,
    stepSwing: 2500,
    workoutRate: 0.62,
  },
  {
    key: 'maria',
    fullName: 'Maria Lopez',
    firstName: 'Maria',
    dateOfBirth: '1994-11-05',
    gender: 'female',
    hasFamilyAccess: true,
    accessPermissions: MARIA_PERMISSIONS,
    stepBase: 9800,
    stepSwing: 2200,
    workoutRate: 0.68,
  },
  {
    key: 'alex',
    fullName: 'Alex Rivera',
    firstName: 'Alex',
    dateOfBirth: '1996-01-30',
    gender: 'male',
    hasFamilyAccess: false,
    accessPermissions: null,
    stepBase: 8900,
    stepSwing: 2600,
    workoutRate: 0.48,
  },
];

interface DemoChallengeDefinition {
  key: 'stepsWeek' | 'familyMonth' | 'race100k';
  name: string;
  description: string;
  emoji: string;
  preset: ChallengePresetId;
  startOffset: number;
  endOffset: number;
  goalType: ChallengeGoalType;
  memberKeys: readonly DemoFamilyKey[];
}

const DEMO_CHALLENGE_DEFINITIONS: readonly DemoChallengeDefinition[] = [
  {
    key: 'stepsWeek',
    name: '10K Steps Week',
    description: 'Hit 10,000 steps every day.',
    emoji: '👟',
    preset: 'all_rounder',
    startOffset: -9,
    endOffset: 4,
    goalType: 'stay_active',
    memberKeys: ['sarah', 'kenji', 'maria', 'alex'],
  },
  {
    key: 'familyMonth',
    name: 'Family Move Month',
    description: 'Move a little every day, together.',
    emoji: '🏃',
    preset: 'consistency_30_day',
    startOffset: -12,
    endOffset: 17,
    goalType: 'stay_active',
    memberKeys: ['sarah', 'kenji', 'maria'],
  },
  {
    key: 'race100k',
    name: 'Race to 100K Steps',
    description: 'First family member to 100,000 steps wins.',
    emoji: '🏁',
    preset: 'race_to_100k_steps',
    startOffset: -5,
    endOffset: 9,
    goalType: 'endurance',
    memberKeys: ['sarah', 'kenji'],
  },
];

interface DemoFamilyExerciseDefinition {
  key: 'run' | 'strength' | 'yoga';
  name: string;
  category: string;
  modality: 'duration_distance' | 'weight_reps' | 'duration';
  providerImageUrl: string;
}

const DEMO_FAMILY_EXERCISES: readonly DemoFamilyExerciseDefinition[] = [
  {
    key: 'run',
    name: 'Morning Run',
    category: 'Running',
    modality: 'duration_distance',
    providerImageUrl: freeExerciseDbImage('Trail_Running_Walking'),
  },
  {
    key: 'strength',
    name: 'Strength Circuit',
    category: 'Strength',
    modality: 'weight_reps',
    providerImageUrl: freeExerciseDbImage('Barbell_Bench_Press_-_Medium_Grip'),
  },
  {
    key: 'yoga',
    name: 'Evening Yoga',
    category: 'Flexibility',
    modality: 'duration',
    providerImageUrl: freeExerciseDbImage('Childs_Pose'),
  },
];

/**
 * Deterministic UUID for a seeded family, challenge or activity row. Scoped to
 * the owner account, so two demo accounts (or two test runs) never share rows.
 */
export function demoSeedUuid(
  ownerUserId: string,
  ...parts: readonly (string | number)[]
): string {
  const hex = createHash('sha256')
    .update(
      ['sparkyfitness', 'demo-seed', ownerUserId, ...parts.map(String)].join(
        ':'
      )
    )
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function demoFamilyEmail(ownerEmail: string, key: string): string {
  const normalized = ownerEmail.trim().toLowerCase();
  const at = normalized.lastIndexOf('@');
  const local = at > 0 ? normalized.slice(0, at) : normalized;
  const combined = `${local}.family.${key}`;
  const seed = hashString(normalized).toString(36).padStart(7, '0');
  // Keep the local part within the 64 character limit of the email format.
  const localPart =
    combined.length <= 64 ? combined : `demo.family.${key}.${seed}`;
  // Reserved non-deliverable TLD: no mailbox can receive recovery email for a
  // fixture identity and take over its seeded family access.
  return `${localPart}@demo.invalid`;
}

export function demoFamilyUserId(ownerUserId: string, key: string): string {
  return demoSeedUuid(ownerUserId, 'family-user', key);
}

export function demoFamilyAccessId(ownerUserId: string, key: string): string {
  return demoSeedUuid(ownerUserId, 'family-access', key);
}

export function demoChallengeId(ownerUserId: string, key: string): string {
  return demoSeedUuid(ownerUserId, 'challenge', key);
}

export function demoSeedFamilyUserIds(ownerUserId: string): string[] {
  return DEMO_FAMILY_MEMBERS.map((member) =>
    demoFamilyUserId(ownerUserId, member.key)
  );
}

export function demoSeedChallengeIds(ownerUserId: string): string[] {
  return DEMO_CHALLENGE_DEFINITIONS.map((challenge) =>
    demoChallengeId(ownerUserId, challenge.key)
  );
}

export interface DemoFamilyAccount {
  key: DemoFamilyKey;
  userId: string;
  email: string;
  fullName: string;
  firstName: string;
  dateOfBirth: string;
  gender: string;
  hasFamilyAccess: boolean;
  accessPermissions: DemoFamilyAccessPermissions | null;
  familyAccessId: string | null;
}

export function buildDemoFamilyAccounts(
  ownerUserId: string,
  ownerEmail: string
): DemoFamilyAccount[] {
  return DEMO_FAMILY_MEMBERS.map((member) => ({
    key: member.key,
    userId: demoFamilyUserId(ownerUserId, member.key),
    email: demoFamilyEmail(ownerEmail, member.key),
    fullName: member.fullName,
    firstName: member.firstName,
    dateOfBirth: member.dateOfBirth,
    gender: member.gender,
    hasFamilyAccess: member.hasFamilyAccess,
    accessPermissions: member.accessPermissions,
    familyAccessId: member.hasFamilyAccess
      ? demoFamilyAccessId(ownerUserId, member.key)
      : null,
  }));
}

/**
 * Fails before destructive work when an unrelated account owns one of the
 * fixture addresses. Existing seeded fixtures reuse their deterministic ids
 * and are allowed through for cleanup and replacement.
 */
export async function assertDemoFamilyIdentitiesAvailable(
  client: PoolClient,
  ownerUserId: string,
  ownerEmail: string
): Promise<void> {
  const accounts = buildDemoFamilyAccounts(ownerUserId, ownerEmail);
  const emails = accounts.map((account) => account.email.toLowerCase());
  const ids = accounts.map((account) => account.userId);
  const result = await client.query(
    `SELECT email FROM "user"
      WHERE LOWER(email) = ANY($1::text[])
        AND NOT (id = ANY($2::uuid[]))`,
    [emails, ids]
  );
  const taken = (result.rows as { email: string }[]).map((row) => row.email);
  if (taken.length > 0) {
    throw new Error(
      `Cannot seed the demo family accounts: fixture address already in use by another account (${taken.join(', ')})`
    );
  }
}

export interface DemoChallengeSeed {
  key: string;
  id: string;
  name: string;
  description: string;
  emoji: string;
  preset: ChallengePresetId;
  rules: ChallengeRules;
  startDate: string;
  endDate: string;
  timeZone: string;
  memberLimit: number;
  lateJoin: boolean;
  goalType: ChallengeGoalType;
  memberKeys: readonly DemoFamilyKey[];
}

export function buildDemoChallenges(
  ownerUserId: string,
  today: string
): DemoChallengeSeed[] {
  return DEMO_CHALLENGE_DEFINITIONS.map((definition) => ({
    key: definition.key,
    id: demoChallengeId(ownerUserId, definition.key),
    name: definition.name,
    description: definition.description,
    emoji: definition.emoji,
    preset: definition.preset,
    rules: challengePreset(definition.preset).rules,
    startDate: addDays(today, definition.startOffset),
    endDate: addDays(today, definition.endOffset),
    timeZone: 'UTC',
    memberLimit: CHALLENGE_DEFAULT_MEMBER_LIMIT,
    lateJoin: true,
    goalType: definition.goalType,
    memberKeys: definition.memberKeys,
  }));
}

export interface DemoChallengeMemberSeed {
  challengeId: string;
  userId: string;
  role: 'host' | 'member';
  displayName: string;
  goalType: ChallengeGoalType;
  shareRoutes: boolean;
  joinedAt: Date;
}

export function buildDemoChallengeMembers(
  challenges: readonly DemoChallengeSeed[],
  ownerUserId: string,
  accounts: readonly DemoFamilyAccount[]
): DemoChallengeMemberSeed[] {
  const accountsByKey = new Map(
    accounts.map((account) => [account.key, account])
  );
  const rows: DemoChallengeMemberSeed[] = [];
  for (const challenge of challenges) {
    const start = Date.parse(`${challenge.startDate}T09:00:00Z`);
    rows.push({
      challengeId: challenge.id,
      userId: ownerUserId,
      role: 'host',
      displayName: 'Demo',
      goalType: challenge.goalType,
      shareRoutes: false,
      joinedAt: new Date(start),
    });
    challenge.memberKeys.forEach((key, index) => {
      const account = accountsByKey.get(key);
      if (!account) return;
      rows.push({
        challengeId: challenge.id,
        userId: account.userId,
        role: 'member',
        displayName: account.firstName,
        goalType: 'stay_active',
        shareRoutes: false,
        joinedAt: new Date(start + (index + 1) * 60 * 60 * 1000),
      });
    });
  }
  return rows;
}

export interface DemoFamilyStepsDay {
  id: string;
  userId: string;
  day: string;
  steps: number;
}

export function buildDemoFamilySteps(
  ownerUserId: string,
  today: string,
  days: number = DEMO_FAMILY_HISTORY_DAYS
): DemoFamilyStepsDay[] {
  const rows: DemoFamilyStepsDay[] = [];
  for (const member of DEMO_FAMILY_MEMBERS) {
    const userId = demoFamilyUserId(ownerUserId, member.key);
    for (let offset = 0; offset < days; offset += 1) {
      const day = addDays(today, -offset);
      const weekendBonus = [0, 6].includes(dayOfWeek(day)) ? 900 : 0;
      const variation = intBetween(
        `${ownerUserId}:family-steps:${member.key}:${day}`,
        -member.stepSwing,
        member.stepSwing
      );
      const steps = Math.max(
        4000,
        Math.round((member.stepBase + weekendBonus + variation) / 50) * 50
      );
      rows.push({
        id: demoSeedUuid(ownerUserId, 'family-steps', member.key, day),
        userId,
        day,
        steps,
      });
    }
  }
  return rows;
}

export interface DemoFamilyExerciseSeed {
  id: string;
  userId: string;
  name: string;
  category: string;
  source: string;
  isCustom: boolean;
  modality: string;
  providerImageUrl: string;
}

export function buildDemoFamilyExercises(
  ownerUserId: string,
  accounts: readonly DemoFamilyAccount[]
): DemoFamilyExerciseSeed[] {
  const rows: DemoFamilyExerciseSeed[] = [];
  for (const account of accounts) {
    for (const exercise of DEMO_FAMILY_EXERCISES) {
      rows.push({
        id: demoSeedUuid(
          ownerUserId,
          'family-exercise',
          account.key,
          exercise.key
        ),
        userId: account.userId,
        name: exercise.name,
        category: exercise.category,
        source: 'custom',
        isCustom: true,
        modality: exercise.modality,
        providerImageUrl: exercise.providerImageUrl,
      });
    }
  }
  return rows;
}

/**
 * Spreads the seed hash before using it as a 0..1 roll. A raw FNV-1a hash of
 * two dates that differ in one character stays close, which would make every
 * day fall on the same side of the workout threshold.
 */
function stableFraction(seed: string): number {
  let x = hashString(seed) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 0x100000000;
}

export interface DemoFamilyWorkoutSeed {
  id: string;
  userId: string;
  exerciseId: string;
  exerciseName: string;
  category: string;
  modality: string;
  day: string;
  entryTime: string;
  durationMinutes: number;
  caloriesBurned: number;
  distanceKm: number | null;
  avgHeartRate: number;
  maxHeartRate: number;
  avgSpeedMps: number | null;
  avgCadence: number | null;
  elevationGainMeters: number | null;
  elevationLossMeters: number | null;
  trainingLoad: number;
  aerobicTrainingEffect: number;
  anaerobicTrainingEffect: number;
  movingTimeSeconds: number;
  elapsedTimeSeconds: number;
  source: string;
  notes: string | null;
}

export function buildDemoFamilyWorkouts(
  ownerUserId: string,
  accounts: readonly DemoFamilyAccount[],
  exercises: readonly DemoFamilyExerciseSeed[],
  today: string,
  days: number = DEMO_FAMILY_HISTORY_DAYS
): DemoFamilyWorkoutSeed[] {
  const exerciseByOwnerAndKey = new Map(
    exercises.map((exercise) => [
      `${exercise.userId}:${exercise.name}`,
      exercise,
    ])
  );
  const definitions = new Map(
    DEMO_FAMILY_MEMBERS.map((member) => [member.key, member])
  );
  const rows: DemoFamilyWorkoutSeed[] = [];
  for (const account of accounts) {
    const definition = definitions.get(account.key);
    if (!definition) continue;
    for (let offset = 0; offset < days; offset += 1) {
      const day = addDays(today, -offset);
      const roll = stableFraction(
        `${ownerUserId}:family-workout:${account.key}:${day}`
      );
      if (roll >= definition.workoutRate) continue;
      const kind =
        DEMO_FAMILY_EXERCISES[
          intBetween(
            `${ownerUserId}:family-workout-kind:${account.key}:${day}`,
            0,
            DEMO_FAMILY_EXERCISES.length - 1
          )
        ]!;
      const exercise = exerciseByOwnerAndKey.get(
        `${account.userId}:${kind.name}`
      );
      if (!exercise) continue;
      const seed = `${ownerUserId}:family-workout-detail:${account.key}:${day}`;
      let durationMinutes: number;
      let caloriesPerMinute: number;
      let avgHeartRate: number;
      let startMinutes: number;
      if (kind.key === 'run') {
        durationMinutes = intBetween(`${seed}:duration`, 25, 50);
        caloriesPerMinute = 10.5;
        avgHeartRate = intBetween(`${seed}:hr`, 138, 152);
        startMinutes = 6 * 60 + 30;
      } else if (kind.key === 'strength') {
        durationMinutes = intBetween(`${seed}:duration`, 30, 45);
        caloriesPerMinute = 7;
        avgHeartRate = intBetween(`${seed}:hr`, 112, 128);
        startMinutes = 17 * 60 + 30;
      } else {
        durationMinutes = intBetween(`${seed}:duration`, 20, 35);
        caloriesPerMinute = 4.2;
        avgHeartRate = intBetween(`${seed}:hr`, 92, 106);
        startMinutes = 7 * 60 + 15;
      }
      const caloriesBurned = Math.round(
        durationMinutes * caloriesPerMinute + intBetween(`${seed}:cal`, 0, 25)
      );
      const distanceKm =
        kind.key === 'run'
          ? roundTo(durationMinutes * (0.15 + unit(`${seed}:pace`) * 0.04), 2)
          : null;
      const avgSpeedMps =
        distanceKm === null
          ? null
          : roundTo((distanceKm * 1000) / (durationMinutes * 60), 2);
      rows.push({
        id: demoSeedUuid(ownerUserId, 'family-workout', account.key, day),
        userId: account.userId,
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        category: exercise.category,
        modality: exercise.modality,
        day,
        entryTime: formatMinutes(
          startMinutes + intBetween(`${seed}:time`, 0, 45)
        ),
        durationMinutes,
        caloriesBurned,
        distanceKm,
        avgHeartRate,
        maxHeartRate: avgHeartRate + intBetween(`${seed}:max-hr`, 12, 24),
        avgSpeedMps,
        avgCadence:
          kind.key === 'run' ? intBetween(`${seed}:cadence`, 160, 172) : null,
        elevationGainMeters:
          kind.key === 'run' ? roundTo(unit(`${seed}:elev`) * 45 + 5, 1) : null,
        elevationLossMeters:
          kind.key === 'run' ? roundTo(unit(`${seed}:elev`) * 45 + 5, 1) : null,
        trainingLoad: Math.round(durationMinutes * 5.5),
        aerobicTrainingEffect:
          kind.key === 'run' ? 3.2 : kind.key === 'strength' ? 2.6 : 1.6,
        anaerobicTrainingEffect:
          kind.key === 'run' ? 1.4 : kind.key === 'strength' ? 1.8 : 0.8,
        movingTimeSeconds: durationMinutes * 60 - 30,
        elapsedTimeSeconds: durationMinutes * 60,
        source: 'manual',
        notes: null,
      });
    }
  }
  return rows;
}

/**
 * Adds the demo family accounts, family access links, three challenges and the
 * family members' steps and workouts, then queues the challenge days for
 * scoring. Runs inside the caller's seed transaction (system client).
 */
export async function insertFamilyAndChallenges(
  client: PoolClient,
  ownerUserId: string,
  ownerEmail: string,
  today: string
): Promise<void> {
  const now = new Date();
  const accounts = buildDemoFamilyAccounts(ownerUserId, ownerEmail);
  const challenges = buildDemoChallenges(ownerUserId, today);
  const members = buildDemoChallengeMembers(challenges, ownerUserId, accounts);
  const steps = buildDemoFamilySteps(ownerUserId, today);
  const exercises = buildDemoFamilyExercises(ownerUserId, accounts);
  const workouts = buildDemoFamilyWorkouts(
    ownerUserId,
    accounts,
    exercises,
    today
  );
  const familyIds = accounts.map((account) => account.userId);

  await insertRows(
    client,
    '"user"',
    [
      'id',
      'email',
      'name',
      'image',
      'email_verified',
      'created_at',
      'updated_at',
    ],
    accounts.map((account): SeedSqlValue[] => [
      account.userId,
      account.email,
      account.fullName,
      null,
      true,
      now,
      now,
    ])
  );

  // The first-user trigger can promote a row inserted while no admin exists;
  // the family accounts are never admins, and this transaction has not
  // committed yet, so they are never visible as one.
  await client.query(
    'UPDATE "user" SET role = \'user\' WHERE id = ANY($1::uuid[])',
    [familyIds]
  );

  await insertRows(
    client,
    'profiles',
    [
      'id',
      'full_name',
      'avatar_url',
      'date_of_birth',
      'gender',
      'bio',
      'is_demo_account',
      'created_at',
      'updated_at',
    ],
    accounts.map((account): SeedSqlValue[] => [
      account.userId,
      account.fullName,
      null,
      account.dateOfBirth,
      account.gender,
      DEMO_FAMILY_BIO_MARKER,
      true,
      now,
      now,
    ])
  );

  await client.query(
    'UPDATE onboarding_status SET onboarding_complete = true, updated_at = NOW() WHERE user_id = ANY($1::uuid[])',
    [familyIds]
  );

  await insertRows(
    client,
    'user_goals',
    ['user_id', 'created_at', 'updated_at'],
    accounts.map((account): SeedSqlValue[] => [account.userId, now, now])
  );

  const accessStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  await insertRows(
    client,
    'family_access',
    [
      'id',
      'owner_user_id',
      'family_user_id',
      'family_email',
      'access_permissions',
      'access_start_date',
      'access_end_date',
      'is_active',
      'status',
      'created_at',
      'updated_at',
    ],
    accounts
      .filter(
        (
          account
        ): account is DemoFamilyAccount & {
          accessPermissions: DemoFamilyAccessPermissions;
          familyAccessId: string;
        } => account.hasFamilyAccess && account.accessPermissions !== null
      )
      .map((account): SeedSqlValue[] => [
        account.familyAccessId,
        ownerUserId,
        account.userId,
        account.email,
        JSON.stringify(account.accessPermissions),
        accessStart,
        null,
        true,
        'active',
        now,
        now,
      ]),
    {
      casts: [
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
      ],
    }
  );

  await insertRows(
    client,
    'challenges',
    [
      'id',
      'owner_user_id',
      'name',
      'description',
      'emoji',
      'template',
      'rules',
      'rules_version',
      'start_date',
      'end_date',
      'time_zone',
      'member_limit',
      'late_join',
      'created_at',
      'updated_at',
    ],
    challenges.map((challenge): SeedSqlValue[] => [
      challenge.id,
      ownerUserId,
      challenge.name,
      challenge.description,
      challenge.emoji,
      challenge.preset,
      JSON.stringify(challenge.rules),
      CHALLENGE_RULES_VERSION,
      challenge.startDate,
      challenge.endDate,
      challenge.timeZone,
      challenge.memberLimit,
      challenge.lateJoin,
      now,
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
        '::jsonb',
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
      ],
    }
  );

  await insertRows(
    client,
    'challenge_members',
    [
      'challenge_id',
      'user_id',
      'role',
      'display_name',
      'goal_type',
      'share_routes',
      'joined_at',
    ],
    members.map((member): SeedSqlValue[] => [
      member.challengeId,
      member.userId,
      member.role,
      member.displayName,
      member.goalType,
      member.shareRoutes,
      member.joinedAt,
    ])
  );

  await insertRows(
    client,
    'challenge_rule_changes',
    ['challenge_id', 'changed_by_user_id', 'effective_from', 'rules'],
    challenges.map((challenge): SeedSqlValue[] => [
      challenge.id,
      ownerUserId,
      challenge.startDate,
      JSON.stringify(challenge.rules),
    ]),
    { casts: [null, null, null, '::jsonb'] }
  );

  const exerciseImageById = new Map(
    exercises.map((exercise) => [exercise.id, exercise.providerImageUrl])
  );

  await insertRows(
    client,
    'exercises',
    [
      'id',
      'user_id',
      'name',
      'category',
      'source',
      'is_custom',
      'modality',
      'created_at',
      'updated_at',
      'images',
    ],
    exercises.map((exercise): SeedSqlValue[] => [
      exercise.id,
      exercise.userId,
      exercise.name,
      exercise.category,
      exercise.source,
      exercise.isCustom,
      exercise.modality,
      now,
      now,
      JSON.stringify([exercise.providerImageUrl]),
    ])
  );

  await insertRows(
    client,
    'exercise_entries',
    [
      'id',
      'user_id',
      'exercise_id',
      'exercise_name',
      'category',
      'duration_minutes',
      'calories_burned',
      'entry_date',
      'entry_time',
      'distance',
      'avg_heart_rate',
      'max_heart_rate',
      'avg_speed_mps',
      'avg_cadence',
      'elevation_gain_meters',
      'elevation_loss_meters',
      'training_load',
      'aerobic_training_effect',
      'anaerobic_training_effect',
      'moving_time_seconds',
      'elapsed_time_seconds',
      'source',
      'modality',
      'notes',
      'updated_at',
      'images',
    ],
    workouts.map((workout): SeedSqlValue[] => {
      const imageUrl = exerciseImageById.get(workout.exerciseId);
      return [
        workout.id,
        workout.userId,
        workout.exerciseId,
        workout.exerciseName,
        workout.category,
        workout.durationMinutes,
        workout.caloriesBurned,
        workout.day,
        workout.entryTime,
        workout.distanceKm,
        workout.avgHeartRate,
        workout.maxHeartRate,
        workout.avgSpeedMps,
        workout.avgCadence,
        workout.elevationGainMeters,
        workout.elevationLossMeters,
        workout.trainingLoad,
        workout.aerobicTrainingEffect,
        workout.anaerobicTrainingEffect,
        workout.movingTimeSeconds,
        workout.elapsedTimeSeconds,
        workout.source,
        workout.modality,
        workout.notes,
        now,
        imageUrl ? JSON.stringify([imageUrl]) : '[]',
      ];
    })
  );

  await insertRows(
    client,
    'check_in_measurements',
    ['id', 'user_id', 'entry_date', 'steps', 'created_at', 'updated_at'],
    steps.map((step): SeedSqlValue[] => [
      step.id,
      step.userId,
      step.day,
      step.steps,
      now,
      now,
    ])
  );

  // The triggers above queue the days the family members have data for; queue
  // every member-day of each challenge with an older timestamp so the score
  // pass right after commit can run them without waiting for the quiet window.
  const queuedAt = new Date(now.getTime() - 2 * 60 * 1000);
  const queueRows: SeedSqlValue[][] = [];
  for (const challenge of challenges) {
    const lastDay =
      challenge.endDate && challenge.endDate < today
        ? challenge.endDate
        : today;
    const challengeMembers = members.filter(
      (member) => member.challengeId === challenge.id
    );
    for (const member of challengeMembers) {
      for (
        let day = challenge.startDate;
        day <= lastDay;
        day = addDays(day, 1)
      ) {
        queueRows.push([challenge.id, member.userId, day, queuedAt]);
      }
    }
  }
  await insertRows(
    client,
    'challenge_score_queue',
    ['challenge_id', 'user_id', 'day', 'queued_at'],
    queueRows,
    {
      suffix:
        'ON CONFLICT (challenge_id, user_id, day) DO UPDATE SET queued_at = EXCLUDED.queued_at',
    }
  );
}

/**
 * Removes only the rows this seed owns: its three deterministic challenges,
 * its seeded family access links and the marked family accounts (whose
 * workouts, steps and other rows cascade with them). Leaves challenges the
 * demo user made by hand and every real account alone.
 */
export async function cleanupFamilyAndChallengeSeed(
  client: PoolClient,
  ownerUserId: string
): Promise<void> {
  const challengeIds = demoSeedChallengeIds(ownerUserId);
  const familyIds = demoSeedFamilyUserIds(ownerUserId);
  const accessIds = DEMO_FAMILY_MEMBERS.filter(
    (member) => member.hasFamilyAccess
  ).map((member) => demoFamilyAccessId(ownerUserId, member.key));

  // Delete by the deterministic seeded IDs, independent of the current owner:
  // a host handoff must not leave a challenge behind that blocks re-seeding
  // with the same primary key.
  await client.query('DELETE FROM challenges WHERE id = ANY($1::uuid[])', [
    challengeIds,
  ]);
  await client.query(
    'DELETE FROM family_access WHERE id = ANY($1::uuid[]) OR family_user_id = ANY($2::uuid[])',
    [accessIds, familyIds]
  );
  // Better Auth does not tie verification tokens to the user row by a foreign
  // key, and reset recreates the fixture with the same id; drop outstanding
  // tokens so an old reset link cannot claim the new fixture.
  await client.query('DELETE FROM verification WHERE value = ANY($1::text[])', [
    familyIds,
  ]);
  await client.query(
    `DELETE FROM "user"
      WHERE id = ANY($1::uuid[])
        AND EXISTS (
          SELECT 1 FROM profiles p
           WHERE p.id = "user".id AND p.bio = $2
        )`,
    [familyIds, DEMO_FAMILY_BIO_MARKER]
  );
}
