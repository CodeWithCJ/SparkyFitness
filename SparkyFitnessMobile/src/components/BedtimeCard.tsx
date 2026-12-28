import React from 'react';
import { useTranslation } from 'react-i18next';
import type { BedtimeGuidanceData } from '@workspace/shared';

import ReportSummaryCard from './reports/ReportSummaryCard';
import { formatTimeLabel } from '../utils/entryTimeDisplay';
import { formatLocalizedNumber } from '../localization';
import type { UserPreferences } from '../types/preferences';

interface BedtimeCardProps {
  data: BedtimeGuidanceData;
  timeFormat: UserPreferences['time_format'];
}

/**
 * Tonight's suggested bedtime with its reason, and, set apart from it, the
 * bedtime in settings (which the database fills in, so it is never advice).
 */
const BedtimeCard: React.FC<BedtimeCardProps> = ({ data, timeFormat }) => {
  const { t } = useTranslation();
  const clock = (value: string) => formatTimeLabel(value, timeFormat) ?? value;

  const reason = () => {
    const needMinutes = Math.round((data.sleepNeedHours ?? 0) * 60);
    const values = {
      wake: data.wakeTime ? clock(data.wakeTime) : '',
      hours: formatLocalizedNumber(Math.floor(needMinutes / 60)),
      minutes: formatLocalizedNumber(needMinutes % 60),
      settling: formatLocalizedNumber(data.settlingMinutes ?? 0),
    };
    const why =
      data.reason === 'weekday_wake'
        ? t('sleepAnalytics.bedtimeReasonWeekday', {
            defaultValue:
              'To wake at {{wake}}, your usual time on that day, with {{hours}} h {{minutes}} min of sleep and {{settling}} min to settle.',
            ...values,
          })
        : t('sleepAnalytics.bedtimeReasonOverall', {
            defaultValue:
              'To wake at {{wake}}, your usual time, with {{hours}} h {{minutes}} min of sleep and {{settling}} min to settle.',
            ...values,
          });
    if (!data.limitApplied) return why;
    return `${why} ${t('sleepAnalytics.bedtimeSmallStep', {
      defaultValue: 'A small step earlier than usual.',
    })}`;
  };

  return (
    <ReportSummaryCard
      title={t('sleepAnalytics.bedtimeTonight', {
        defaultValue: 'Bedtime tonight',
      })}
      rows={[
        {
          label: t('sleepAnalytics.bedtimeSuggested', {
            defaultValue: 'Suggested',
          }),
          value: data.suggestedBedtime ? clock(data.suggestedBedtime) : '-',
          hint: data.suggestedBedtime
            ? reason()
            : t('sleepAnalytics.bedtimeNotEnough', {
                defaultValue:
                  'Not enough nights yet: {{nightsUsed}} of {{nightsNeeded}} recent nights have bed and wake times.',
                nightsUsed: formatLocalizedNumber(data.nightsUsed),
                nightsNeeded: formatLocalizedNumber(data.nightsNeeded),
              }),
          testID: 'bedtime-suggested',
        },
        ...(data.targetBedtime
          ? [
              {
                label: t('sleepAnalytics.bedtimeInSettings', {
                  defaultValue: 'Bedtime in your settings',
                }),
                value: clock(data.targetBedtime),
                hint: t('sleepAnalytics.bedtimeChangeHint', {
                  defaultValue: 'Change it under Settings > Notifications',
                }),
                testID: 'bedtime-target',
              },
            ]
          : []),
      ]}
    />
  );
};

export default BedtimeCard;
