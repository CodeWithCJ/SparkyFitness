import { useTranslation } from 'react-i18next';
import {
  COMPARE_METRIC_KEYS,
  COMPARE_METRICS,
  type CompareMetricDef,
  type CompareMetricKey,
  type CompareMode,
  type CompareTimingChoice,
  isCompareMetricShown,
  offeredInMode,
} from '@workspace/shared';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  COMPARE_GROUP_LABELS,
  COMPARE_METRIC_LABELS,
} from './compareMetricLabels';

const GROUP_ORDER: readonly CompareMetricDef['group'][] = [
  'feelings',
  'sleep',
  'meditation',
  'food',
  'training',
  'bloodPressure',
  'body',
  'bowel',
];

interface CompareMetricPickerProps {
  metric: CompareMetricKey | undefined;
  /** The metric as the sentence words it. */
  label: string | undefined;
  title: string;
  mode: CompareMode;
  exclude?: CompareMetricKey;
  onChange: (key: CompareMetricKey) => void;
}

/**
 * One metric of a question. The metrics of a feature turned off here (meditation while
 * mindfulness is off) are not offered; one already picked keeps its label.
 */
export function CompareMetricPicker({
  metric,
  label: words,
  title,
  mode,
  exclude,
  onChange,
}: CompareMetricPickerProps) {
  const { t } = useTranslation();
  const { isShown } = useWebFeatures();
  const label = words ?? t('compareReport.sentence.something', 'something');
  return (
    <Select
      value={metric ?? ''}
      onValueChange={(value) => onChange(value as CompareMetricKey)}
    >
      <SelectTrigger
        aria-label={`${title}: ${label}`}
        className={`h-9 w-auto gap-2 text-lg font-semibold ${
          metric ? 'text-primary' : 'text-muted-foreground'
        }`}
      >
        <SelectValue placeholder={label}>{label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {GROUP_ORDER.map((group) => {
          const keys = COMPARE_METRIC_KEYS.filter((k) => {
            const def = COMPARE_METRICS[k];
            return (
              def.group === group &&
              k !== exclude &&
              offeredInMode(k, mode) &&
              isCompareMetricShown(k, isShown)
            );
          });
          if (keys.length === 0) return null;
          return (
            <SelectGroup key={group}>
              <SelectLabel>{COMPARE_GROUP_LABELS[group](t)}</SelectLabel>
              {keys.map((k) => (
                <SelectItem key={k} value={k}>
                  {COMPARE_METRIC_LABELS[k](t)}
                </SelectItem>
              ))}
            </SelectGroup>
          );
        })}
      </SelectContent>
    </Select>
  );
}

/** The picker's value for "since a medication", which is not one of a metric pair's timings. */
const SINCE_MEDICATION = 'sinceMedication';

interface CompareTimingPickerProps {
  value: CompareTimingChoice | typeof SINCE_MEDICATION | undefined;
  /** The timing as the sentence words it. */
  label: string | undefined;
  onChange: (choice: CompareTimingChoice) => void;
  onPickMedication?: () => void;
}

export function CompareTimingPicker({
  value,
  label: words,
  onChange,
  onPickMedication,
}: CompareTimingPickerProps) {
  const { t } = useTranslation();
  const { isShown } = useWebFeatures();
  const offersMedication = value === SINCE_MEDICATION || isShown('medications');
  const timingTitle = t('compareReport.sentence.timingTitle', 'When');
  const label = words ?? t('compareReport.sentence.sometime', 'some time');
  return (
    <Select
      value={value ?? ''}
      onValueChange={(picked) => {
        if (picked === SINCE_MEDICATION) onPickMedication?.();
        else onChange(picked as CompareTimingChoice);
      }}
    >
      <SelectTrigger
        aria-label={`${timingTitle}: ${label}`}
        className={`h-9 w-auto gap-2 text-lg font-semibold ${
          value ? 'text-primary' : 'text-muted-foreground'
        }`}
      >
        <SelectValue placeholder={label}>{label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>
            {t('compareReport.sentence.dayByDay', 'Day by day')}
          </SelectLabel>
          <SelectItem value="sameDay">
            {t('compareReport.sentence.sameDay', 'The same day')}
          </SelectItem>
          <SelectItem value="nextDay">
            {t('compareReport.sentence.nextDay', 'The next day')}
          </SelectItem>
          <SelectItem value="dayBefore">
            {t('compareReport.sentence.dayBefore', 'The day before')}
          </SelectItem>
        </SelectGroup>
        <SelectGroup>
          <SelectLabel>
            {t('compareReport.sentence.weekByWeek', 'Week by week')}
          </SelectLabel>
          <SelectItem value="sameWeek">
            {t('compareReport.sentence.sameWeek', 'The same week')}
          </SelectItem>
          <SelectItem value="nextWeek">
            {t('compareReport.sentence.nextWeek', 'The next week')}
          </SelectItem>
        </SelectGroup>
        <SelectGroup>
          <SelectLabel>
            {t('compareReport.sentence.sinceHabit', 'Since a habit started')}
          </SelectLabel>
          <SelectItem value="sinceHabit">
            {t('compareReport.sentence.beforeVsSince', 'Before vs. since')}
          </SelectItem>
        </SelectGroup>
        {offersMedication && (
          <SelectGroup>
            <SelectLabel>
              {t(
                'compareReport.sentence.sinceMedication',
                'Since a medication'
              )}
            </SelectLabel>
            <SelectItem value={SINCE_MEDICATION}>
              {t(
                'compareReport.sentence.medicationChanged',
                'Started, changed or stopped'
              )}
            </SelectItem>
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  );
}
