import React from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import {
  FASTING_DIFFICULTY_MAX,
  FASTING_END_REASONS,
  FASTING_NOTES_MAX_LENGTH,
  FASTING_OUTCOMES,
  type FastingEndReason,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  ENGLISH_FAST_OUTCOMES,
  ENGLISH_FAST_REASONS,
} from '@/utils/fastingOutcomeLabels';
import type { FastOutcomeForm } from '@workspace/shared';

interface FastOutcomeFieldsProps {
  value: FastOutcomeForm;
  onChange: (next: FastOutcomeForm) => void;
  /** Open at first, for an edit that already has answers. */
  defaultOpen?: boolean;
}

const Chip = ({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onClick}
    className={cn(
      'rounded-full border px-3 py-1 text-xs transition-colors',
      selected
        ? 'border-primary bg-primary text-primary-foreground'
        : 'border-border bg-background text-foreground hover:bg-muted'
    )}
  >
    {children}
  </button>
);

/**
 * Optional "how did it go?" answers for a fast: how it ended, why, how hard it
 * was and a note (#2521). Every answer can be left out or taken back.
 */
export const FastOutcomeFields: React.FC<FastOutcomeFieldsProps> = ({
  value,
  onChange,
  defaultOpen = false,
}) => {
  const { t } = useTranslation();
  const set = (patch: Partial<FastOutcomeForm>) =>
    onChange({ ...value, ...patch });

  const toggleSecondary = (reason: FastingEndReason) =>
    set({
      secondaryReasons: value.secondaryReasons.includes(reason)
        ? value.secondaryReasons.filter((r) => r !== reason)
        : [...value.secondaryReasons, reason],
    });

  return (
    <Collapsible defaultOpen={defaultOpen} className="rounded-md border">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center justify-between p-3 text-sm font-medium"
        >
          <span>
            {t('fasting.outcomeSection.title', 'How did it go?')}{' '}
            <span className="font-normal text-muted-foreground">
              {t('fasting.outcomeSection.optional', '(optional)')}
            </span>
          </span>
          <ChevronDown className="h-4 w-4" />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 px-3 pb-3">
        <div className="space-y-2">
          <Label>{t('fasting.outcomeSection.outcome', 'How it ended')}</Label>
          <div className="flex flex-wrap gap-2">
            {FASTING_OUTCOMES.map((key) => (
              <Chip
                key={key}
                selected={value.outcome === key}
                onClick={() =>
                  set({ outcome: value.outcome === key ? null : key })
                }
              >
                {t(`fasting.outcomes.${key}`, ENGLISH_FAST_OUTCOMES[key])}
              </Chip>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <Label>
            {t('fasting.outcomeSection.reason', 'Main reason for ending')}
          </Label>
          <div className="flex flex-wrap gap-2">
            {FASTING_END_REASONS.map((key) => (
              <Chip
                key={key}
                selected={value.endReason === key}
                onClick={() =>
                  set({
                    endReason: value.endReason === key ? null : key,
                    secondaryReasons: value.secondaryReasons.filter(
                      (r) => r !== key
                    ),
                  })
                }
              >
                {t(`fasting.reasons.${key}`, ENGLISH_FAST_REASONS[key])}
              </Chip>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <Label>
            {t('fasting.outcomeSection.secondary', 'Also contributed')}
          </Label>
          <div className="flex flex-wrap gap-2">
            {FASTING_END_REASONS.filter((key) => key !== value.endReason).map(
              (key) => (
                <Chip
                  key={key}
                  selected={value.secondaryReasons.includes(key)}
                  onClick={() => toggleSecondary(key)}
                >
                  {t(`fasting.reasons.${key}`, ENGLISH_FAST_REASONS[key])}
                </Chip>
              )
            )}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label id="fast-difficulty-label">
              {t('fasting.outcomeSection.difficulty', 'How hard was it?')}
            </Label>
            <span className="text-sm tabular-nums text-muted-foreground">
              {value.difficulty === null
                ? t('fasting.outcomeSection.notRated', 'Not rated')
                : `${value.difficulty} / ${FASTING_DIFFICULTY_MAX}`}
            </span>
          </div>
          <Slider
            aria-labelledby="fast-difficulty-label"
            min={0}
            max={FASTING_DIFFICULTY_MAX}
            step={1}
            value={[value.difficulty ?? 0]}
            hideRange={value.difficulty === null}
            onValueChange={([next]) => set({ difficulty: next ?? null })}
            // Radix reports a change only when the value moves, so choosing 0
            // from "Not rated" needs its own signal.
            onPointerDown={() => {
              if (value.difficulty === null) set({ difficulty: 0 });
            }}
            onKeyDown={(e) => {
              if (
                value.difficulty === null &&
                [
                  'Home',
                  'End',
                  'ArrowLeft',
                  'ArrowRight',
                  'ArrowUp',
                  'ArrowDown',
                  'PageUp',
                  'PageDown',
                ].includes(e.key)
              ) {
                set({ difficulty: 0 });
              }
            }}
          />
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{t('fasting.outcomeSection.easy', 'Easy')}</span>
            {value.difficulty !== null && (
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 text-xs"
                onClick={() => set({ difficulty: null })}
              >
                {t('fasting.outcomeSection.clearRating', 'Clear rating')}
              </Button>
            )}
            <span>{t('fasting.outcomeSection.veryHard', 'Very hard')}</span>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="fast-outcome-notes">
            {t('fasting.outcomeSection.notes', 'Note')}
          </Label>
          <Textarea
            id="fast-outcome-notes"
            value={value.notes}
            maxLength={FASTING_NOTES_MAX_LENGTH}
            rows={2}
            onChange={(e) => set({ notes: e.target.value })}
          />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
};
