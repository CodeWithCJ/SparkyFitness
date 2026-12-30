import type { TFunction } from 'i18next';
import type {
  CheckinMoment,
  Injury,
  InjuryArea,
  InjurySide,
  InjuryWarningSign,
} from '@workspace/shared';

export function areaLabel(t: TFunction, area: InjuryArea): string {
  const labels: Record<InjuryArea, string> = {
    neck: t('injuries.area.neck', { defaultValue: 'Neck' }),
    shoulder: t('injuries.area.shoulder', { defaultValue: 'Shoulder' }),
    elbow: t('injuries.area.elbow', { defaultValue: 'Elbow' }),
    wrist: t('injuries.area.wrist', { defaultValue: 'Wrist' }),
    hand: t('injuries.area.hand', { defaultValue: 'Hand' }),
    upperBack: t('injuries.area.upperBack', { defaultValue: 'Upper back' }),
    lowerBack: t('injuries.area.lowerBack', { defaultValue: 'Lower back' }),
    chest: t('injuries.area.chest', { defaultValue: 'Chest' }),
    abdomen: t('injuries.area.abdomen', { defaultValue: 'Abdomen' }),
    hip: t('injuries.area.hip', { defaultValue: 'Hip' }),
    groin: t('injuries.area.groin', { defaultValue: 'Groin' }),
    glute: t('injuries.area.glute', { defaultValue: 'Glute' }),
    quadriceps: t('injuries.area.quadriceps', { defaultValue: 'Quadriceps' }),
    hamstring: t('injuries.area.hamstring', { defaultValue: 'Hamstring' }),
    knee: t('injuries.area.knee', { defaultValue: 'Knee' }),
    shin: t('injuries.area.shin', { defaultValue: 'Shin' }),
    calf: t('injuries.area.calf', { defaultValue: 'Calf' }),
    achilles: t('injuries.area.achilles', { defaultValue: 'Achilles' }),
    ankle: t('injuries.area.ankle', { defaultValue: 'Ankle' }),
    foot: t('injuries.area.foot', { defaultValue: 'Foot' }),
    other: t('injuries.area.other', { defaultValue: 'Other' }),
  };
  return labels[area];
}

export function sideLabel(t: TFunction, side: InjurySide): string {
  const labels: Record<InjurySide, string> = {
    left: t('injuries.side.left', { defaultValue: 'Left' }),
    right: t('injuries.side.right', { defaultValue: 'Right' }),
    both: t('injuries.side.both', { defaultValue: 'Both' }),
    none: '',
  };
  return labels[side];
}

/** "Calf (Left)", or the area alone on the midline. */
export function injuryName(
  t: TFunction,
  injury: Pick<Injury, 'area' | 'side'>
): string {
  const area = areaLabel(t, injury.area);
  return injury.side === 'none'
    ? area
    : `${area} (${sideLabel(t, injury.side)})`;
}

export function momentLabel(t: TFunction, moment: CheckinMoment): string {
  const labels: Record<CheckinMoment, string> = {
    during: t('injuries.moment.during', { defaultValue: 'During training' }),
    after: t('injuries.moment.after', { defaultValue: 'After training' }),
    nextMorning: t('injuries.moment.nextMorning', {
      defaultValue: 'Next morning',
    }),
    other: t('injuries.moment.other', { defaultValue: 'Other time' }),
  };
  return labels[moment];
}

export function warningSignLabel(
  t: TFunction,
  sign: InjuryWarningSign
): string {
  const labels: Record<InjuryWarningSign, string> = {
    fever: t('injuries.warning.fever', { defaultValue: 'Fever' }),
    suddenSwelling: t('injuries.warning.suddenSwelling', {
      defaultValue: 'Sudden swelling',
    }),
    numbness: t('injuries.warning.numbness', { defaultValue: 'Numbness' }),
    bonePain: t('injuries.warning.bonePain', {
      defaultValue: 'Pain in the bone',
    }),
    cannotBearWeight: t('injuries.warning.cannotBearWeight', {
      defaultValue: 'Being unable to bear weight',
    }),
  };
  return labels[sign];
}
