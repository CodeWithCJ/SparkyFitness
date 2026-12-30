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
    neck: t('injuries.area.neck', 'Neck'),
    shoulder: t('injuries.area.shoulder', 'Shoulder'),
    elbow: t('injuries.area.elbow', 'Elbow'),
    wrist: t('injuries.area.wrist', 'Wrist'),
    hand: t('injuries.area.hand', 'Hand'),
    upperBack: t('injuries.area.upperBack', 'Upper back'),
    lowerBack: t('injuries.area.lowerBack', 'Lower back'),
    chest: t('injuries.area.chest', 'Chest'),
    abdomen: t('injuries.area.abdomen', 'Abdomen'),
    hip: t('injuries.area.hip', 'Hip'),
    groin: t('injuries.area.groin', 'Groin'),
    glute: t('injuries.area.glute', 'Glute'),
    quadriceps: t('injuries.area.quadriceps', 'Quadriceps'),
    hamstring: t('injuries.area.hamstring', 'Hamstring'),
    knee: t('injuries.area.knee', 'Knee'),
    shin: t('injuries.area.shin', 'Shin'),
    calf: t('injuries.area.calf', 'Calf'),
    achilles: t('injuries.area.achilles', 'Achilles'),
    ankle: t('injuries.area.ankle', 'Ankle'),
    foot: t('injuries.area.foot', 'Foot'),
    other: t('injuries.area.other', 'Other'),
  };
  return labels[area];
}

export function sideLabel(t: TFunction, side: InjurySide): string {
  const labels: Record<InjurySide, string> = {
    left: t('injuries.side.left', 'Left'),
    right: t('injuries.side.right', 'Right'),
    both: t('injuries.side.both', 'Both'),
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
    during: t('injuries.moment.during', 'During training'),
    after: t('injuries.moment.after', 'After training'),
    nextMorning: t('injuries.moment.nextMorning', 'Next morning'),
    other: t('injuries.moment.other', 'Other time'),
  };
  return labels[moment];
}

export function warningSignLabel(
  t: TFunction,
  sign: InjuryWarningSign
): string {
  const labels: Record<InjuryWarningSign, string> = {
    fever: t('injuries.warning.fever', 'Fever'),
    suddenSwelling: t('injuries.warning.suddenSwelling', 'Sudden swelling'),
    numbness: t('injuries.warning.numbness', 'Numbness'),
    bonePain: t('injuries.warning.bonePain', 'Pain in the bone'),
    cannotBearWeight: t(
      'injuries.warning.cannotBearWeight',
      'Being unable to bear weight'
    ),
  };
  return labels[sign];
}
