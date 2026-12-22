import { describe, it, expect } from 'vitest';
import {
  addDays,
  BUILT_IN_MOODS,
  LAB_MARKER_PRESETS,
  moodValueToTag,
} from '@workspace/shared';
import {
  DEFAULT_DEMO_SEED_DAYS,
  MAX_DEMO_SEED_DAYS,
  normalizeSeedDays,
} from '../services/demoSeed/seedUtils.js';
import {
  buildBodyBatterySamples,
  buildDailyHealthMetrics,
  buildDailyVitalsSeries,
  buildFastingLogs,
  buildHeartRateSamples,
  buildMoodEntries,
  buildOralCareSessions,
  buildRawStressDays,
  buildSleepEntries,
  buildStepsSamplesForDay,
  buildStressSamples,
} from '../services/demoSeed/healthSeedData.js';
import {
  buildImmunizations,
  buildLabDraws,
  buildMedicationPlan,
  buildSymptomEpisodes,
  MEDICATION_HISTORY_DAYS,
} from '../services/demoSeed/clinicalSeedData.js';
import {
  buildScheduledWorkouts,
  buildGpsRuns,
  DEMO_EXERCISES,
} from '../services/demoSeed/activitySeedData.js';
import {
  buildNutritionPlan,
  computeBeerTime,
  DEMO_FOODS,
} from '../services/demoSeed/nutritionSeedData.js';
import {
  buildChatMessages,
  buildCycleHistory,
  buildJournalEntries,
} from '../services/demoSeed/lifestyleSeedData.js';
import {
  buildDemoChallengeMembers,
  buildDemoChallenges,
  buildDemoFamilyAccounts,
  buildDemoFamilyExercises,
  buildDemoFamilySteps,
  buildDemoFamilyWorkouts,
  DEMO_FAMILY_BIO_MARKER,
  DEMO_FAMILY_HISTORY_DAYS,
  DEMO_FAMILY_MEMBERS,
  demoFamilyEmail,
  demoSeedUuid,
} from '../services/demoSeed/familySeedData.js';

const TODAY = '2026-12-21'; // Monday
const DAYS = DEFAULT_DEMO_SEED_DAYS;

const dow = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

describe('demo seed day normalization', () => {
  it('defaults to 120 days and clamps to 1..365', () => {
    expect(DEFAULT_DEMO_SEED_DAYS).toBe(120);
    expect(MAX_DEMO_SEED_DAYS).toBe(365);
    expect(normalizeSeedDays(Number.NaN)).toBe(120);
    expect(normalizeSeedDays(400)).toBe(365);
    expect(normalizeSeedDays(0)).toBe(1);
    expect(normalizeSeedDays(30)).toBe(30);
  });
});

