import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  labImportMarkerSource,
  type LabImportRow,
} from '../../utils/labReportImport';

/** Says where an imported result is saved: a built-in marker, one of the user's own, or a new one. */
const LabMarkerSourceTag: React.FC<{ target: LabImportRow['target'] }> = ({
  target,
}) => {
  const { t } = useTranslation();
  const source = labImportMarkerSource(target);
  const label =
    source === 'builtin'
      ? t('labs.import.builtInMarker', { defaultValue: 'Built-in' })
      : source === 'own'
        ? t('labs.import.ownMarker', { defaultValue: 'Your marker' })
        : t('labs.import.newMarker', { defaultValue: 'New marker' });
  return (
    <View
      // A Standard Border fill stands out both on a card and on a raised
      // control, such as the marker picker trigger.
      className={`px-2 py-0.5 rounded-md ${
        source === 'new' ? 'bg-accent-primary/10' : 'bg-border'
      }`}
    >
      <Text
        className={`text-[10px] font-semibold uppercase ${
          source === 'new' ? 'text-accent-primary' : 'text-text-secondary'
        }`}
      >
        {label}
      </Text>
    </View>
  );
};

export default LabMarkerSourceTag;
