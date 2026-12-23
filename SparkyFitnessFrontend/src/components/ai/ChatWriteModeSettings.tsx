import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { chatWriteModeSchema, CHAT_WRITE_MODES } from '@workspace/shared';
import { Card, CardContent } from '@/components/ui/card';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useChatWriteMode } from '@/hooks/AI/useChatWriteMode';

export function ChatWriteModeSettings() {
  const { t } = useTranslation();
  const { mode, saving, save } = useChatWriteMode();
  if (!mode) return null;
  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <h3
          id="chat-write-mode-title"
          className="flex items-center gap-2 text-sm font-medium"
        >
          <ShieldCheck className="h-4 w-4" />
          {t('settings.chatWrite.title')}
        </h3>
        <RadioGroup
          value={mode}
          disabled={saving}
          aria-labelledby="chat-write-mode-title"
          onValueChange={(value) => save(chatWriteModeSchema.parse(value))}
        >
          {CHAT_WRITE_MODES.map((value) => (
            <label
              key={value}
              className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[[data-state=checked]]:border-primary"
            >
              <RadioGroupItem
                value={value}
                className="mt-0.5"
                aria-label={t(`settings.chatWrite.modes.${value}`)}
              />
              <span className="space-y-1">
                <span className="block text-sm font-medium">
                  {t(`settings.chatWrite.modes.${value}`)}
                </span>
                <span className="block text-sm">
                  {t(`settings.chatWrite.hints.${value}`)}
                </span>
                <span className="block text-sm text-muted-foreground">
                  {t(`settings.chatWrite.limits.${value}`)}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </CardContent>
    </Card>
  );
}