describe('demo seed health history', () => {
  it('builds 120 days of check-ins and Garmin metrics with trends', () => {
    const vitals = buildDailyVitalsSeries(TODAY, DAYS);
    expect(vitals).toHaveLength(120);
    expect(vitals[0].day).toBe(addDays(TODAY, -119));
    expect(vitals[vitals.length - 1].day).toBe(TODAY);
    const first = vitals[0];
    const last = vitals[vitals.length - 1];
    const weightLoss = first.weight - last.weight;
    expect(weightLoss).toBeGreaterThan(4.5);
    expect(weightLoss).toBeLessThan(6.5);
    expect(first.waist).toBeGreaterThan(last.waist);
    expect(first.hips).toBeGreaterThan(last.hips);
    expect(first.bodyFat).toBeGreaterThan(last.bodyFat);
    expect(last.muscleMass).toBeGreaterThan(first.muscleMass);
    expect(first.restingHeartRate).toBeGreaterThan(last.restingHeartRate);
    for (const day of vitals) {
      expect(day.steps).toBeGreaterThanOrEqual(7000);
      expect(day.steps).toBeLessThanOrEqual(12000);
    }

    const metrics = buildDailyHealthMetrics(vitals);
    expect(metrics).toHaveLength(120);
    expect(metrics[metrics.length - 1].vo2Max).toBeGreaterThan(
      metrics[0].vo2Max
    );
    expect(metrics[metrics.length - 1].fitnessAge).toBeLessThan(
      metrics[0].fitnessAge
    );
    for (let i = 0; i < metrics.length; i++) {
      expect(metrics[i].restingHeartRate).toBe(vitals[i].restingHeartRate);
      expect(metrics[i].totalSteps).toBe(vitals[i].steps);
      expect(metrics[i].avgStressLevel).toBeGreaterThanOrEqual(20);
      expect(metrics[i].avgStressLevel).toBeLessThanOrEqual(45);
      expect(metrics[i].bodyBatteryHighest).toBeGreaterThan(
        metrics[i].bodyBatteryLowest
      );
      expect(metrics[i].trainingReadinessScore).toBeGreaterThanOrEqual(60);
    }
  });

  it('builds varied sleep with matching hypnogram totals', () => {
    const entries = buildSleepEntries(TODAY, DAYS);
    expect(entries).toHaveLength(120);
    const withStages = entries.filter((e) => e.stages.length > 0);
    expect(withStages).toHaveLength(21);
    expect(entries.slice(0, 99).every((e) => e.stages.length === 0)).toBe(true);
    const signatures = new Set(
      withStages.map((e) => e.stages.map((s) => s.durationSeconds).join(','))
    );
    expect(signatures.size).toBeGreaterThan(15);

    for (const night of entries) {
      expect(night.durationSeconds).toBeGreaterThanOrEqual(7 * 3600);
      expect(night.durationSeconds).toBeLessThanOrEqual(8.5 * 3600);
      expect(night.timeAsleepSeconds).toBe(
        night.durationSeconds - night.awakeSeconds
      );
      expect(night.deepSeconds).toBeGreaterThanOrEqual(4200);
      expect(night.deepSeconds).toBeLessThanOrEqual(6600);
      expect(night.remSeconds).toBeGreaterThanOrEqual(5400);
      expect(night.remSeconds).toBeLessThanOrEqual(8100);
      expect(night.awakeSeconds).toBeGreaterThanOrEqual(900);
      expect(night.lightSeconds).toBeGreaterThan(0);
      expect(night.sleepScore).toBeGreaterThanOrEqual(60);
      expect(night.sleepScore).toBeLessThanOrEqual(90);
      expect(Number.isInteger(night.sparkySleepScore)).toBe(true);
      expect(night.sparkySleepScore).toBeGreaterThan(0);
      expect(night.sparkySleepScore).toBeLessThanOrEqual(100);
      if (night.stages.length === 0) continue;
      let cursor = night.bedtime.getTime();
      const totals = { light: 0, deep: 0, rem: 0, awake: 0 };
      for (const stage of night.stages) {
        expect(stage.startTime.getTime()).toBe(cursor);
        expect(stage.endTime.getTime() - stage.startTime.getTime()).toBe(
          stage.durationSeconds * 1000
        );
        cursor = stage.endTime.getTime();
        totals[stage.type] += stage.durationSeconds;
      }
      expect(cursor).toBe(night.wakeTime.getTime());
      expect(totals.light).toBe(night.lightSeconds);
      expect(totals.deep).toBe(night.deepSeconds);
      expect(totals.rem).toBe(night.remSeconds);
      expect(totals.awake).toBe(night.awakeSeconds);
    }
  });

  it('builds ~60 completed fasts over 70 days plus one active fast', () => {
    const nowMs = Date.parse(`${TODAY}T12:00:00Z`);
    const fasts = buildFastingLogs(TODAY, DAYS, nowMs);
    const completed = fasts.filter((f) => f.status === 'COMPLETED');
    const active = fasts.filter((f) => f.status === 'ACTIVE');
    expect(completed.length).toBeGreaterThanOrEqual(50);
    expect(completed.length).toBeLessThanOrEqual(66);
    expect(active).toHaveLength(1);
    const types = new Set(completed.map((f) => f.fastingType));
    expect(types).toEqual(
      new Set(['16:8 Intermittent Fast', '20:4 Warrior', '24h Fast'])
    );
    for (let i = 0; i < completed.length; i++) {
      const fast = completed[i]!;
      expect(fast.endTime).not.toBeNull();
      expect(fast.durationMinutes).not.toBeNull();
      expect(fast.durationMinutes!).toBe(
        Math.round(
          (fast.endTime!.getTime() - fast.startTime.getTime()) / 60_000
        )
      );
      expect(fast.durationMinutes!).toBeGreaterThanOrEqual(16 * 60 - 1);
      if (fast.endTime!.getTime() < fast.targetEndTime.getTime()) {
        expect(fast.fastingType).toBe('24h Fast');
        expect(fast.outcome).toBe('ended_early');
        expect(fast.endReason).toBe('chose_to_end');
      } else {
        expect(fast.outcome).toBe('completed');
        expect(fast.endReason).toBe('target_reached');
      }
      if (i > 0) {
        expect(completed[i - 1]!.endTime!.getTime()).toBeLessThanOrEqual(
          fast.startTime.getTime()
        );
      }
      const daysAgo = Math.floor(
        (Date.parse(`${TODAY}T00:00:00Z`) - fast.endTime!.getTime()) /
          86_400_000
      );
      expect(daysAgo).toBeGreaterThanOrEqual(1);
    }
    const activeFast = active[0];
    expect(activeFast.endTime).toBeNull();
    expect(
      activeFast.targetEndTime.getTime() - activeFast.startTime.getTime()
    ).toBe(16 * 60 * 60 * 1000);
    expect(activeFast.startTime.getTime()).toBe(nowMs - 14 * 60 * 60 * 1000);
  });

  it('builds mood entries on the 10-100 scale with matching tags', () => {
    const entries = buildMoodEntries(TODAY, DAYS);
    const byDay = new Map<string, number>();
    for (const entry of entries) {
      byDay.set(entry.day, (byDay.get(entry.day) ?? 0) + 1);
    }
    expect(byDay.size).toBe(90);
    expect(byDay.has(TODAY)).toBe(true);
    expect(byDay.has(addDays(TODAY, -89))).toBe(true);
    expect(byDay.has(addDays(TODAY, -90))).toBe(false);
    for (const count of byDay.values()) {
      expect(count).toBeGreaterThanOrEqual(1);
      expect(count).toBeLessThanOrEqual(2);
    }
    const builtIn = new Set(BUILT_IN_MOODS.map((m) => m.name));
    const values = new Set<number>();
    const tags = new Set<string>();
    for (const entry of entries) {
      expect(entry.moodValue % 10).toBe(0);
      expect(entry.moodValue).toBeGreaterThanOrEqual(10);
      expect(entry.moodValue).toBeLessThanOrEqual(90);
      expect(entry.tags[0]).toBe(moodValueToTag(entry.moodValue));
      for (const tag of entry.tags) expect(builtIn.has(tag)).toBe(true);
      for (const extra of entry.tags.slice(1)) {
        expect([
          'tired',
          'low',
          'sensitive',
          'anxious',
          'irritable',
          'energetic',
        ]).toContain(extra);
        if (entry.moodValue < 60) expect(extra).not.toBe('energetic');
      }
      values.add(entry.moodValue);
      for (const tag of entry.tags) tags.add(tag);
    }
    expect(values.size).toBeGreaterThanOrEqual(5);
    expect(tags.size).toBeGreaterThanOrEqual(5);
  });

  it('builds oral care with roughly four minutes a day', () => {
    const sessions = buildOralCareSessions(TODAY, DAYS);
    const days = new Map<
      string,
      { brushing: number; flossing: number; seconds: number }
    >();
    for (const session of sessions) {
      const day = days.get(session.day) ?? {
        brushing: 0,
        flossing: 0,
        seconds: 0,
      };
      if (session.careType === 'brushing') day.brushing += 1;
      if (session.careType === 'flossing') day.flossing += 1;
      day.seconds += session.durationSeconds;
      days.set(session.day, day);
    }
    expect(days.size).toBeGreaterThanOrEqual(115);
    const averageSeconds =
      sessions.reduce((sum, s) => sum + s.durationSeconds, 0) / 120;
    expect(averageSeconds).toBeGreaterThan(3.5 * 60);
    expect(averageSeconds).toBeLessThan(5 * 60);
    expect([...days.values()].some((d) => d.brushing < 2)).toBe(true);
    expect(
      [...days.values()].filter((d) => d.flossing > 0).length
    ).toBeGreaterThan(60);
  });

  it('builds intraday series and Raw Stress Data JSON', () => {
    const hr = buildHeartRateSamples(TODAY, DAYS);
    expect(hr.size).toBe(30);
    const firstHr = hr.get(TODAY)!;
    expect(firstHr).toHaveLength(48);
    expect(Date.parse(firstHr[1].t) - Date.parse(firstHr[0].t)).toBe(
      30 * 60_000
    );
    for (const sample of firstHr) {
      expect(sample.bpm).toBeGreaterThanOrEqual(40);
      expect(sample.bpm).toBeLessThanOrEqual(180);
    }
    const stress = buildStressSamples(TODAY, DAYS);
    expect(stress.size).toBe(60);
    for (const sample of stress.get(TODAY)!) {
      expect(sample.level).toBeGreaterThanOrEqual(0);
      expect(sample.level).toBeLessThanOrEqual(100);
    }
    const battery = buildBodyBatterySamples(TODAY, DAYS);
    expect(battery.size).toBe(60);
    for (const sample of battery.get(TODAY)!) {
      expect(sample.level).toBeGreaterThanOrEqual(5);
      expect(sample.level).toBeLessThanOrEqual(100);
    }
    const raw = buildRawStressDays(TODAY, DAYS);
    expect(raw).toHaveLength(60);
    for (const day of raw) {
      const parsed: unknown = JSON.parse(day.value);
      expect(Array.isArray(parsed)).toBe(true);
      const readings = parsed as { time: string; stress_level: number }[];
      expect(readings).toHaveLength(48);
      for (const reading of readings) {
        expect(typeof reading.time).toBe('string');
        expect(reading.stress_level).toBeGreaterThanOrEqual(0);
        expect(reading.stress_level).toBeLessThanOrEqual(100);
      }
    }
    const vitals = buildDailyVitalsSeries(TODAY, DAYS);
    const steps = buildStepsSamplesForDay(TODAY, vitals[0].steps);
    expect(steps.reduce((sum, block) => sum + block.steps, 0)).toBe(
      vitals[0].steps
    );
    expect(
      steps.every(
        (block) =>
          block.seconds ===
          Math.min(3600, Math.max(60, Math.floor(block.steps * 0.6)))
      )
    ).toBe(true);
    expect(steps.every((block) => block.steps * 60 >= 40 * block.seconds)).toBe(
      true
    );
  });
});

