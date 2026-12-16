import { useTranslation } from 'react-i18next';
import { Switch } from '@/components/ui/switch';

export interface CopyTimeChoice {
  enabled: boolean;
  skipPrompt?: boolean;
  change: (enabled: boolean, skipPrompt?: boolean) => void;
}

export function CopyTimeToggle({
  enabled,
  change,
  shortcut,
}: CopyTimeChoice & { shortcut?: CopyTimeChoice }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={enabled} onCheckedChange={change} />
        {t(
          'diary.copyAtCurrentTime',
          'Set eaten time to the current time of day'
        )}
      </label>
      {shortcut?.skipPrompt && (
        <button
          type="button"
          className="text-sm underline"
          onClick={() => shortcut.change(shortcut.enabled, false)}
        >
          {t('diary.askAgain', 'Ask again when copying from yesterday')}
        </button>
      )}
    </div>
  );
}
