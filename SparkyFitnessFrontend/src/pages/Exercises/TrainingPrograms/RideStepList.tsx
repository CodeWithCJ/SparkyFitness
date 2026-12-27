import { useTranslation } from 'react-i18next';
import {
  resolveCyclingFtp,
  rideStepWatts,
  rideStepZone,
  type IntervalStep,
} from '@workspace/shared';
import { useCyclingFtp } from '@/hooks/Settings/usePreferences';
import { useCyclingFtpEstimate } from '@/hooks/Exercises/useCyclingPowerInputs';

/**
 * Today's ride, step by step: what each is held to by heart rate zone, with
 * watts as well when a threshold power is set or can be estimated.
 */
const RideStepList = ({ steps }: { steps: readonly IntervalStep[] }) => {
  const { t } = useTranslation();
  const { watts: setWatts } = useCyclingFtp();
  const estimate = useCyclingFtpEstimate();
  const ftp = resolveCyclingFtp(setWatts, estimate);

  return (
    <ul className="text-sm space-y-1" data-testid="ride-step-list">
      {steps.map((step, index) => {
        const zone = rideStepZone(step);
        const watts = ftp ? rideStepWatts(step, ftp.watts) : null;
        const minutes = Math.round(step.seconds / 60);
        return (
          <li key={index} className="flex justify-between gap-4">
            <span>
              {watts
                ? t(
                    'trainingPrograms.card.stepTargetWatts',
                    'Heart rate zone {{zone}} · {{min}}–{{max}} W',
                    { zone, min: watts.minWatts, max: watts.maxWatts }
                  )
                : t(
                    'trainingPrograms.card.stepTarget',
                    'Heart rate zone {{zone}}',
                    { zone }
                  )}
            </span>
            <span className="text-muted-foreground">
              {t('trainingPrograms.card.minutes', '{{minutes}} min', {
                minutes,
              })}
            </span>
          </li>
        );
      })}
    </ul>
  );
};

export default RideStepList;
