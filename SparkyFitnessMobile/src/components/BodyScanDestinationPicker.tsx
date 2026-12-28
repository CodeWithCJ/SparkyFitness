import React, { useState } from 'react';
import {
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  bodyScanDestinationOptions,
  type BodyScanCategory,
  type BodyScanDestination,
  type BodyScanRow,
} from '@workspace/shared';

interface Props {
  row: BodyScanRow;
  /** The scanned value's name, for the button's label. */
  fieldName: string;
  categories: readonly BodyScanCategory[];
  onPick: (destination: BodyScanDestination) => void;
}

/** Where a custom value is saved: an existing measurement or a new one. */
const BodyScanDestinationPicker: React.FC<Props> = ({
  row,
  fieldName,
  categories,
  onPick,
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { target, destination } = row;
  if (target.kind !== 'custom' || !destination) return null;

  const options = bodyScanDestinationOptions(row.field, categories, query);
  const kind = [
    t('measurements.bodyScan.number', { defaultValue: 'Numeric' }),
    target.unit === 'N/A' ? null : target.unit,
    t('measurements.bodyScan.daily', { defaultValue: 'Daily' }),
  ]
    .filter(Boolean)
    .join(' · ');
  const searchLabel = t('measurements.bodyScan.search', {
    defaultValue: 'Search, or type a new name',
  });

  const pick = (next: BodyScanDestination) => {
    onPick(next);
    setOpen(false);
    setQuery('');
  };

  return (
    <View className="mt-1">
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={t('measurements.bodyScan.saveTo', {
          defaultValue: 'Save {{name}} to',
          name: fieldName,
        })}
      >
        <Text className="text-xs font-semibold text-accent-primary">
          {row.isNew
            ? t('measurements.bodyScan.createNamed', {
                defaultValue: 'New: {{name}}',
                name: destination.name,
              })
            : t('measurements.bodyScan.toNamed', {
                defaultValue: 'Saves to {{name}}',
                name: destination.name,
              })}{' '}
          ▾
        </Text>
      </TouchableOpacity>
      {open && (
        <View className="mt-2 rounded-lg border border-border-subtle p-2 gap-1">
          <TextInput
            value={query}
            onChangeText={setQuery}
            maxLength={50}
            placeholder={searchLabel}
            accessibilityLabel={searchLabel}
            className="px-2 py-2 rounded-md bg-raised text-text-primary"
          />
          <ScrollView
            style={{ maxHeight: 200 }}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
          >
            {options.createName !== null && (
              <TouchableOpacity
                activeOpacity={0.7}
                className="px-2 py-2"
                accessibilityRole="button"
                onPress={() => pick({ name: options.createName as string })}
              >
                <Text className="text-sm text-text-primary">
                  {t('measurements.bodyScan.createOption', {
                    defaultValue: 'Create "{{name}}"',
                    name: options.createName,
                  })}
                </Text>
                <Text className="text-xs text-text-muted">{kind}</Text>
              </TouchableOpacity>
            )}
            {options.existing.map((option) => (
              <TouchableOpacity
                activeOpacity={0.7}
                key={option.id}
                className="px-2 py-2"
                accessibilityRole="button"
                accessibilityState={{
                  selected: option.id === destination.categoryId,
                }}
                onPress={() => pick({ category_id: option.id })}
              >
                <Text className="text-sm text-text-primary">
                  {option.id === destination.categoryId ? '✓ ' : ''}
                  {option.label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}
    </View>
  );
};

export default BodyScanDestinationPicker;
