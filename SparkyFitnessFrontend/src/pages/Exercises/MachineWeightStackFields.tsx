import React from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import {
  MACHINE_STACK_ADD_ONS_MAX,
  MACHINE_STACK_RANGES_MAX,
  machineStackPreview,
  type MachineStackDraft,
  type MachineStackDraftIssue,
  type MachineStackRangeDraft,
  type MachineStackRangeEndHint,
  type MachineStackRangeOverlapHint,
  type MachineWeightStack,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface MachineWeightStackFieldsProps {
  draft: MachineStackDraft;
  onChange: (draft: MachineStackDraft) => void;
  /** The stack the draft reads as, for the preview; null when none or not valid. */
  stack: MachineWeightStack | null;
  issue: MachineStackDraftIssue | null;
  /** For a `range_end` issue: the range and the two ends that would fit. */
  rangeEnd?: MachineStackRangeEndHint;
  /** For a `range_overlap` issue: the two ranges that share weights. */
  rangeOverlap?: MachineStackRangeOverlapHint;
  /** Fixed weights: a list of weights, with no stack or add-on wording. */
  fixedWeights?: boolean;
}

const EMPTY_RANGE: MachineStackRangeDraft = { from: '', step: '', to: '' };

/**
 * The weight stack part of the machine form (#3990): the unit printed on the
 * machine, ranges of evenly spaced positions, optional add-on weights and a
 * preview of the weights they give.
 */
export const MachineWeightStackFields: React.FC<
  MachineWeightStackFieldsProps
> = ({
  draft,
  onChange,
  stack,
  issue,
  rangeEnd,
  rangeOverlap,
  fixedWeights = false,
}) => {
  const { t, i18n } = useTranslation();
  const numberFormat = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 3,
  });
  const unitLabel =
    draft.unit === 'kg'
      ? t('machines.stack.unitKg', 'kg')
      : t('machines.stack.unitLb', 'lb');

  const setRange = (
    index: number,
    key: keyof MachineStackRangeDraft,
    value: string
  ) =>
    onChange({
      ...draft,
      ranges: draft.ranges.map((range, i) =>
        i === index ? { ...range, [key]: value } : range
      ),
    });
  const setAddOn = (index: number, value: string) =>
    onChange({
      ...draft,
      addOns: draft.addOns.map((addOn, i) => (i === index ? value : addOn)),
    });

  const fieldLabels: Record<keyof MachineStackRangeDraft, string> = {
    from: t('machines.stack.from', 'From'),
    step: t('machines.stack.step', 'Step'),
    to: t('machines.stack.to', 'To'),
  };

  const preview = stack != null ? machineStackPreview(stack) : null;

  const issueText = (value: MachineStackDraftIssue) => {
    switch (value) {
      case 'incomplete':
        return t(
          'machines.stack.issueIncomplete',
          'Fill in from, step and to for each range (a single weight needs no step).'
        );
      case 'range_order':
        return t(
          'machines.stack.issueRangeOrder',
          'A range cannot end below where it starts.'
        );
      case 'range_end':
        if (rangeEnd != null) {
          return t(
            'machines.stack.issueRangeEnd',
            'Range {{number}} does not end on one of its steps. End it at {{below}} or {{above}} {{unit}}. For weights beyond that, add another range.',
            {
              number: rangeEnd.index + 1,
              below: numberFormat.format(rangeEnd.below),
              above: numberFormat.format(rangeEnd.above),
              unit: unitLabel,
            }
          );
        }
        return t(
          'machines.stack.issueInvalid',
          'Enter each weight as a number above 0.'
        );
      case 'range_overlap':
        if (rangeOverlap != null) {
          return t(
            'machines.stack.issueRangeOverlap',
            'Ranges {{first}} and {{second}} overlap. Each range has to start above the end of the one below it.',
            {
              first: rangeOverlap.first + 1,
              second: rangeOverlap.second + 1,
            }
          );
        }
        return t(
          'machines.stack.issueInvalid',
          'Enter each weight as a number above 0.'
        );
      case 'too_many_positions':
        return t(
          'machines.stack.issueTooMany',
          'That is more positions than a stack can have. Check the step.'
        );
      default:
        return t(
          'machines.stack.issueInvalid',
          'Enter each weight as a number above 0.'
        );
    }
  };

  return (
    <section className="space-y-3 rounded-md border p-3">
      <div>
        <h4 className="text-sm font-semibold">
          {fixedWeights
            ? t('fixedWeights.weights', 'Weights')
            : t('machines.stack.title', 'Weight stack')}
        </h4>
        <p className="text-xs text-muted-foreground">
          {fixedWeights
            ? t(
                'fixedWeights.weightsHint',
                'The weights in this set, each as printed on one dumbbell, kettlebell or barbell. Suggestions then use only these weights.'
              )
            : t(
                'machines.stack.hint',
                'The weights printed on the machine. Suggestions for exercises linked to this machine then use only these weights.'
              )}
        </p>
      </div>

      <div className="flex gap-2">
        {(['kg', 'lbs'] as const).map((unit) => (
          <Button
            key={unit}
            type="button"
            size="sm"
            variant={draft.unit === unit ? 'default' : 'outline'}
            aria-pressed={draft.unit === unit}
            onClick={() => onChange({ ...draft, unit })}
          >
            {unit === 'kg'
              ? t('machines.stack.unitKg', 'kg')
              : t('machines.stack.unitLb', 'lb')}
          </Button>
        ))}
      </div>

      {draft.ranges.map((range, index) => (
        <div key={index} className="flex items-end gap-2">
          {(['from', 'step', 'to'] as const).map((key) => (
            <div key={key} className="flex-1 space-y-1">
              <Label
                htmlFor={`machine-stack-${index}-${key}`}
                className="text-xs"
              >
                {fieldLabels[key]}
              </Label>
              <Input
                id={`machine-stack-${index}-${key}`}
                inputMode="decimal"
                value={range[key]}
                aria-label={t(
                  'machines.stack.rangeFieldLabel',
                  'Range {{number}}: {{field}}',
                  { number: index + 1, field: fieldLabels[key] }
                )}
                onChange={(e) => setRange(index, key, e.target.value)}
              />
            </div>
          ))}
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={t(
              'machines.stack.removeRange',
              'Remove range {{number}}',
              { number: index + 1 }
            )}
            onClick={() =>
              onChange({
                ...draft,
                ranges: draft.ranges.filter((_, i) => i !== index),
              })
            }
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      {draft.ranges.length < MACHINE_STACK_RANGES_MAX && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            onChange({ ...draft, ranges: [...draft.ranges, EMPTY_RANGE] })
          }
        >
          <Plus className="mr-1 h-4 w-4" />
          {t('machines.stack.addRange', 'Add range')}
        </Button>
      )}

      {!fixedWeights && (
        <div className="space-y-2">
          <div>
            <p className="text-sm font-medium">
              {t('machines.stack.addOns', 'Add-on weights')}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                'machines.stack.addOnsHint',
                'Small weights you can add on top of any position, such as a 2.5 kg plate.'
              )}
            </p>
          </div>
          {draft.addOns.map((addOn, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input
                inputMode="decimal"
                className="flex-1"
                value={addOn}
                aria-label={t(
                  'machines.stack.addOnLabel',
                  'Add-on weight {{number}}',
                  { number: index + 1 }
                )}
                onChange={(e) => setAddOn(index, e.target.value)}
              />
              <span className="text-sm text-muted-foreground">{unitLabel}</span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={t(
                  'machines.stack.removeAddOn',
                  'Remove add-on weight {{number}}',
                  { number: index + 1 }
                )}
                onClick={() =>
                  onChange({
                    ...draft,
                    addOns: draft.addOns.filter((_, i) => i !== index),
                  })
                }
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {draft.addOns.length < MACHINE_STACK_ADD_ONS_MAX && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                onChange({ ...draft, addOns: [...draft.addOns, ''] })
              }
            >
              <Plus className="mr-1 h-4 w-4" />
              {t('machines.stack.addAddOn', 'Add add-on weight')}
            </Button>
          )}
        </div>
      )}

      {issue != null ? (
        <p className="text-sm text-destructive" role="alert">
          {issueText(issue)}
        </p>
      ) : preview != null ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="machine-stack-preview"
        >
          {t('machines.stack.preview', {
            defaultValue_one: '{{weights}} {{unit}} · {{count}} weight',
            defaultValue_other: '{{weights}} {{unit}} · {{count}} weights',
            defaultValue: '{{weights}} {{unit}} · {{count}} weights',
            weights:
              preview.head.map((w) => numberFormat.format(w)).join(' · ') +
              (preview.last != null
                ? ` … ${numberFormat.format(preview.last)}`
                : ''),
            unit: unitLabel,
            count: preview.count,
          })}
        </p>
      ) : null}
    </section>
  );
};
