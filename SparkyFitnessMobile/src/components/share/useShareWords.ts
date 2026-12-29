import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ShareCardWords, ShareUnits } from '@workspace/shared';
import { useEnergyUnit } from '../../hooks/useEnergyUnit';
import { usePreferences } from '../../hooks/usePreferences';
import { getAppLocale } from '../../localization';
import { normalizeWeightUnit } from '../../utils/workoutSession';

/** The words on a card, from the app translations. */
export function useShareWords(): ShareCardWords {
  const { t } = useTranslation();
  return useMemo(
    () => ({
      time: t('share.card.time', { defaultValue: 'Time' }),
      volume: t('share.card.volume', { defaultValue: 'Volume' }),
      records: t('share.card.records', { defaultValue: 'Records' }),
      calories: t('share.card.calories', { defaultValue: 'Calories' }),
      heartRate: t('share.card.heartRate', { defaultValue: 'Avg heart rate' }),
      distance: t('share.card.distance', { defaultValue: 'Distance' }),
      pace: t('share.card.pace', { defaultValue: 'Pace' }),
      climb: t('share.card.climb', { defaultValue: 'Climb' }),
      protein: t('share.card.protein', { defaultValue: 'Protein' }),
      carbs: t('share.card.carbs', { defaultValue: 'Carbs' }),
      fat: t('share.card.fat', { defaultValue: 'Fat' }),
      steps: t('share.card.steps', { defaultValue: 'Steps' }),
      exercise: t('share.card.exercise', { defaultValue: 'Exercise' }),
      recovery: t('share.card.recovery', { defaultValue: 'Recovery' }),
      sleep: t('share.card.sleep', { defaultValue: 'Sleep' }),
      strain: t('share.card.strain', { defaultValue: 'Strain' }),
      workouts: t('share.card.workouts', { defaultValue: 'Workouts' }),
      avgProtein: t('share.card.avgProtein', { defaultValue: 'Avg protein' }),
      weight: t('share.card.weight', { defaultValue: 'Weight' }),
      weightChange: t('share.card.weightChange', {
        defaultValue: 'Weight change',
      }),
      currentWeight: t('share.card.currentWeight', {
        defaultValue: 'Weight now',
      }),
      medication: t('share.card.medication', { defaultValue: 'Medication' }),
      dose: t('share.card.dose', { defaultValue: 'Dose' }),
      daysLogged: t('share.card.daysLogged', {
        defaultValue: 'Day logging streak',
      }),
      daysInARow: t('share.card.daysInARow', {
        defaultValue: 'days logged in a row',
      }),
      bestStreak: t('share.card.bestStreak', { defaultValue: 'Best streak' }),
      streakTitle: t('share.card.streakTitle', { defaultValue: 'On a roll' }),
      awardTitle: t('share.card.awardTitle', { defaultValue: 'Achievement' }),
      level: t('share.card.level', { defaultValue: 'Level' }),
      activeWeeks: t('share.card.activeWeeks', {
        defaultValue: 'Active weeks in a row',
      }),
      xp: t('share.card.xp', { defaultValue: 'Total XP' }),
      progressTitle: t('share.card.progressTitle', {
        defaultValue: 'My progress',
      }),
      weekNumber: (week) =>
        t('share.card.weekNumber', {
          defaultValue: 'Week {{week}}',
          week,
        }),
      sinceStart: t('share.card.sinceStart', {
        defaultValue: 'change in this period',
      }),
      dayTitle: t('share.card.dayTitle', { defaultValue: 'My day' }),
      weekTitle: t('share.card.weekTitle', { defaultValue: 'My week' }),
      recordTitle: t('share.card.recordTitle', {
        defaultValue: 'Personal record',
      }),
      previousBest: t('share.card.previousBest', { defaultValue: 'Before' }),
      oneRepMax: t('share.card.oneRepMax', { defaultValue: 'Est. 1RM' }),
      bodyWeightRatio: t('share.card.bodyWeightRatio', {
        defaultValue: 'Body weight',
      }),
      yearTitle: (year) =>
        t('share.card.yearTitle', { defaultValue: 'My {{year}}', year }),
      yearSubtitle: t('share.card.yearSubtitle', {
        defaultValue: 'Year in Review',
      }),
      lifted: t('share.card.lifted', { defaultValue: 'Lifted' }),
      covered: t('share.card.covered', { defaultValue: 'Covered' }),
      topExercise: t('share.card.topExercise', {
        defaultValue: 'Top exercise',
      }),
      photosTitle: (weeks) =>
        t('share.card.photosTitle', {
          count: weeks,
          defaultValue: '{{count}} weeks',
          defaultValue_one: '{{count}} week',
          defaultValue_other: '{{count}} weeks',
        }),
      cycleTitle: t('share.card.cycleTitle', { defaultValue: 'My cycle' }),
      avgCycle: t('share.card.avgCycle', { defaultValue: 'Average cycle' }),
      avgPeriod: t('share.card.avgPeriod', { defaultValue: 'Average period' }),
      cycleDay: t('share.card.cycleDay', { defaultValue: 'Cycle day' }),
      nextPeriod: t('share.card.nextPeriod', {
        defaultValue: 'Next period (estimate)',
      }),
      discreetTitle: t('share.card.discreetTitle', {
        defaultValue: 'My wellness',
      }),
      discreetAvgCycle: t('share.card.discreetAvgCycle', {
        defaultValue: 'Average length',
      }),
      discreetCycleDay: t('share.card.discreetCycleDay', {
        defaultValue: 'Day',
      }),
      discreetAvgPeriod: t('share.card.discreetAvgPeriod', {
        defaultValue: 'Average phase',
      }),
      discreetNextPeriod: t('share.card.discreetNextPeriod', {
        defaultValue: 'Next expected',
      }),
      days: (days) =>
        t('share.card.days', {
          count: days,
          defaultValue: '{{count}} days',
          defaultValue_one: '{{count}} day',
          defaultValue_other: '{{count}} days',
        }),
      phase: t('share.card.phase', { defaultValue: 'Phase' }),
      phaseMenstrual: t('share.card.phaseMenstrual', {
        defaultValue: 'Period',
      }),
      phaseFollicular: t('share.card.phaseFollicular', {
        defaultValue: 'Follicular',
      }),
      phaseFertile: t('share.card.phaseFertile', {
        defaultValue: 'Fertile window (estimate)',
      }),
      phaseOvulation: t('share.card.phaseOvulation', {
        defaultValue: 'Ovulation (estimate)',
      }),
      phaseLuteal: t('share.card.phaseLuteal', { defaultValue: 'Luteal' }),
      setsCount: (sets) =>
        t('share.card.setsCount', {
          count: sets,
          defaultValue: '{{count}} sets',
          defaultValue_one: '{{count}} set',
          defaultValue_other: '{{count}} sets',
        }),
      minutes: (minutes) =>
        t('share.card.minutes', { defaultValue: '{{minutes}} min', minutes }),
    }),
    [t]
  );
}

export function useShareUnits(): ShareUnits {
  const { preferences } = usePreferences();
  const energy = useEnergyUnit();
  return {
    weight: normalizeWeightUnit(preferences?.default_weight_unit),
    distance: preferences?.default_distance_unit === 'miles' ? 'miles' : 'km',
    energy: energy === 'kJ' ? 'kJ' : 'kcal',
    locale: getAppLocale(),
  };
}
