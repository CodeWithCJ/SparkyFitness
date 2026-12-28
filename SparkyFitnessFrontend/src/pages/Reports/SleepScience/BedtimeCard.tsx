import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePreferences } from '@/contexts/PreferencesContext';
import { formatTimeOfDayString } from '@/utils/timeFormatters';
import type { BedtimeGuidanceData } from '@workspace/shared';
import type React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

interface BedtimeCardProps {
  data: BedtimeGuidanceData;
  /** Off while looking at someone else's sleep: the link edits one's own. */
  canChangeSetting: boolean;
}

const BedtimeCard: React.FC<BedtimeCardProps> = ({
  data,
  canChangeSetting,
}) => {
  const { t } = useTranslation();
  const { timeFormat } = usePreferences();
  const clock = (value: string) => formatTimeOfDayString(value, timeFormat);
  const needMinutes = Math.round((data.sleepNeedHours ?? 0) * 60);
  const values = {
    wake: data.wakeTime ? clock(data.wakeTime) : '',
    hours: Math.floor(needMinutes / 60),
    minutes: needMinutes % 60,
    settling: data.settlingMinutes ?? 0,
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center justify-between">
          <span>{t('sleepScience.bedtimeTonight', 'Bedtime tonight')}</span>
          {data.suggestedBedtime && (
            <span className="text-2xl font-bold text-primary">
              {clock(data.suggestedBedtime)}
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {data.suggestedBedtime ? (
          <p>
            {data.reason === 'weekday_wake'
              ? t(
                  'sleepScience.bedtimeReasonWeekday',
                  'To wake at {{wake}}, your usual time on that day, with {{hours}} h {{minutes}} min of sleep and {{settling}} min to settle.',
                  values
                )
              : t(
                  'sleepScience.bedtimeReasonOverall',
                  'To wake at {{wake}}, your usual time, with {{hours}} h {{minutes}} min of sleep and {{settling}} min to settle.',
                  values
                )}
          </p>
        ) : (
          <p>
            {t(
              'sleepScience.bedtimeNotEnough',
              'Not enough nights yet: {{nightsUsed}} of {{nightsNeeded}} recent nights have bed and wake times.',
              {
                nightsUsed: data.nightsUsed,
                nightsNeeded: data.nightsNeeded,
              }
            )}
          </p>
        )}
        {data.limitApplied && (
          <p className="text-muted-foreground">
            {t(
              'sleepScience.bedtimeSmallStep',
              'A small step earlier than usual.'
            )}
          </p>
        )}
        {data.targetBedtime && (
          <p className="text-muted-foreground">
            {t(
              'sleepScience.bedtimeInSettings',
              'Bedtime in your settings: {{time}}',
              { time: clock(data.targetBedtime) }
            )}
            {canChangeSetting && (
              <>
                {' '}
                <Link
                  to="/settings?section=user-preferences"
                  className="underline"
                >
                  {t('sleepScience.bedtimeChange', 'Change')}
                </Link>
              </>
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
};

export default BedtimeCard;