describe('demo seed clinical records', () => {
  it('builds four lab draws with improving markers and latest High/Low', () => {
    const draws = buildLabDraws(TODAY);
    expect(draws).toHaveLength(4);
    expect(draws.map((d) => d.day)).toEqual([
      addDays(TODAY, -280),
      addDays(TODAY, -190),
      addDays(TODAY, -100),
      addDays(TODAY, -10),
    ]);
    const validKeys = new Set(LAB_MARKER_PRESETS.map((p) => p.key));
    for (const draw of draws) {
      expect(draw.results).toHaveLength(14);
      for (const result of draw.results) {
        expect(validKeys.has(result.markerKey)).toBe(true);
        expect(result.unit.length).toBeGreaterThan(0);
      }
    }
    const latest = draws[3];
    const highKeys = latest.results
      .filter((r) => r.flag === 'high')
      .map((r) => r.markerKey);
    const lowKeys = latest.results
      .filter((r) => r.flag === 'low')
      .map((r) => r.markerKey);
    expect(highKeys).toContain('ldl');
    expect(lowKeys).toContain('vitamin_d');
    const series = (key: string) =>
      draws.map((d) => d.results.find((r) => r.markerKey === key)!.value);
    expect(series('ldl')).toEqual([142, 128, 114, 104]);
    expect(series('vitamin_d')).toEqual([22, 25, 27, 28]);
    expect(series('total_cholesterol')).toEqual([226, 214, 202, 188]);
    expect(series('hba1c')).toEqual([5.6, 5.5, 5.4, 5.3]);
    expect(series('crp')).toEqual([4.2, 3.1, 2.2, 1.4]);
  });

  it('builds 15 immunizations with clinics, lots and valid due dates', () => {
    const immunizations = buildImmunizations(TODAY);
    expect(immunizations.length).toBeGreaterThanOrEqual(12);
    expect(immunizations.length).toBeLessThanOrEqual(16);
    for (const imm of immunizations) {
      expect(imm.lotNumber.length).toBeGreaterThan(0);
      expect(imm.administeredBy.length).toBeGreaterThan(0);
      expect(imm.site.length).toBeGreaterThan(0);
      expect(imm.doseNumber).toBeGreaterThanOrEqual(1);
      if (imm.nextDueOn) {
        expect(Date.parse(imm.nextDueOn)).toBeGreaterThanOrEqual(
          Date.parse(imm.administeredOn)
        );
      }
    }
  });

  it('builds 16 symptom episodes with severity, duration and triggers', () => {
    const symptoms = buildSymptomEpisodes(TODAY);
    expect(symptoms).toHaveLength(16);
    for (const symptom of symptoms) {
      expect(symptom.severity).toBeGreaterThanOrEqual(1);
      expect(symptom.severity).toBeLessThanOrEqual(10);
      expect(symptom.endedAt.getTime()).toBeGreaterThan(
        symptom.startedAt.getTime()
      );
      expect(symptom.bodyLocations.length).toBeGreaterThan(0);
      expect(symptom.triggers.length).toBeGreaterThan(0);
      expect(symptom.severityLabel).toBe(
        symptom.severity <= 3
          ? 'mild'
          : symptom.severity <= 6
            ? 'moderate'
            : 'severe'
      );
      const daysAgo = Math.round(
        (Date.parse(`${TODAY}T00:00:00Z`) -
          Date.parse(`${symptom.day}T00:00:00Z`)) /
          86_400_000
      );
      expect(daysAgo).toBeGreaterThanOrEqual(0);
      expect(daysAgo).toBeLessThanOrEqual(60);
    }
  });

  it('backdates medications, logs ~90% adherence and weekly injections', () => {
    const plan = buildMedicationPlan(TODAY, DAYS);
    expect(plan.startDay).toBe(addDays(TODAY, -MEDICATION_HISTORY_DAYS));
    expect(plan.medications).toHaveLength(3);
    expect(plan.schedules).toHaveLength(3);
    const glp1Schedule = plan.schedules.find(
      (s) => s.medicationKey === 'glp1'
    )!;
    expect(glp1Schedule.scheduleType).toBe('weekly');
    expect(glp1Schedule.daysOfWeek).toEqual([4]);
    expect(glp1Schedule.startDate).toBe(plan.startDay);
    for (const schedule of plan.schedules) {
      expect(schedule.startDate).toBe(plan.startDay);
    }
    for (const med of plan.medications) {
      expect(med.createdAt.getTime()).toBe(
        new Date(`${plan.startDay}T08:00:00Z`).getTime()
      );
    }

    const recentStart = addDays(TODAY, -13);
    const recent = plan.entries.filter((e) => e.day >= recentStart);
    const omegaDays = new Set(
      recent.filter((e) => e.medicationKey === 'omega').map((e) => e.day)
    );
    const vitDays = new Set(
      recent.filter((e) => e.medicationKey === 'vitd').map((e) => e.day)
    );
    expect(omegaDays.size).toBeGreaterThanOrEqual(12);
    expect(omegaDays.size).toBeLessThanOrEqual(13);
    expect(vitDays.size).toBeGreaterThanOrEqual(12);
    expect(vitDays.size).toBeLessThanOrEqual(13);
    const totalTaken = omegaDays.size + vitDays.size;
    expect(totalTaken).toBeLessThan(28);

    expect(plan.injections.length).toBeGreaterThan(10);
    for (const injection of plan.injections) {
      expect(dow(injection.day)).toBe(4);
      expect(injection.doseMg).toBe(0.5);
      expect(injection.site.length).toBeGreaterThan(0);
    }
    const injectionDays = plan.injections.map((i) => i.day);
    expect(new Set(injectionDays).size).toBe(injectionDays.length);
  });
});

