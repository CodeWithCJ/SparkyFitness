import { MapPin } from 'lucide-react';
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
 * The server-wide live location switch (`enable_live_sharing`, on by default).
 * Off refuses new links and new positions and deletes the links there are.
 */
export const LiveSharingSettings = () => {
  const { t } = useTranslation();
  const { data: settings, isLoading } = useSettings();
  const { mutate: updateSettings, isPending } = useUpdateSettings();

  if (isLoading || !settings) return null;

  return (
    <Accordion type="multiple" defaultValue={[]} className="w-full">
      <AccordionItem value="live-sharing" className="rounded-lg border">
        <AccordionTrigger
          className="flex items-center gap-2 p-4 hover:no-underline"
          description={t(
            'admin.liveSharing.description',
            'Let people share where they are during a walk, run or ride.'
          )}
        >
          <MapPin className="h-5 w-5" aria-hidden />
          {t('admin.liveSharing.title', 'Live location sharing')}
        </AccordionTrigger>
        <AccordionContent className="space-y-4 p-4 pt-0">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="enable-live-sharing">
              {t(
                'admin.liveSharing.label',
                'Allow live location links on this server'
              )}
            </Label>
            <Switch
              id="enable-live-sharing"
              checked={settings.enable_live_sharing !== false}
              disabled={isPending}
              onCheckedChange={(enabled) =>
                updateSettings({ ...settings, enable_live_sharing: enabled })
              }
              aria-describedby="enable-live-sharing-help"
            />
          </div>
          <p
            id="enable-live-sharing-help"
            className="text-sm text-muted-foreground"
          >
            {t(
              'admin.liveSharing.help',
              'People can make a private link before they record a walk, run or ride with the mobile app. Anyone with the link can see where they are, without signing in, until the recording ends or the time limit is reached. Turned off, links stop working and their positions are deleted within a few minutes.'
            )}
          </p>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};
