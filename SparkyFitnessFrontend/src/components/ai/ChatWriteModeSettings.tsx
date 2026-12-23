import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { chatWriteModeSchema, CHAT_WRITE_MODES } from '@workspace/shared';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useChatWriteMode } from '@/hooks/AI/useChatWriteMode';

export function ChatWriteModeSettings() {
  const { t } = useTranslation();
  const { mode, saving, save } = useChatWriteMode();
  if (!mode) return null;
  return (
    <Card>
      <CardContent className="space-y-2 pt-6">
        <Label
          htmlFor="chat-write-mode"
          className="flex items-center gap-2 text-sm font-medium"
        >
          <ShieldCheck className="h-4 w-4" />
          {t('settings.chatWrite.title')}
        </Label>
        <Select
          value={mode}
          disabled={saving}
          onValueChange={(value) => save(chatWriteModeSchema.parse(value))}
        >
          <SelectTrigger id="chat-write-mode" className="w-full sm:w-96">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHAT_WRITE_MODES.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`settings.chatWrite.modes.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground">
          {t(`settings.chatWrite.hints.${mode}`)}
        </p>
      </CardContent>
    </Card>
  );
}
