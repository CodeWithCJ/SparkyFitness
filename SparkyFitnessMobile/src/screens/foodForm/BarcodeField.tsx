import { View, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { parseBarcode } from '@workspace/shared';
import FormInput from '../../components/FormInput';
import Button from '../../components/ui/Button';

export function BarcodeField({
  value,
  onChange,
  onScan,
  textSecondary,
}: {
  value: string;
  onChange: (next: string) => void;
  onScan: () => void;
  textSecondary: string;
}) {
  const { t } = useTranslation();
  const trimmed = value.trim();
  const isInvalid = trimmed !== '' && !parseBarcode(trimmed);
  return (
    <View className="bg-surface rounded-xl p-4 gap-2 shadow-sm">
      <Text className="text-text-secondary text-sm font-medium">
        {t('barcode.title', { defaultValue: 'Barcode' })}
      </Text>
      <FormInput
        placeholder="012345678905"
        autoCapitalize="characters"
        value={value}
        onChangeText={onChange}
        maxLength={48}
        autoCorrect={false}
        returnKeyType="done"
      />
      {isInvalid ? (
        <Text className="text-text-danger-subtle text-sm">
          {t('barcode.formatInvalid', {
            defaultValue: 'Use 8 to 14 digits, or 4 to 48 letters and digits.',
          })}
        </Text>
      ) : (
        <Text className="text-xs" style={{ color: textSecondary }}>
          {t('barcode.helpLabels', {
            defaultValue:
              'Optional. Product barcodes are 8 to 14 digits; store labels such as Amazon codes can also have letters.',
          })}
        </Text>
      )}
      <Button variant="ghost" onPress={onScan} className="self-start py-0 px-0">
        {t('barcode.scan', { defaultValue: 'Scan with camera' })}
      </Button>
    </View>
  );
}
