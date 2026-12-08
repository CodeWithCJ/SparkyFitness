import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Button from '../ui/Button';
import {
  labMarkerNameTaken,
  useRenameBuiltinLabMarker,
  useRenameLabMarker,
} from '../../hooks/useLabResults';

interface LabMarkerRenamePanelProps {
  /** One of the user's own markers, or a built-in one by `markerKey`. */
  markerId: string | null;
  markerKey: string | null;
  name: string;
  /** For a built-in marker the user has named: its catalog name. */
  catalogName?: string;
  onDone: () => void;
  /** Offered when the name is taken: merge the two markers instead. */
  onMergeInstead: () => void;
}

/**
 * Renames a marker in place on its screen. A built-in marker gets the user's
 * own name, shown in place of the catalog name, and can go back to it.
 */
const LabMarkerRenamePanel: React.FC<LabMarkerRenamePanelProps> = ({
  markerId,
  markerKey,
  name,
  catalogName,
  onDone,
  onMergeInstead,
}) => {
  const { t } = useTranslation();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const renameCustom = useRenameLabMarker();
  const renameBuiltin = useRenameBuiltinLabMarker();
  const pending = renameCustom.isPending || renameBuiltin.isPending;
  const [text, setText] = useState(name);
  const [error, setError] = useState<'taken' | 'failed' | null>(null);
  const trimmed = text.trim();

  const apply = async (next: string | null) => {
    setError(null);
    try {
      if (markerKey) {
        await renameBuiltin.mutateAsync({ key: markerKey, name: next });
      } else if (markerId && next) {
        await renameCustom.mutateAsync({ id: markerId, name: next });
      } else {
        return;
      }
      onDone();
    } catch (err) {
      setError(labMarkerNameTaken(err) ? 'taken' : 'failed');
    }
  };

  const save = async () => {
    if (!trimmed || trimmed === name) return;
    await apply(trimmed);
  };

  return (
    <View className="bg-surface rounded-xl p-4 gap-3">
      <Text className="text-text-secondary text-sm font-medium">
        {t('labs.rename.title', { defaultValue: 'Rename marker' })}
      </Text>
      <TextInput
        value={text}
        onChangeText={(next) => {
          setText(next);
          setError(null);
        }}
        maxLength={120}
        autoFocus
        placeholderTextColor={textMuted}
        accessibilityLabel={t('labs.rename.name', { defaultValue: 'Name' })}
        className="bg-surface border border-border rounded-xl px-3.5 py-2.5 text-sm text-text-primary"
      />
      {error === 'taken' && (
        <View className="gap-1">
          <Text className="text-sm text-danger">
            {t('labs.rename.taken', {
              defaultValue: 'You already have a marker with that name.',
            })}
          </Text>
          <Button variant="link" onPress={onMergeInstead}>
            {t('labs.rename.mergeInstead', {
              defaultValue: 'Merge them instead',
            })}
          </Button>
        </View>
      )}
      {markerKey && (
        <Text className="text-xs text-text-muted">
          {t('labs.rename.builtinHint', {
            defaultValue:
              'Only you see this name. Reports that print it are matched to this marker.',
          })}
        </Text>
      )}
      {error === 'failed' && (
        <Text className="text-sm text-danger">
          {t('labs.rename.failed', {
            defaultValue: 'Could not rename the marker.',
          })}
        </Text>
      )}
      {catalogName && (
        <Button
          variant="link"
          disabled={pending}
          onPress={() => void apply(null)}
        >
          {t('labs.rename.reset', {
            defaultValue: 'Use "{{name}}"',
            name: catalogName,
          })}
        </Button>
      )}
      <View className="flex-row gap-2 justify-end">
        <Button variant="secondary" onPress={onDone}>
          {t('common.cancel', { defaultValue: 'Cancel' })}
        </Button>
        <Button
          variant="primary"
          disabled={!trimmed || trimmed === name || pending}
          onPress={() => void save()}
        >
          {t('common.save', { defaultValue: 'Save' })}
        </Button>
      </View>
    </View>
  );
};

export default LabMarkerRenamePanel;
