import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  useGarminWeightPush,
  useRunGarminWeightPushMutation,
  useSetGarminWeightPushMutation,
} from '@/hooks/Settings/useGarminWeightPush';

interface GarminWeightPushProps {
  providerId: string;
}

/** Opt-in nightly send of weight and body fat to Garmin Connect. */
export const GarminWeightPush = ({ providerId }: GarminWeightPushProps) => {
  const { t } = useTranslation();
  // Owner-only: someone acting on the person's behalf neither sees nor changes it.
  const { isActingOnBehalf } = useActiveUser();
  const { data: status } = useGarminWeightPush(!isActingOnBehalf);
  const setPush = useSetGarminWeightPushMutation();
  const runPush = useRunGarminWeightPushMutation();

  if (isActingOnBehalf || !status) return null;

  const switchId = `garmin-weight-push-${providerId}`;
  const busy = setPush.isPending || runPush.isPending;
  return (
    <div className="mt-3 space-y-2">
      <div className="flex items-center gap-2">
        <Switch
          id={switchId}
          checked={status.pushWeight}
          disabled={busy}
          onCheckedChange={(enabled) => setPush.mutate(enabled)}
        />
        <label htmlFor={switchId} className="text-sm">
          {t(
            'integrations.garminWeightPushLabel',
            'Send my weight and body fat to Garmin Connect'
          )}
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'integrations.garminWeightPushHint',
          'Each night the last three days are sent. A weigh-in Garmin already has is skipped, so a synced weight is not duplicated.'
        )}
      </p>
      {status.pushWeight && (
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => runPush.mutate()}
          >
            {t('integrations.garminWeightPushNow', 'Send now')}
          </Button>
          {runPush.data && (
            <span className="text-xs text-muted-foreground">
              {t(
                'integrations.garminWeightPushResult',
                '{{sent}} sent, {{skipped}} already on Garmin',
                {
                  sent: runPush.data.sent,
                  skipped: runPush.data.alreadyOnGarmin,
                }
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