describe('demo seed workouts', () => {
  it('schedules Mon/Wed/Fri per-lift lifts, Tue/Thu/Sat runs, Sunday yoga', () => {
    const entries = buildScheduledWorkouts(TODAY, DAYS);
    expect(entries.length).toBeGreaterThan(180);
    const exerciseKeys = new Set(DEMO_EXERCISES.map((e) => e.key));
    const allowedModalities = new Set([
      'weight_reps',
      'reps_only',
      'bodyweight_reps',
      'weight_duration',
      'weight_distance',
      'duration',
      'duration_distance',
    ]);
    const strength = entries.filter((e) => e.modality === 'weight_reps');
    const runs = entries.filter((e) => e.modality === 'duration_distance');
    const yoga = entries.filter((e) => e.modality === 'duration');

    for (const entry of entries) {
      expect(exerciseKeys.has(entry.exerciseKey)).toBe(true);
      expect(allowedModalities.has(entry.modality)).toBe(true);
      expect(entry.sets.length).toBeGreaterThan(0);
    }
    for (const entry of strength) {
      expect([1, 3, 5]).toContain(dow(entry.day));
      expect(entry.sets).toHaveLength(4);
      expect(entry.sets[3].weight).toBeGreaterThan(0);
      expect(entry.sets.filter((s) => s.isPr).length).toBeLessThanOrEqual(1);
    }
    const liftsPerMonday = new Map<string, Set<string>>();
    for (const entry of strength) {
      if (dow(entry.day) !== 1) continue;
      const set = liftsPerMonday.get(entry.day) ?? new Set<string>();
      set.add(entry.exerciseKey);
      liftsPerMonday.set(entry.day, set);
    }
    expect([...liftsPerMonday.values()].some((set) => set.size === 3)).toBe(
      true
    );
    const bench = strength
      .filter((e) => e.exerciseKey === 'bench')
      .sort((a, b) => a.day.localeCompare(b.day));
    expect(bench.length).toBeGreaterThan(10);
    for (let i = 1; i < bench.length; i++) {
      expect(bench[i].sets[3].weight!).toBeGreaterThanOrEqual(
        bench[i - 1].sets[3].weight!
      );
    }
    expect(bench[bench.length - 1].sets[3].weight!).toBeGreaterThanOrEqual(
      bench[0].sets[3].weight! + 5
    );
    expect(entries.some((e) => e.sets.some((s) => s.isPr))).toBe(true);

    for (const entry of runs) {
      expect([2, 4, 6]).toContain(dow(entry.day));
      expect(entry.day).not.toBe(TODAY);
      expect(entry.day).not.toBe(addDays(TODAY, -1));
      expect(entry.sets).toHaveLength(1);
      expect(entry.distanceKm).toBeGreaterThan(3);
      expect(entry.sets[0].durationSeconds!).toBeGreaterThan(0);
      expect(entry.sets[0].distanceKm).toBe(entry.distanceKm);
    }
    const easyRuns = runs
      .filter((e) => e.exerciseKey === 'easyRun')
      .sort((a, b) => a.day.localeCompare(b.day));
    expect(easyRuns[easyRuns.length - 1].avgSpeedMps!).toBeGreaterThan(
      easyRuns[0].avgSpeedMps!
    );
    for (const entry of yoga) {
      expect(dow(entry.day)).toBe(0);
      expect(entry.sets[0].durationSeconds!).toBeGreaterThanOrEqual(40 * 60);
    }
    expect(yoga.length).toBeGreaterThan(5);
    // The two GPS run days are not duplicated by scheduled runs.
    for (const entry of [...runs, ...yoga, ...strength]) {
      expect(entry.exerciseKey.startsWith('gpsRun')).toBe(false);
    }
  });

  it('keeps both GPS runs with laps, zones and activity details', () => {
    const runs = buildGpsRuns(TODAY);
    expect(runs).toHaveLength(2);
    expect(new Set(runs.map((r) => r.day))).toEqual(
      new Set([TODAY, addDays(TODAY, -1)])
    );
    for (const run of runs) {
      expect(run.laps).toHaveLength(5);
      expect(run.zones).toHaveLength(5);
      expect(run.laps.reduce((sum, lap) => sum + lap.dur, 0)).toBe(
        run.setDuration
      );
      expect(String(run.details.startTimeLocal)).toContain(run.day);
    }
  });

  it('uses a Free Exercise DB photo for every demo exercise', () => {
    for (const exercise of DEMO_EXERCISES) {
      expect(exercise.providerImageUrl).toMatch(
        /^https:\/\/raw\.githubusercontent\.com\/yuhonas\/free-exercise-db\/main\/exercises\/.+\/0\.jpg$/
      );
    }
  });
});

