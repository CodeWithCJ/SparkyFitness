import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  useGarminWaterPush,
  useRunGarminWaterPushMutation,
  useSetGarminWaterPushMutation,
} from '@/hooks/Settings/useGarminWaterPush';

interface GarminWaterPushProps {
  providerId: string;
}

/** Opt-in hourly send of the water logged in SparkyFitness to Garmin Connect. */
export const GarminWaterPush = ({ providerId }: GarminWaterPushProps) => {
  const { t } = useTranslation();
  // Owner-only: someone acting on the person's behalf neither sees nor changes it.
  const { isActingOnBehalf } = useActiveUser();
  const { data: status } = useGarminWaterPush(!isActingOnBehalf);
  const setPush = useSetGarminWaterPushMutation();
  const runPush = useRunGarminWaterPushMutation();

  if (isActingOnBehalf || !status) return null;

  const switchId = `garmin-water-push-${providerId}`;
  const busy = setPush.isPending || runPush.isPending;
  return (
    <div className="mt-3 space-y-2">
      <div className="flex items-center gap-2">
        <Switch
          id={switchId}
          checked={status.pushWater}
          disabled={busy}
          onCheckedChange={(enabled) => setPush.mutate(enabled)}
        />
        <label htmlFor={switchId} className="text-sm">
          {t(
            'integrations.garminWaterPushLabel',
            'Send my water to Garmin Connect'
          )}
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'integrations.garminWaterPushHint',
          'Every hour, water you log here for the last three days is sent. Water from Garmin or another app is never sent back.'
        )}
      </p>
      {status.pushWater && (
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => runPush.mutate()}
          >
            {t('integrations.garminWaterPushNow', 'Send water now')}
          </Button>
          {runPush.data && (
            <span className="text-xs text-muted-foreground">
              {t(
                'integrations.garminWaterPushResult',
                '{{count}} day(s) sent',
                {
                  count: runPush.data.sent,
                }
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
