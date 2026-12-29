import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import type { MergeLabMarkersResponse } from '@workspace/shared';
import Button from '../ui/Button';
import Icon from '../Icon';
import { useMergeLabMarkers } from '../../hooks/useLabResults';
import { labMarkerRef, type LabMarker } from '../../utils/labResults';

interface LabMarkerMergePanelProps {
  /** The marker merged away: every result of it moves to the one picked. */
  source: LabMarker;
  markers: LabMarker[];
  onCancel: () => void;
  /** Called with the kept marker after the merge. */
  onMerged: (target: LabMarker) => void;
}

/**
 * Merges this marker into another one, after a preview of what will move.
 * The marker is deleted when it is one of the user's own, and its name is
 * remembered so later imports use the kept marker.
 */
const LabMarkerMergePanel: React.FC<LabMarkerMergePanelProps> = ({
  source,
  markers,
  onCancel,
  onMerged,
}) => {
  const { t } = useTranslation();
  const merge = useMergeLabMarkers();
  const [targetId, setTargetId] = useState<string | null>(null);
  // A preview with the marker it was made for.
  const [previewed, setPreviewed] = useState<{
    targetId: string;
    data: MergeLabMarkersResponse;
  } | null>(null);
  const others = markers.filter((m) => m.id !== source.id);
  const target = others.find((m) => m.id === targetId) ?? null;
  // Shown only for the marker it was made for, so a late answer for an earlier
  // choice never stands in for the current one.
  const preview = previewed?.targetId === targetId ? previewed.data : null;

  const run = async (dryRun: boolean) => {
    if (!target) return;
    try {
      const summary = await merge.mutateAsync({
        target: labMarkerRef(target),
        sources: [labMarkerRef(source)],
        dry_run: dryRun,
      });
      if (dryRun) {
        setPreviewed({ targetId: target.id, data: summary });
        return;
      }
      Toast.show({
        type: 'success',
        text1: t('labs.merge.done', {
          defaultValue_one: 'Moved {{count}} result to {{name}}',
          defaultValue_other: 'Moved {{count}} results to {{name}}',
          defaultValue: 'Moved {{count}} results to {{name}}',
          count: summary.moved,
          name: target.name,
        }),
      });
      onMerged(target);
    } catch {
      Toast.show({
        type: 'error',
        text1: t('labs.merge.failed', {
          defaultValue:
            'The merge may not have finished. Your markers were refreshed; check them before trying again.',
        }),
      });
    }
  };

  return (
    <View className="bg-surface rounded-xl p-4 gap-3">
      <Text className="text-text-primary text-base font-semibold">
        {t('labs.merge.into', {
          defaultValue: 'Merge {{name}} into…',
          name: source.name,
        })}
      </Text>
      <View className="rounded-lg border border-border-subtle overflow-hidden">
        {others.map((m, index) => {
          const active = m.id === targetId;
          return (
            <Pressable
              key={m.id}
              onPress={() => {
                setTargetId(m.id);
                setPreviewed(null);
              }}
              className={`px-3 py-2.5 flex-row items-center justify-between ${
                index > 0 ? 'border-t border-border-subtle' : ''
              }`}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
            >
              <Text className="text-sm text-text-primary flex-1">{m.name}</Text>
              {active && <Icon name="checkmark" size={18} color="#999" />}
            </Pressable>
          );
        })}
      </View>

      {preview && target && (
        <View className="gap-1" accessibilityLiveRegion="polite">
          <Text className="text-sm text-text-primary">
            {t('labs.merge.previewMoved', {
              defaultValue_one: '{{count}} result will move to {{name}}.',
              defaultValue_other: '{{count}} results will move to {{name}}.',
              defaultValue: '{{count}} results will move to {{name}}.',
              count: preview.moved,
              name: target.name,
            })}
          </Text>
          {preview.unit_conflicts.map((conflict) => (
            <Text key={conflict.unit} className="text-sm text-danger">
              {t('labs.merge.unitConflict', {
                defaultValue_one:
                  '{{count}} result is in {{unit}}, another unit. It is not converted, and the chart shows one unit at a time.',
                defaultValue_other:
                  '{{count}} results are in {{unit}}, another unit. They are not converted, and the chart shows one unit at a time.',
                defaultValue:
                  '{{count}} results are in {{unit}}, another unit. They are not converted, and the chart shows one unit at a time.',
                count: conflict.count,
                unit: conflict.unit,
              })}
            </Text>
          ))}
          {preview.same_day.length > 0 && (
            <Text className="text-sm text-text-secondary">
              {t('labs.merge.sameDay', {
                defaultValue:
                  'These days will have more than one result: {{days}}. You can delete the extra ones afterwards.',
                days: preview.same_day.map((d) => d.entry_date).join(', '),
              })}
            </Text>
          )}
          <Text className="text-sm font-semibold text-text-primary">
            {t('labs.merge.cannotUndo', {
              defaultValue: 'This cannot be undone.',
            })}
          </Text>
        </View>
      )}

      <View className="flex-row gap-2 justify-end">
        <Button variant="secondary" onPress={onCancel}>
          {t('common.cancel', { defaultValue: 'Cancel' })}
        </Button>
        {preview ? (
          <Button
            variant="destructive"
            disabled={!target || merge.isPending}
            onPress={() => void run(false)}
          >
            {t('labs.merge.confirm', { defaultValue: 'Merge' })}
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={!target || merge.isPending}
            onPress={() => void run(true)}
          >
            {t('labs.merge.preview', { defaultValue: 'Preview' })}
          </Button>
        )}
      </View>
    </View>
  );
};

export default LabMarkerMergePanel;
