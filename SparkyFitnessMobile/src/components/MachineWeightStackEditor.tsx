import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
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

import FormInput from './FormInput';
import Icon from './Icon';
import SegmentedControl from './SegmentedControl';
import Button from './ui/Button';
import { formatLocalizedNumber } from '../localization';

interface Props {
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
 * The weight stack section of the machine form (#3990): the unit printed on
 * the machine, ranges of evenly spaced positions, optional add-on weights and
 * a preview of the weights they give.
 */
const MachineWeightStackEditor: React.FC<Props> = ({
  draft,
  onChange,
  stack,
  issue,
  rangeEnd,
  rangeOverlap,
  fixedWeights = false,
}) => {
  const { t } = useTranslation();
  const [textMuted, accentPrimary] = useCSSVariable([
    '--color-text-muted',
    '--color-accent-primary',
  ]) as [string, string];

  const unitLabel =
    draft.unit === 'kg'
      ? t('plates.unitKg', { defaultValue: 'kg' })
      : t('plates.unitLb', { defaultValue: 'lb' });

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
  const removeRange = (index: number) =>
    onChange({ ...draft, ranges: draft.ranges.filter((_, i) => i !== index) });
  const setAddOn = (index: number, value: string) =>
    onChange({
      ...draft,
      addOns: draft.addOns.map((addOn, i) => (i === index ? value : addOn)),
    });
  const removeAddOn = (index: number) =>
    onChange({ ...draft, addOns: draft.addOns.filter((_, i) => i !== index) });

  const rangeField = (
    index: number,
    key: keyof MachineStackRangeDraft,
    label: string
  ) => (
    <View className="flex-1">
      <Text className="text-sm font-medium text-text-secondary mb-1">
        {label}
      </Text>
      <FormInput
        value={draft.ranges[index]?.[key] ?? ''}
        onChangeText={(value) => setRange(index, key, value)}
        keyboardType="decimal-pad"
        accessibilityLabel={t('machines.stack.rangeFieldLabel', {
          defaultValue: 'Range {{number}}: {{field}}',
          number: index + 1,
          field: label,
        })}
      />
    </View>
  );

  const preview = stack != null ? machineStackPreview(stack) : null;
  const formatWeight = (value: number) =>
    formatLocalizedNumber(value, { maximumFractionDigits: 3 });

  return (
    <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
      <Text className="text-base font-semibold text-text-primary mb-1">
        {fixedWeights
          ? t('fixedWeights.weights', { defaultValue: 'Weights' })
          : t('machines.stack.title', { defaultValue: 'Weight stack' })}
      </Text>
      <Text className="text-sm text-text-secondary mb-3">
        {fixedWeights
          ? t('fixedWeights.weightsHint', {
              defaultValue:
                'The weights in this set, each as printed on one dumbbell, kettlebell or barbell. Suggestions then use only these weights.',
            })
          : t('machines.stack.hint', {
              defaultValue:
                'The weights printed on the machine. Suggestions for exercises linked to this machine then use only these weights.',
            })}
      </Text>

      <SegmentedControl
        segments={[
          { key: 'kg', label: t('plates.unitKg', { defaultValue: 'kg' }) },
          { key: 'lbs', label: t('plates.unitLb', { defaultValue: 'lb' }) },
        ]}
        activeKey={draft.unit}
        onSelect={(unit) => onChange({ ...draft, unit })}
      />

      {draft.ranges.map((_, index) => (
        <View key={index} className="flex-row items-end gap-2 mt-3">
          {rangeField(
            index,
            'from',
            t('machines.stack.from', { defaultValue: 'From' })
          )}
          {rangeField(
            index,
            'step',
            t('machines.stack.step', { defaultValue: 'Step' })
          )}
          {rangeField(
            index,
            'to',
            t('machines.stack.to', { defaultValue: 'To' })
          )}
          <TouchableOpacity
            onPress={() => removeRange(index)}
            activeOpacity={0.7}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            className="pb-2.5"
            accessibilityRole="button"
            accessibilityLabel={t('machines.stack.removeRange', {
              defaultValue: 'Remove range {{number}}',
              number: index + 1,
            })}
          >
            <Icon name="remove-circle" size={22} color={textMuted} />
          </TouchableOpacity>
        </View>
      ))}
      {draft.ranges.length < MACHINE_STACK_RANGES_MAX && (
        <Button
          variant="ghost"
          onPress={() =>
            onChange({ ...draft, ranges: [...draft.ranges, EMPTY_RANGE] })
          }
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          className="self-start py-0 px-0 mt-3"
        >
          <Text
            style={{ color: accentPrimary }}
            className="text-sm font-medium"
          >
            {t('machines.stack.addRange', { defaultValue: '+ Add range' })}
          </Text>
        </Button>
      )}

      {!fixedWeights && (
        <>
          <Text className="text-sm font-medium text-text-secondary mt-4">
            {t('machines.stack.addOns', { defaultValue: 'Add-on weights' })}
          </Text>
          <Text className="text-xs text-text-muted mt-0.5">
            {t('machines.stack.addOnsHint', {
              defaultValue:
                'Small weights you can add on top of any position, such as a 2.5 kg plate.',
            })}
          </Text>
          {draft.addOns.map((addOn, index) => (
            <View key={index} className="flex-row items-center gap-2 mt-2">
              <View className="flex-1">
                <FormInput
                  value={addOn}
                  onChangeText={(value) => setAddOn(index, value)}
                  keyboardType="decimal-pad"
                  accessibilityLabel={t('machines.stack.addOnLabel', {
                    defaultValue: 'Add-on weight {{number}}',
                    number: index + 1,
                  })}
                />
              </View>
              <Text className="text-sm text-text-secondary">{unitLabel}</Text>
              <TouchableOpacity
                onPress={() => removeAddOn(index)}
                activeOpacity={0.7}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel={t('machines.stack.removeAddOn', {
                  defaultValue: 'Remove add-on weight {{number}}',
                  number: index + 1,
                })}
              >
                <Icon name="remove-circle" size={22} color={textMuted} />
              </TouchableOpacity>
            </View>
          ))}
          {draft.addOns.length < MACHINE_STACK_ADD_ONS_MAX && (
            <Button
              variant="ghost"
              onPress={() =>
                onChange({ ...draft, addOns: [...draft.addOns, ''] })
              }
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              className="self-start py-0 px-0 mt-2"
            >
              <Text
                style={{ color: accentPrimary }}
                className="text-sm font-medium"
              >
                {t('machines.stack.addAddOn', {
                  defaultValue: '+ Add add-on weight',
                })}
              </Text>
            </Button>
          )}
        </>
      )}

      {issue != null ? (
        <Text className="text-sm text-icon-danger mt-3">
          {issue === 'incomplete'
            ? t('machines.stack.issueIncomplete', {
                defaultValue:
                  'Fill in from, step and to for each range (a single weight needs no step).',
              })
            : issue === 'range_order'
              ? t('machines.stack.issueRangeOrder', {
                  defaultValue: 'A range cannot end below where it starts.',
                })
              : issue === 'range_end' && rangeEnd != null
                ? t('machines.stack.issueRangeEnd', {
                    defaultValue:
                      'Range {{number}} does not end on one of its steps. End it at {{below}} or {{above}} {{unit}}. For weights beyond that, add another range.',
                    number: rangeEnd.index + 1,
                    below: formatWeight(rangeEnd.below),
                    above: formatWeight(rangeEnd.above),
                    unit: unitLabel,
                  })
                : issue === 'range_overlap' && rangeOverlap != null
                  ? t('machines.stack.issueRangeOverlap', {
                      defaultValue:
                        'Ranges {{first}} and {{second}} overlap. Each range has to start above the end of the one below it.',
                      first: rangeOverlap.first + 1,
                      second: rangeOverlap.second + 1,
                    })
                  : issue === 'too_many_positions'
                    ? t('machines.stack.issueTooMany', {
                        defaultValue:
                          'That is more positions than a stack can have. Check the step.',
                      })
                    : t('machines.stack.issueInvalid', {
                        defaultValue: 'Enter each weight as a number above 0.',
                      })}
        </Text>
      ) : preview != null ? (
        <Text
          className="text-sm text-text-secondary mt-3"
          testID="machine-stack-preview"
        >
          {t('machines.stack.preview', {
            defaultValue_one: '{{weights}} {{unit}} · {{count}} weight',
            defaultValue_other: '{{weights}} {{unit}} · {{count}} weights',
            defaultValue: '{{weights}} {{unit}} · {{count}} weights',
            weights:
              preview.head.map(formatWeight).join(' · ') +
              (preview.last != null ? ` … ${formatWeight(preview.last)}` : ''),
            unit: unitLabel,
            count: preview.count,
          })}
        </Text>
      ) : null}
    </View>
  );
};

export default MachineWeightStackEditor;
