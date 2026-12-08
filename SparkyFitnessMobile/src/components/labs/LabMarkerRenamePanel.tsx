import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Button from '../ui/Button';
import {
  labMarkerNameTaken,
  useRenameLabMarker,
} from '../../hooks/useLabResults';

interface LabMarkerRenamePanelProps {
  /** One of the user's own markers; built-in markers keep their names. */
  markerId: string;
  name: string;
  onDone: () => void;
  /** Offered when the name is taken: merge the two markers instead. */
  onMergeInstead: () => void;
}

/** Renames one of the user's own markers, in place on its screen. */
const LabMarkerRenamePanel: React.FC<LabMarkerRenamePanelProps> = ({
  markerId,
  name,
  onDone,
  onMergeInstead,
}) => {
  const { t } = useTranslation();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const rename = useRenameLabMarker();
  const [text, setText] = useState(name);
  const [error, setError] = useState<'taken' | 'failed' | null>(null);
  const trimmed = text.trim();

  const save = async () => {
    if (!trimmed || trimmed === name) return;
    setError(null);
    try {
      await rename.mutateAsync({ id: markerId, name: trimmed });
      onDone();
    } catch (err) {
      setError(labMarkerNameTaken(err) ? 'taken' : 'failed');
    }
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
      {error === 'failed' && (
        <Text className="text-sm text-danger">
          {t('labs.rename.failed', {
            defaultValue: 'Could not rename the marker.',
          })}
        </Text>
      )}
      <View className="flex-row gap-2 justify-end">
        <Button variant="secondary" onPress={onDone}>
          {t('common.cancel', { defaultValue: 'Cancel' })}
        </Button>
        <Button
          variant="primary"
          disabled={!trimmed || trimmed === name || rename.isPending}
          onPress={() => void save()}
        >
          {t('common.save', { defaultValue: 'Save' })}
        </Button>
      </View>
    </View>
  );
};

export default LabMarkerRenamePanel;
