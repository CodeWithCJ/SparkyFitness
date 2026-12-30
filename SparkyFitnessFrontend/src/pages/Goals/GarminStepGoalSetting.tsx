import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useGarminLinkedForZones } from '@/hooks/Settings/useHeartRateZones';

/** Uses the step goal Garmin sets for each day in place of the fixed one. */
export const GarminStepGoalSetting = () => {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const { useGarminStepGoal, saveAllPreferences } = usePreferences();
  const garminLinked = useGarminLinkedForZones();

  // Stays reachable while on, so it can be turned off after Garmin is removed.
  if (isActingOnBehalf || (!garminLinked && !useGarminStepGoal)) return null;

  return (
    <div className="mt-4 flex items-center justify-between gap-4">
      <div className="space-y-0.5">
        <Label htmlFor="use-garmin-step-goal">
          {t(
            'goals.goalsSettings.useGarminStepGoal',
            "Use Garmin's daily step goal"
          )}
        </Label>
        <p className="text-sm text-muted-foreground">
          {t(
            'goals.goalsSettings.useGarminStepGoalHint',
            'Each day uses the step goal Garmin set for it. Days without one use your Daily Steps Goal.'
          )}
        </p>
      </div>
      <Switch
        id="use-garmin-step-goal"
        checked={useGarminStepGoal}
        onCheckedChange={(checked) => {
          // A failed save is reported by the API client; the switch stays put.
          saveAllPreferences({ useGarminStepGoal: checked }).catch(() => {});
        }}
      />
    </div>
  );
};
