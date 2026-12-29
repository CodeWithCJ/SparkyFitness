import { Award } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useSettings, useUpdateSettings } from '@/hooks/Admin/useSettings';

/**
 * The server-wide Achievements switch (`enable_achievements`, on by default).
 * Off hides Achievements for everyone and the server refuses every route but
 * `/status`; nothing is deleted, so turning it back on restores them.
 */
export const AchievementsSettings = () => {
  const { t } = useTranslation();
  const { data: settings, isLoading } = useSettings();
  const { mutate: updateSettings, isPending } = useUpdateSettings();

  if (isLoading || !settings) return null;

  return (
    <Accordion type="multiple" defaultValue={[]} className="w-full">
      <AccordionItem value="achievements" className="rounded-lg border">
        <AccordionTrigger
          className="flex items-center gap-2 p-4 hover:no-underline"
          description={t(
            'admin.achievements.description',
            'Turn XP, levels, badges and the leaderboard on or off.'
          )}
        >
          <Award className="h-5 w-5" aria-hidden />
          {t('admin.achievements.title', 'Achievements')}
        </AccordionTrigger>
        <AccordionContent className="space-y-4 p-4 pt-0">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="enable-achievements">
              {t(
                'admin.achievements.label',
                'Allow achievements on this server'
              )}
            </Label>
            <Switch
              id="enable-achievements"
              checked={settings.enable_achievements !== false}
              disabled={isPending}
              onCheckedChange={(enabled) =>
                updateSettings({ ...settings, enable_achievements: enabled })
              }
              aria-describedby="enable-achievements-help"
            />
          </div>
          <p
            id="enable-achievements-help"
            className="text-sm text-muted-foreground"
          >
            {t(
              'admin.achievements.help',
              'People earn XP, levels and badges from what they log, and can choose to join a leaderboard. Turned off, achievements are hidden and scoring stops; nothing is deleted, and the days in between are scored once it is on again. Limited-time events are read from GitHub, like announcements, only while the check for new releases is on.'
            )}
          </p>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};
