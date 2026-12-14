import { useTranslation } from 'react-i18next';
import { Switch } from '@/components/ui/switch';

export interface CopyTimeChoice {
  enabled: boolean;
  change: (enabled: boolean) => void;
}

export function CopyTimeToggle({ enabled, change }: CopyTimeChoice) {
  const { t } = useTranslation();
  return (
    <label className="flex items-center gap-2 text-sm">
      <Switch checked={enabled} onCheckedChange={change} />
      {t('diary.copyAtCurrentTime', 'Set eaten time to now')}
    </label>
  );
}
