import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { formatRaceTime, parseMinutesSeconds } from '@workspace/shared';

interface DurationInputProps extends Omit<
  ComponentProps<typeof Input>,
  'value' | 'onChange' | 'onBlur' | 'onFocus' | 'type'
> {
  /** Whole or fractional seconds; null shows an empty field. */
  seconds: number | null;
  onSecondsChange: (seconds: number | null) => void;
}

const shownSeconds = (seconds: number | null) =>
  seconds === null ? '' : formatRaceTime(seconds);

/**
 * A length of time typed as minutes and seconds (#3732): `7:30`, `1:02:30`, or
 * plain minutes (`7`, `7.5`). Text that is not a time yet keeps the last value
 * and is put back on leaving the field.
 */
export const DurationInput = ({
  seconds,
  onSecondsChange,
  ...inputProps
}: DurationInputProps) => {
  const { t } = useTranslation();
  // What is being typed; null while the field is not being edited.
  const [draft, setDraft] = useState<string | null>(null);
  const invalid =
    draft !== null &&
    draft.trim() !== '' &&
    parseMinutesSeconds(draft) === null;

  return (
    <Input
      placeholder={t('workout.durationClockPlaceholder', 'm:ss')}
      {...inputProps}
      type="text"
      aria-invalid={invalid ? true : undefined}
      value={draft ?? shownSeconds(seconds)}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        if (text.trim() === '') {
          onSecondsChange(null);
          return;
        }
        const parsed = parseMinutesSeconds(text);
        if (parsed !== null) onSecondsChange(parsed);
      }}
      onBlur={() => setDraft(null)}
    />
  );
};
