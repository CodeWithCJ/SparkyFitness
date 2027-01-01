import { useTranslation } from 'react-i18next';
import {
  STILL_JOINT_SPEED,
  type JointReadingId,
  type JointReadingsSnapshot,
  type RepJoint,
} from '@workspace/shared';

const NONE = '–';

/** Joint angles and speeds read from the picture. All are estimates. */
export default function JointReadingsPanel({
  joint,
  readings,
}: {
  joint: RepJoint;
  readings: JointReadingsSnapshot;
}) {
  const { t, i18n } = useTranslation();
  const number = (value: number, digits = 0) =>
    new Intl.NumberFormat(i18n?.language, {
      maximumFractionDigits: digits,
    }).format(value);
  const degrees = (value: number | null) =>
    value === null ? NONE : `${number(value)}°`;
  const pace = (value: number | null) =>
    value === null ? NONE : `${number(value)}°/s`;
  const seconds = (ms: number) => (ms ? `${number(ms / 1000, 1)} s` : NONE);

  const main: Record<RepJoint, [string, string, string]> = {
    elbow: [
      t('repCounting.jointReadings.leftElbow', 'Left elbow bend'),
      t('repCounting.jointReadings.rightElbow', 'Right elbow bend'),
      t('repCounting.jointReadings.elbow', 'Elbow bend'),
    ],
    shoulder: [
      t('repCounting.jointReadings.leftShoulder', 'Left arm raise'),
      t('repCounting.jointReadings.rightShoulder', 'Right arm raise'),
      t('repCounting.jointReadings.shoulder', 'Arm raise'),
    ],
    knee: [
      t('repCounting.jointReadings.leftKnee', 'Left knee bend'),
      t('repCounting.jointReadings.rightKnee', 'Right knee bend'),
      t('repCounting.jointReadings.knee', 'Knee bend'),
    ],
    hip: [
      t('repCounting.jointReadings.leftHip', 'Left hip bend'),
      t('repCounting.jointReadings.rightHip', 'Right hip bend'),
      t('repCounting.jointReadings.hip', 'Hip bend'),
    ],
  };
  const [left, right, single] = main[joint];
  const labels: Record<JointReadingId, string> = {
    leftJoint: left,
    rightJoint: right,
    joint: single,
    upperArm: t('repCounting.jointReadings.upperArm', 'Upper arm from body'),
    elbowBend: t('repCounting.jointReadings.elbow', 'Elbow bend'),
    hipBend: t('repCounting.jointReadings.hip', 'Hip bend'),
    kneeBend: t('repCounting.jointReadings.knee', 'Knee bend'),
    lean: t('repCounting.readings.lean', 'Body lean'),
  };

  // At the shoulder the arm goes up and down; elsewhere the limb bends.
  const raising = joint === 'shoulder';
  const speed = readings.speed;
  const moving =
    speed === null || Math.abs(speed) < STILL_JOINT_SPEED
      ? t('repCounting.readings.still', 'Still')
      : speed > 0
        ? raising
          ? t('repCounting.jointReadings.raising', 'Raising')
          : t('repCounting.jointReadings.bending', 'Bending')
        : raising
          ? t('repCounting.readings.lowering', 'Lowering')
          : t('repCounting.jointReadings.straightening', 'Straightening');
  const last = readings.reps.at(-1);
  const repStats: [string, string][] = last
    ? [
        [
          t('repCounting.jointReadings.range', 'Range moved'),
          degrees(last.range),
        ],
        [
          t('repCounting.jointReadings.heldTime', 'Time held'),
          seconds(last.heldMs),
        ],
        [
          raising
            ? t('repCounting.jointReadings.raisingTime', 'Raising time')
            : t('repCounting.jointReadings.bendingTime', 'Bending time'),
          seconds(last.bendingMs),
        ],
        [
          raising
            ? t('repCounting.readings.lowerTime', 'Lowering time')
            : t(
                'repCounting.jointReadings.straighteningTime',
                'Straightening time'
              ),
          seconds(last.straighteningMs),
        ],
        [
          t('repCounting.jointReadings.peak', 'Peak speed'),
          pace(last.peakSpeed),
        ],
        [
          t('repCounting.readings.versusFirst', 'Speed against rep 1'),
          last.speedVsFirst === null
            ? NONE
            : `${number(last.speedVsFirst * 100)}%`,
        ],
      ]
    : [];

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-2">
        <div>
          <div className="text-3xl font-bold tabular-nums">
            {speed === null ? NONE : number(Math.abs(speed))}
            <span className="text-sm font-semibold">°/s</span>
          </div>
          <div className="text-muted-foreground">{moving}</div>
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold tabular-nums">
            {degrees(readings.bend === null ? null : Math.round(readings.bend))}
          </div>
          <div className="text-muted-foreground">{single}</div>
        </div>
      </div>

      <ol>
        {readings.readings.map((reading, index) => (
          <li
            key={reading.id}
            className="flex items-center gap-2 border-t py-1"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary font-bold text-primary-foreground">
              {index + 1}
            </span>
            <span className="flex-1 text-muted-foreground">
              {labels[reading.id]}
            </span>
            <span className="font-semibold tabular-nums">
              {degrees(reading.value)}
            </span>
          </li>
        ))}
      </ol>

      {last && (
        <div>
          <div className="pb-1 font-semibold">
            {t('repCounting.readings.repNumbers', 'Rep {{rep}}', {
              rep: last.rep,
            })}
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {repStats.map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-sm font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <p className="text-muted-foreground">
        {t(
          'repCounting.readings.estimates',
          'Estimates from the camera, not measurements.'
        )}
      </p>
    </div>
  );
}
