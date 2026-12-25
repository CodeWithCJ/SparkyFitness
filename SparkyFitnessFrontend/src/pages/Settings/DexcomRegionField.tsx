import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useTranslation } from 'react-i18next';

// The region is stored in the provider's `base_url` field, as one of these keys.
export const DEXCOM_DEFAULT_REGION = 'us';

interface DexcomRegionFieldProps {
  idPrefix: string;
  region: string | null | undefined;
  onRegionChange: (region: string) => void;
}

export function DexcomRegionField({
  idPrefix,
  region,
  onRegionChange,
}: DexcomRegionFieldProps) {
  const { t } = useTranslation();
  const fieldId = `${idPrefix}_dexcom_region`;

  return (
    <div>
      <Label htmlFor={fieldId}>
        {t('settings.dexcomRegion.label', 'Region')}
      </Label>
      <Select
        value={region || DEXCOM_DEFAULT_REGION}
        onValueChange={onRegionChange}
      >
        <SelectTrigger id={fieldId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="us">
            {t('settings.dexcomRegion.us', 'United States')}
          </SelectItem>
          <SelectItem value="eu">
            {t('settings.dexcomRegion.eu', 'Europe')}
          </SelectItem>
          <SelectItem value="jp">
            {t('settings.dexcomRegion.jp', 'Japan')}
          </SelectItem>
          <SelectItem value="sandbox">
            {t('settings.dexcomRegion.sandbox', 'Sandbox (test data)')}
          </SelectItem>
        </SelectContent>
      </Select>
      <p className="text-sm text-muted-foreground mt-1">
        {t(
          'settings.dexcomRegion.help',
          'Pick the region your Dexcom account belongs to. Dexcom data arrives one hour late in the United States and three hours late elsewhere.'
        )}
      </p>
    </div>
  );
}
