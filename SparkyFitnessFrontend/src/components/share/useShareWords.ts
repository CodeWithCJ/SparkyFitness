import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ShareCardWords, ShareUnits } from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';

/** The words on a card, from the web translations. */
export function useShareWords(): ShareCardWords {
  const { t } = useTranslation();
  return useMemo(
    () => ({
      time: t('share.card.time', 'Time'),
      volume: t('share.card.volume', 'Volume'),
      records: t('share.card.records', 'Records'),
      calories: t('share.card.calories', 'Calories'),
      heartRate: t('share.card.heartRate', 'Avg heart rate'),
      distance: t('share.card.distance', 'Distance'),
      pace: t('share.card.pace', 'Pace'),
      climb: t('share.card.climb', 'Climb'),
      protein: t('share.card.protein', 'Protein'),
      carbs: t('share.card.carbs', 'Carbs'),
      fat: t('share.card.fat', 'Fat'),
      steps: t('share.card.steps', 'Steps'),
      exercise: t('share.card.exercise', 'Exercise'),
      recovery: t('share.card.recovery', 'Recovery'),
      sleep: t('share.card.sleep', 'Sleep'),
      strain: t('share.card.strain', 'Strain'),
      workouts: t('share.card.workouts', 'Workouts'),
      avgProtein: t('share.card.avgProtein', 'Avg protein'),
      weight: t('share.card.weight', 'Weight'),
      weightChange: t('share.card.weightChange', 'Weight change'),
      currentWeight: t('share.card.currentWeight', 'Weight now'),
      medication: t('share.card.medication', 'Medication'),
      dose: t('share.card.dose', 'Dose'),
      daysLogged: t('share.card.daysLogged', 'Day logging streak'),
      daysInARow: t('share.card.daysInARow', 'days logged in a row'),
      bestStreak: t('share.card.bestStreak', 'Best streak'),
      streakTitle: t('share.card.streakTitle', 'On a roll'),
      awardTitle: t('share.card.awardTitle', 'Achievement'),
      level: t('share.card.level', 'Level'),
      activeWeeks: t('share.card.activeWeeks', 'Active weeks in a row'),
      xp: t('share.card.xp', 'Total XP'),
      progressTitle: t('share.card.progressTitle', 'My progress'),
      weekNumber: (week) =>
        t('share.card.weekNumber', {
          defaultValue: 'Week {{week}}',
          week,
        }),
      sinceStart: t('share.card.sinceStart', 'change in this period'),
      dayTitle: t('share.card.dayTitle', 'My day'),
      weekTitle: t('share.card.weekTitle', 'My week'),
      recordTitle: t('share.card.recordTitle', 'Personal record'),
      previousBest: t('share.card.previousBest', 'Before'),
      oneRepMax: t('share.card.oneRepMax', 'Est. 1RM'),
      bodyWeightRatio: t('share.card.bodyWeightRatio', 'Body weight'),
      yearTitle: (year) =>
        t('share.card.yearTitle', { defaultValue: 'My {{year}}', year }),
      yearSubtitle: t('share.card.yearSubtitle', 'Year in Review'),
      lifted: t('share.card.lifted', 'Lifted'),
      covered: t('share.card.covered', 'Covered'),
      topExercise: t('share.card.topExercise', 'Top exercise'),
      photosTitle: (weeks) =>
        t('share.card.photosTitle', {
          count: weeks,
          defaultValue: '{{count}} weeks',
          defaultValue_one: '{{count}} week',
          defaultValue_other: '{{count}} weeks',
        }),
      cycleTitle: t('share.card.cycleTitle', 'My cycle'),
      avgCycle: t('share.card.avgCycle', 'Average cycle'),
      avgPeriod: t('share.card.avgPeriod', 'Average period'),
      cycleDay: t('share.card.cycleDay', 'Cycle day'),
      nextPeriod: t('share.card.nextPeriod', 'Next period (estimate)'),
      discreetTitle: t('share.card.discreetTitle', 'My wellness'),
      discreetAvgCycle: t('share.card.discreetAvgCycle', 'Average length'),
      discreetCycleDay: t('share.card.discreetCycleDay', 'Day'),
      discreetAvgPeriod: t('share.card.discreetAvgPeriod', 'Average phase'),
      discreetNextPeriod: t('share.card.discreetNextPeriod', 'Next expected'),
      days: (days) =>
        t('share.card.days', {
          count: days,
          defaultValue: '{{count}} days',
          defaultValue_one: '{{count}} day',
          defaultValue_other: '{{count}} days',
        }),
      phase: t('share.card.phase', 'Phase'),
      phaseMenstrual: t('share.card.phaseMenstrual', 'Period'),
      phaseFollicular: t('share.card.phaseFollicular', 'Follicular'),
      phaseFertile: t('share.card.phaseFertile', 'Fertile window (estimate)'),
      phaseOvulation: t('share.card.phaseOvulation', 'Ovulation (estimate)'),
      phaseLuteal: t('share.card.phaseLuteal', 'Luteal'),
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
  const { weightUnit, distanceUnit, energyUnit } = usePreferences();
  const { i18n } = useTranslation();
  return {
    weight: weightUnit === 'kg' ? 'kg' : 'lbs',
    distance: distanceUnit === 'miles' ? 'miles' : 'km',
    energy: energyUnit === 'kJ' ? 'kJ' : 'kcal',
    locale: i18n.language,
  };
}