describe('demo seed nutrition', () => {
  const foods = new Map(DEMO_FOODS.map((f) => [f.key, f]));

  it('uses an Open Food Facts photo for every demo food', () => {
    for (const food of DEMO_FOODS) {
      expect(food.providerImageUrl).toMatch(
        /^https:\/\/images\.openfoodfacts\.org\/images\/products\/.+\.jpg$/
      );
    }
  });

  const dailyTotals = (plan: ReturnType<typeof buildNutritionPlan>) =>
    plan.map((day) => {
      const totals = {
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        fiber: 0,
        sugars: 0,
        caffeine: 0,
        alcohol: 0,
      };
      for (const entry of day.foods) {
        const food = foods.get(entry.foodKey)!;
        const ratio = entry.quantity / food.servingSize;
        totals.calories += food.calories * ratio;
        totals.protein += food.protein * ratio;
        totals.carbs += food.carbs * ratio;
        totals.fat += food.fat * ratio;
        totals.fiber += food.dietaryFiber * ratio;
        totals.sugars += food.sugars * ratio;
        totals.caffeine += food.caffeineMg * ratio;
        totals.alcohol += food.alcoholGrams * ratio;
      }
      return totals;
    });

  it('varies portions, stays within 1500-2400 kcal and avoids doubled days', () => {
    const plan = buildNutritionPlan(TODAY, DAYS, '18:30');
    expect(plan).toHaveLength(120);
    expect(new Set(plan.map((d) => d.day)).size).toBe(120);
    expect(plan[0].day).toBe(addDays(TODAY, -119));
    expect(plan[plan.length - 1].day).toBe(TODAY);
    const distinctCalories = new Set(plan.map((d) => d.calories));
    expect(distinctCalories.size).toBeGreaterThan(20);
    const daySignatures = new Set(
      plan.map((day) =>
        day.foods
          .map((entry) => `${entry.foodKey}:${entry.quantity}`)
          .sort()
          .join('|')
      )
    );
    expect(daySignatures.size).toBeGreaterThan(100);

    for (const day of plan) {
      expect(day.foods.length).toBeGreaterThanOrEqual(4);
      expect(day.foods.length).toBeLessThanOrEqual(6);
      expect(day.calories).toBeGreaterThanOrEqual(1500);
      expect(day.calories).toBeLessThanOrEqual(2400);
      let computed = 0;
      for (const entry of day.foods) {
        const food = foods.get(entry.foodKey);
        expect(food).toBeDefined();
        const ratio = entry.quantity / food!.servingSize;
        expect(ratio).toBeGreaterThanOrEqual(0.85 - 1e-6);
        expect(ratio).toBeLessThanOrEqual(1.3 + 1e-6);
        expect(entry.mealType).toMatch(/^(breakfast|lunch|dinner|snack)$/);
        expect(entry.entryTime).toMatch(/^\d{2}:\d{2}$/);
        computed += (food!.calories * entry.quantity) / food!.servingSize;
      }
      expect(Math.round(computed)).toBe(day.calories);
      expect(day.water).toHaveLength(4);
      expect(day.waterMl).toBeGreaterThanOrEqual(1750);
      expect(day.waterMl).toBeLessThanOrEqual(2400);
      expect(day.water.reduce((sum, drink) => sum + drink.amountMl, 0)).toBe(
        day.waterMl
      );
    }

    const today = plan[plan.length - 1];
    const beer = today.foods.find((f) => f.foodKey === 'paleAle');
    expect(beer).toBeDefined();
    expect(beer!.entryTime).toBe('18:30');
    const yesterday = plan[plan.length - 2];
    expect(yesterday.foods.some((f) => f.foodKey === 'paleAle')).toBe(false);
    expect(yesterday.foods.length).toBeLessThanOrEqual(5);
  });

  it('builds clear up-and-down nutrient trends across the 14-day window', () => {
    // Check every end weekday, so the chart has waves no matter when the seed
    // runs or which date is selected.
    for (let shift = 0; shift < 7; shift += 1) {
      const plan = buildNutritionPlan(addDays(TODAY, shift), 14, '18:30');
      const totals = dailyTotals(plan);
      const series = {
        calories: totals.map((day) => day.calories),
        protein: totals.map((day) => day.protein),
        carbs: totals.map((day) => day.carbs),
        fat: totals.map((day) => day.fat),
        fiber: totals.map((day) => day.fiber),
        sugars: totals.map((day) => day.sugars),
        caffeine: totals.map((day) => day.caffeine),
        alcohol: totals.map((day) => day.alcohol),
      };

      const swings = [
        series.calories,
        series.protein,
        series.carbs,
        series.fat,
        series.fiber,
        series.sugars,
      ];
      for (const values of swings) {
        const min = Math.min(...values);
        const max = Math.max(...values);
        expect(max / min).toBeGreaterThanOrEqual(1.4);
        let turns = 0;
        for (let i = 2; i < values.length; i++) {
          const before = Math.sign(values[i - 1] - values[i - 2]);
          const after = Math.sign(values[i] - values[i - 1]);
          if (before !== 0 && after !== 0 && before !== after) turns += 1;
        }
        expect(turns).toBeGreaterThanOrEqual(4);
      }

      const caffeinatedDays = series.caffeine.filter((value) => value > 0);
      expect(caffeinatedDays.length).toBeGreaterThanOrEqual(4);
      expect(caffeinatedDays.length).toBeLessThanOrEqual(10);
      expect(Math.max(...series.caffeine)).toBeGreaterThanOrEqual(90);
      expect(
        series.caffeine.filter((value) => value === 0).length
      ).toBeGreaterThanOrEqual(3);

      const alcoholDays = series.alcohol.filter((value) => value > 0);
      expect(alcoholDays.length).toBeGreaterThanOrEqual(2);
      expect(alcoholDays.length).toBeLessThanOrEqual(8);
      expect(Math.max(...series.alcohol)).toBeGreaterThanOrEqual(12);
      expect(
        series.alcohol.filter((value) => value === 0).length
      ).toBeGreaterThanOrEqual(4);
      expect(
        plan.some((day) => day.foods.some((f) => f.foodKey === 'wine'))
      ).toBe(true);
    }
  });

  it('logs the beer 45 minutes before now and clamps across midnight', () => {
    expect(computeBeerTime(TODAY, Date.parse(`${TODAY}T12:00:00Z`))).toBe(
      '11:15'
    );
    expect(computeBeerTime(TODAY, Date.parse(`${TODAY}T00:10:00Z`))).toBe(
      '00:00'
    );
  });
});

