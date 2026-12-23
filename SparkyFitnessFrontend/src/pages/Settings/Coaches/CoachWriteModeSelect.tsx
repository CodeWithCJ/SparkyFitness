import { useTranslation } from 'react-i18next';
import {
  COACH_WRITE_MODES,
  coachWriteModeSchema,
  type CoachWriteMode,
} from '@workspace/shared';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useChatWriteMode } from '@/hooks/AI/useChatWriteMode';

const SAME = 'same';

interface Props {
  id: string;
  value: CoachWriteMode | null;
  disabled?: boolean;
  onChange: (value: CoachWriteMode | null) => void;
}

/** How one coach may change data: its own choice, or the same as Sparky. */
export function CoachWriteModeSelect({ id, value, disabled, onChange }: Props) {
  const { t } = useTranslation();
  const { mode } = useChatWriteMode();
  const applied = value ?? mode;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t('coaches.writeMode.title')}</Label>
      <Select
        value={value ?? SAME}
        disabled={disabled}
        onValueChange={(next) =>
          onChange(next === SAME ? null : coachWriteModeSchema.parse(next))
        }
      >
        <SelectTrigger id={id} className="w-64">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={SAME}>{t('coaches.writeMode.same')}</SelectItem>
          {COACH_WRITE_MODES.map((item) => (
            <SelectItem key={item} value={item}>
              {t(`settings.chatWrite.modes.${item}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {applied && (
        <p className="text-sm text-muted-foreground">
          {t(`settings.chatWrite.hints.${applied}`)}{' '}
          {t(`settings.chatWrite.limits.${applied}`)}
        </p>
      )}
    </div>
  );
}
