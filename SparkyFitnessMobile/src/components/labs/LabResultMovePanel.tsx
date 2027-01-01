import React, { useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import { useCSSVariable } from 'uniwind';
import type { LabMarkerRef, LabResultResponse } from '@workspace/shared';
import Button from '../ui/Button';
import Icon from '../Icon';
import { useMoveLabResult } from '../../hooks/useLabResults';
import { MoveNotAppliedError } from '../../services/api/labResultsApi';
import {
  buildLabPickerOptions,
  builtinMarkerId,
  labPresetName,
  labResultMarkerId,
  labResultText,
  type LabMarker,
  type LabMarkerLabels,
} from '../../utils/labResults';

interface LabResultMovePanelProps {
  result: LabResultResponse;
  markers: LabMarker[];
  labels: LabMarkerLabels;
  onDone: () => void;
}

interface MoveTarget {
  id: string;
  name: string;
  ref: LabMarkerRef;
}

/**
 * Moves one misfiled result to another marker: one of the user's own, or any
 * built-in marker. The result keeps its value, unit and range.
 */
const LabResultMovePanel: React.FC<LabResultMovePanelProps> = ({
  result,
  markers,
  labels,
  onDone,
}) => {
  const { t } = useTranslation();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const move = useMoveLabResult();
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<MoveTarget | null>(null);
  const current = labResultMarkerId(result);

  const options = useMemo<MoveTarget[]>(
    () =>
      buildLabPickerOptions(markers, search, labels)
        .map((option) =>
          option.kind === 'custom'
            ? {
                id: option.marker.id,
                name: option.marker.name,
                ref: { custom_marker_id: option.marker.markerId as string },
              }
            : {
                id: builtinMarkerId(option.preset.key),
                name: labPresetName(option.preset, labels),
                ref: { marker_key: option.preset.key },
              }
        )
        .filter((option) => option.id !== current),
    [markers, search, labels, current]
  );

  const submit = async () => {
    if (!target) return;
    try {
      await move.mutateAsync({ id: result.id, to: target.ref });
      Toast.show({
        type: 'success',
        text1: t('labs.move.done', {
          defaultValue: 'Moved to {{name}}',
          name: target.name,
        }),
      });
      onDone();
    } catch (error) {
      Toast.show({
        type: 'error',
        text1:
          error instanceof MoveNotAppliedError
            ? t('labs.move.oldServer', {
                defaultValue:
                  'Your server is too old to move results. Update it and try again.',
              })
            : t('labs.move.failed', {
                defaultValue: 'Could not move the result.',
              }),
      });
    }
  };

  return (
    <View className="bg-surface rounded-xl p-4 gap-3">
      <Text className="text-text-primary text-base font-semibold">
        {t('labs.move.title', { defaultValue: 'Move result' })}
      </Text>
      <Text className="text-text-secondary text-sm">
        {t('labs.move.description', {
          defaultValue:
            'Move {{value}} from {{date}} to another marker. Its unit and range stay as they are.',
          value: labResultText(result),
          date: result.entry_date,
        })}
      </Text>
      <TextInput
        value={search}
        onChangeText={(text) => {
          setSearch(text);
          // A choice the new search may hide is not kept.
          setTarget(null);
        }}
        placeholder={t('labs.move.pick', { defaultValue: 'Choose a marker' })}
        placeholderTextColor={textMuted}
        accessibilityLabel={t('labs.move.to', { defaultValue: 'Move to' })}
        className="bg-surface border border-border rounded-xl px-3.5 py-2.5 text-sm text-text-primary"
      />
      <View className="rounded-lg border border-border-subtle overflow-hidden">
        {options.slice(0, 30).map((option, index) => {
          const active = option.id === target?.id;
          return (
            <Pressable
              key={option.id}
              onPress={() => setTarget(option)}
              className={`px-3 py-2.5 flex-row items-center justify-between ${
                index > 0 ? 'border-t border-border-subtle' : ''
              }`}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
            >
              <Text className="text-sm text-text-primary flex-1">
                {option.name}
              </Text>
              {active && <Icon name="checkmark" size={18} color="#999" />}
            </Pressable>
          );
        })}
      </View>
      <View className="flex-row gap-2 justify-end">
        <Button variant="secondary" onPress={onDone}>
          {t('common.cancel', { defaultValue: 'Cancel' })}
        </Button>
        <Button
          variant="primary"
          disabled={!target || move.isPending}
          onPress={() => void submit()}
        >
          {t('labs.move.confirm', { defaultValue: 'Move' })}
        </Button>
      </View>
    </View>
  );
};

export default LabResultMovePanel;
