import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDays, type CustomReportResponse } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { CustomReportWidget } from '@/pages/Reports/CustomReports/CustomReportWidget';

const DAY_CHOICES = [7, 30, 90] as const;
type DayChoice = (typeof DAY_CHOICES)[number];
const DEFAULT_DAYS: DayChoice = 30;

const storageKey = (owner: string, reportId: string) =>
  `sparky.diaryReportDays.${owner}.${reportId}`;

function readDays(owner: string, reportId: string): DayChoice {
  try {
    const stored = Number(
      window.localStorage.getItem(storageKey(owner, reportId))
    );
    return DAY_CHOICES.find((days) => days === stored) ?? DEFAULT_DAYS;
  } catch {
    return DEFAULT_DAYS;
  }
}

interface CustomReportCardProps {
  report: CustomReportResponse;
  /** The day the Diary shows, which the chart ends on. */
  selectedDate: string;
  /** Whose report it is; the switch is remembered for them in this browser. */
  userId: string;
}

/** One saved custom report on the Diary, over the days up to the one being viewed. */
export const CustomReportCard = ({
  report,
  selectedDate,
  userId,
}: CustomReportCardProps) => {
  const { t } = useTranslation();
  const [days, setDays] = useState(() => readDays(userId, report.id));

  const pick = (choice: DayChoice) => {
    setDays(choice);
    try {
      window.localStorage.setItem(
        storageKey(userId, report.id),
        String(choice)
      );
    } catch {
      // A convenience only; the choice simply is not remembered.
    }
  };

  return (
    <CustomReportWidget
      report={report}
      startDate={addDays(selectedDate, 1 - days)}
      endDate={selectedDate}
      actions={
        <div
          className="flex gap-1"
          role="group"
          aria-label={t('diary.customReport.days', 'Days shown')}
        >
          {DAY_CHOICES.map((choice) => (
            <Button
              key={choice}
              size="sm"
              variant={choice === days ? 'secondary' : 'ghost'}
              className="h-7 px-2 text-xs"
              aria-pressed={choice === days}
              onClick={() => pick(choice)}
            >
              {t('diary.customReport.dayCount', {
                defaultValue: '{{count}} days',
                defaultValue_one: '{{count}} day',
                count: choice,
              })}
            </Button>
          ))}
        </div>
      }
    />
  );
};
