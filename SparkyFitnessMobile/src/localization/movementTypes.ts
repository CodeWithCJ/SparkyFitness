import type { TFunction } from 'i18next';
import type { MovementType } from '@workspace/shared';

/** The name of a movement type; each key is written out for the audit. */
export function localizeMovementType(t: TFunction, type: MovementType): string {
  const names: Record<MovementType, string> = {
    curl: t('repCounting.movementTypes.curl', { defaultValue: 'Curl' }),
    shoulderPress: t('repCounting.movementTypes.shoulderPress', {
      defaultValue: 'Shoulder press',
    }),
    pushUp: t('repCounting.movementTypes.pushUp', {
      defaultValue: 'Push-up and dip',
    }),
    chestPress: t('repCounting.movementTypes.chestPress', {
      defaultValue: 'Bench and chest press',
    }),
    row: t('repCounting.movementTypes.row', { defaultValue: 'Row' }),
    pullUp: t('repCounting.movementTypes.pullUp', {
      defaultValue: 'Pull-up and pulldown',
    }),
    tricepsExtension: t('repCounting.movementTypes.tricepsExtension', {
      defaultValue: 'Triceps extension',
    }),
    raise: t('repCounting.movementTypes.raise', {
      defaultValue: 'Shoulder raise',
    }),
    fly: t('repCounting.movementTypes.fly', { defaultValue: 'Fly' }),
    pullover: t('repCounting.movementTypes.pullover', {
      defaultValue: 'Pullover',
    }),
    squat: t('repCounting.movementTypes.squat', { defaultValue: 'Squat' }),
    lunge: t('repCounting.movementTypes.lunge', { defaultValue: 'Lunge' }),
    legPress: t('repCounting.movementTypes.legPress', {
      defaultValue: 'Leg press',
    }),
    legExtension: t('repCounting.movementTypes.legExtension', {
      defaultValue: 'Leg extension',
    }),
    legCurl: t('repCounting.movementTypes.legCurl', {
      defaultValue: 'Leg curl',
    }),
    jump: t('repCounting.movementTypes.jump', { defaultValue: 'Jump' }),
    deadlift: t('repCounting.movementTypes.deadlift', {
      defaultValue: 'Deadlift from the floor',
    }),
    hinge: t('repCounting.movementTypes.hinge', {
      defaultValue: 'Hip hinge (such as Romanian deadlift)',
    }),
    hipThrust: t('repCounting.movementTypes.hipThrust', {
      defaultValue: 'Bridge and hip thrust',
    }),
    legRaise: t('repCounting.movementTypes.legRaise', {
      defaultValue: 'Leg raise',
    }),
    crunch: t('repCounting.movementTypes.crunch', {
      defaultValue: 'Crunch and sit-up',
    }),
    hipAbduction: t('repCounting.movementTypes.hipAbduction', {
      defaultValue: 'Leg to the side',
    }),
    kickback: t('repCounting.movementTypes.kickback', {
      defaultValue: 'Kickback',
    }),
  };
  return names[type];
}