describe('demo seed lifestyle', () => {
  it('builds five past cycles and a current cycle with flow entries', () => {
    const { cycles, dailyEntries } = buildCycleHistory(TODAY);
    expect(cycles).toHaveLength(6);
    const past = cycles.filter((c) => c.endDate !== null);
    expect(past).toHaveLength(5);
    const current = cycles[cycles.length - 1];
    expect(current.startDate).toBe(addDays(TODAY, -7));
    expect(current.endDate).toBeNull();
    expect(current.cycleLength).toBeNull();
    for (let i = 0; i < cycles.length - 1; i++) {
      expect(cycles[i].endDate).toBe(addDays(cycles[i + 1].startDate, -1));
      expect(cycles[i].cycleLength).toBe(
        cycles[i + 1].startDate === ''
          ? 0
          : Math.round(
              (Date.parse(`${cycles[i + 1].startDate}T00:00:00Z`) -
                Date.parse(`${cycles[i].startDate}T00:00:00Z`)) /
                86_400_000
            )
      );
    }
    const daySet = new Set(dailyEntries.map((d) => d.day));
    expect(daySet.size).toBe(dailyEntries.length);
    for (const cycle of cycles) {
      for (let i = 0; i < cycle.periodLength; i++) {
        const day = addDays(cycle.startDate, i);
        const entry = dailyEntries.find((d) => d.day === day);
        expect(entry).toBeDefined();
        expect(['medium', 'heavy', 'light', 'spotting']).toContain(entry!.flow);
      }
    }
    const todayEntry = dailyEntries.find((d) => d.day === TODAY);
    expect(todayEntry).toBeDefined();
    expect(todayEntry!.flow).toBe('none');
  });

  it('builds eight journal entries with real newlines and varied tags', () => {
    const entries = buildJournalEntries(TODAY);
    expect(entries).toHaveLength(8);
    const categories = new Set(entries.map((e) => e.category));
    expect(categories.size).toBeGreaterThanOrEqual(5);
    const days = new Set(entries.map((e) => e.day));
    expect(days.size).toBe(8);
    expect(days.has(TODAY)).toBe(true);
    for (const entry of entries) {
      expect(entry.entryText).toContain('\n');
      expect(entry.entryText.includes('\\n')).toBe(false);
      expect(entry.tags.length).toBeGreaterThan(0);
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.isDraft).toBe(false);
    }
  });

  it('builds a short user/assistant chat conversation in one session', () => {
    const messages = buildChatMessages(TODAY);
    expect(messages).toHaveLength(6);
    expect(messages.map((m) => m.messageType)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(new Set(messages.map((m) => m.sessionId)).size).toBe(1);
    for (let i = 0; i < messages.length; i++) {
      expect(messages[i].content.length).toBeGreaterThan(10);
      if (i > 0) {
        expect(messages[i].createdAt.getTime()).toBeGreaterThan(
          messages[i - 1].createdAt.getTime()
        );
      }
    }
    const lastDay = messages[messages.length - 1].createdAt
      .toISOString()
      .slice(0, 10);
    expect(lastDay).toBe(TODAY);
  });
});

