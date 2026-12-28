import { useTranslation } from 'react-i18next';
import { Switch } from '@/components/ui/switch';

export interface CopyTimeChoice {
  enabled: boolean;
  skipPrompt?: boolean;
  retry?: () => void;
  change: (enabled: boolean, skipPrompt?: boolean) => void;
}

export function CopyTimeError({ retry }: { retry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span role="alert">
        {t(
          'diary.copyPreferenceError',
          'Could not load your saved copy preference.'
        )}
      </span>
      <button type="button" className="underline" onClick={retry}>
        {t('common.retry', 'Retry')}
      </button>
    </div>
  );
}

export function CopyTimeToggle({
  retry,
  enabled,
  change,
  shortcut,
}: CopyTimeChoice & { shortcut?: CopyTimeChoice }) {
  const { t } = useTranslation();
  if (retry) return <CopyTimeError retry={retry} />;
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