describe('demo seed family and challenges', () => {
  const OWNER = '11111111-1111-4111-8111-111111111111';
  const OWNER_EMAIL = 'demo@sparkyfitness.com';
  const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;

  it('builds deterministic, owner-scoped ids and safe family emails', () => {
    const a = demoSeedUuid(OWNER, 'challenge', 'stepsWeek');
    const b = demoSeedUuid(OWNER, 'challenge', 'stepsWeek');
    const other = demoSeedUuid(
      '22222222-2222-4222-8222-222222222222',
      'challenge',
      'stepsWeek'
    );
    expect(a).toBe(b);
    expect(a).not.toBe(other);
    expect(a).toMatch(UUID_PATTERN);

    expect(demoFamilyEmail('Demo@SparkyFitness.com', 'sarah')).toBe(
      'demo.family.sarah@sparkyfitness.com'
    );
    const longLocal = 'x'.repeat(70);
    const longEmail = demoFamilyEmail(`${longLocal}@race.test`, 'sarah');
    expect(longEmail.split('@')[0]!.length).toBeLessThanOrEqual(64);
    expect(longEmail.endsWith('@race.test')).toBe(true);
  });

  it('builds four family accounts with access permissions on three', () => {
    const accounts = buildDemoFamilyAccounts(OWNER, OWNER_EMAIL);
    expect(accounts.map((a) => a.fullName)).toEqual([
      'Sarah Chen',
      'Kenji Chen',
      'Maria Lopez',
      'Alex Rivera',
    ]);
    expect(accounts.map((a) => a.firstName)).toEqual([
      'Sarah',
      'Kenji',
      'Maria',
      'Alex',
    ]);
    expect(accounts.every((a) => UUID_PATTERN.test(a.userId))).toBe(true);
    expect(new Set(accounts.map((a) => a.userId)).size).toBe(4);
    expect(new Set(accounts.map((a) => a.email)).size).toBe(4);
    expect(accounts.every((a) => a.email.includes('.family.'))).toBe(true);
    expect(accounts.filter((a) => a.hasFamilyAccess)).toHaveLength(3);
    expect(accounts.filter((a) => a.familyAccessId !== null)).toHaveLength(3);
    expect(accounts[0]!.accessPermissions).toMatchObject({
      can_manage_diary: true,
      can_manage_checkin: true,
      can_view_reports: true,
    });
    expect(accounts[1]!.accessPermissions).toMatchObject({
      can_manage_diary: true,
      can_view_reports: false,
    });
    expect(accounts[2]!.accessPermissions).toMatchObject({
      can_manage_diary: false,
      can_manage_checkin: true,
      can_manage_medications: true,
      can_manage_symptoms: true,
    });
    expect(accounts[3]!.accessPermissions).toBeNull();
    expect(buildDemoFamilyAccounts(OWNER, OWNER_EMAIL)).toEqual(accounts);
    expect(DEMO_FAMILY_MEMBERS).toHaveLength(4);
  });

  it('builds three preset challenges with host and family members', () => {
    const accounts = buildDemoFamilyAccounts(OWNER, OWNER_EMAIL);
    const challenges = buildDemoChallenges(OWNER, TODAY);
    expect(challenges.map((c) => c.name)).toEqual([
      '10K Steps Week',
      'Family Move Month',
      'Race to 100K Steps',
    ]);
    expect(challenges.map((c) => c.preset)).toEqual([
      'all_rounder',
      'consistency_30_day',
      'race_to_100k_steps',
    ]);
    expect(challenges.map((c) => c.startDate)).toEqual([
      addDays(TODAY, -9),
      addDays(TODAY, -12),
      addDays(TODAY, -5),
    ]);
    expect(challenges.map((c) => c.endDate)).toEqual([
      addDays(TODAY, 4),
      addDays(TODAY, 17),
      addDays(TODAY, 9),
    ]);
    expect(challenges[0]!.rules.metric).toBe('points');
    expect(challenges[1]!.rules.metric).toBe('workout_days');
    expect(challenges[1]!.rules.activities?.minMinutes).toBe(20);
    expect(challenges[2]!.rules.metric).toBe('steps');
    expect(challenges[2]!.rules.format).toBe('race');
    expect(challenges[2]!.rules.target).toBe(100000);
    expect(challenges[2]!.goalType).toBe('endurance');
    expect(new Set(challenges.map((c) => c.id)).size).toBe(3);

    const members = buildDemoChallengeMembers(challenges, OWNER, accounts);
    expect(members).toHaveLength(12);
    expect(members.filter((m) => m.role === 'host')).toHaveLength(3);
    expect(
      members.filter((m) => m.challengeId === challenges[0]!.id)
    ).toHaveLength(5);
    expect(
      members.filter((m) => m.challengeId === challenges[1]!.id)
    ).toHaveLength(4);
    expect(
      members.filter((m) => m.challengeId === challenges[2]!.id)
    ).toHaveLength(3);
    expect(
      members
        .filter((m) => m.challengeId === challenges[0]!.id)
        .map((m) => m.displayName)
    ).toEqual(['Demo', 'Sarah', 'Kenji', 'Maria', 'Alex']);
    expect(
      members
        .filter(
          (m) => m.challengeId === challenges[2]!.id && m.role === 'member'
        )
        .map((m) => m.displayName)
    ).toEqual(['Sarah', 'Kenji']);
    for (const challenge of challenges) {
      const own = members.filter((m) => m.challengeId === challenge.id);
      const host = own.find((m) => m.role === 'host')!;
      expect(host.userId).toBe(OWNER);
      expect(host.goalType).toBe(challenge.goalType);
      expect(own.filter((m) => m.userId === OWNER)).toHaveLength(1);
    }
  });

  it('builds deterministic steps and workouts for every family member', () => {
    const accounts = buildDemoFamilyAccounts(OWNER, OWNER_EMAIL);
    const steps = buildDemoFamilySteps(OWNER, TODAY);
    expect(steps).toHaveLength(4 * DEMO_FAMILY_HISTORY_DAYS);
    expect(new Set(steps.map((s) => `${s.userId}:${s.day}`)).size).toBe(
      steps.length
    );
    expect(steps.every((s) => s.steps >= 4000)).toBe(true);
    for (const account of accounts) {
      const own = steps.filter((s) => s.userId === account.userId);
      expect(own).toHaveLength(DEMO_FAMILY_HISTORY_DAYS);
      expect(own.some((s) => s.day === TODAY)).toBe(true);
      expect(
        own.some(
          (s) => s.day === addDays(TODAY, -(DEMO_FAMILY_HISTORY_DAYS - 1))
        )
      ).toBe(true);
    }
    expect(buildDemoFamilySteps(OWNER, TODAY)).toEqual(steps);

    const exercises = buildDemoFamilyExercises(OWNER, accounts);
    expect(exercises).toHaveLength(12);
    expect(exercises.every((e) => e.source === 'custom')).toBe(true);
    expect(
      exercises.every((e) =>
        /^https:\/\/raw\.githubusercontent\.com\/yuhonas\/free-exercise-db\/main\/exercises\/.+\.jpg$/.test(
          e.providerImageUrl
        )
      )
    ).toBe(true);
    const workouts = buildDemoFamilyWorkouts(OWNER, accounts, exercises, TODAY);
    expect(workouts).toEqual(
      buildDemoFamilyWorkouts(OWNER, accounts, exercises, TODAY)
    );
    expect(workouts.length).toBeGreaterThan(60);
    expect(workouts.every((w) => UUID_PATTERN.test(w.id))).toBe(true);
    expect(new Set(workouts.map((w) => w.id)).size).toBe(workouts.length);
    expect(
      workouts.every((w) => w.durationMinutes >= 20 && w.durationMinutes <= 55)
    ).toBe(true);
    expect(workouts.every((w) => w.source === 'manual')).toBe(true);
    const exerciseById = new Map(exercises.map((e) => [e.id, e]));
    for (const workout of workouts) {
      const exercise = exerciseById.get(workout.exerciseId);
      expect(exercise?.userId).toBe(workout.userId);
      expect(workout.exerciseName).toBe(exercise?.name);
      expect(workout.day <= TODAY).toBe(true);
      expect(
        workout.day >= addDays(TODAY, -(DEMO_FAMILY_HISTORY_DAYS - 1))
      ).toBe(true);
      expect(workout.entryTime).toMatch(/^\d{2}:\d{2}$/);
      if (workout.exerciseName === 'Morning Run') {
        expect(workout.distanceKm).toBeGreaterThan(0);
        expect(workout.avgSpeedMps).toBeGreaterThan(0);
      } else {
        expect(workout.distanceKm).toBeNull();
      }
    }
    for (const account of accounts) {
      const own = workouts.filter((w) => w.userId === account.userId);
      expect(own.length).toBeGreaterThan(10);
      // Every member has recent workouts, so Family Move Month has standings.
      expect(
        own.filter((w) => w.day >= addDays(TODAY, -12)).length
      ).toBeGreaterThan(0);
    }
    expect(DEMO_FAMILY_BIO_MARKER).toBe('SparkyFitness Demo Family Member');
  });
});
