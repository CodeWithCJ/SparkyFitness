import { settingsSectionElementId } from '@/hooks/Settings/useOpenSettingsSections';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { WEBHOOK_EVENT_TYPES, type WebhookEventType } from '@workspace/shared';
import { useWebhooks } from '@/hooks/Settings/useWebhooks';
import { useToast } from '@/hooks/use-toast';
import {
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Trash2, Webhook, Send } from 'lucide-react';

export const WebhooksSettings = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [events, setEvents] = useState<WebhookEventType[]>([
    'food.logged',
    'exercise.logged',
    'water.logged',
  ]);

  const { webhooks, isLoading, create, update, remove, test } = useWebhooks();

  const toggleEvent = (evt: WebhookEventType) => {
    setEvents((prev) =>
      prev.includes(evt) ? prev.filter((e) => e !== evt) : [...prev, evt]
    );
  };

  const handleCreate = async () => {
    if (!name.trim() || !url.trim() || events.length === 0) return;
    try {
      await create({
        name: name.trim(),
        url: url.trim(),
        secret: secret.trim() || null,
        events,
        enabled: true,
      });
      setName('');
      setUrl('');
      setSecret('');
      toast({
        title: t('settings.webhooks.created', 'Webhook created'),
      });
    } catch (err) {
      toast({
        title: t('common.error', 'Error'),
        description:
          err instanceof Error ? err.message : 'Failed to create webhook',
        variant: 'destructive',
      });
    }
  };

  const handleToggle = async (id: string, enabled: boolean) => {
    await update(id, { enabled });
  };

  const handleDelete = async (id: string) => {
    await remove(id);
  };

  const handleTest = async (id: string) => {
    try {
      const res = await test(id);
      toast({
        title: res.ok
          ? t('settings.webhooks.testSuccess', 'Test webhook delivered')
          : t('settings.webhooks.testFailed', 'Test webhook failed'),
        description: res.ok
          ? `HTTP ${res.status}`
          : res.error || `HTTP ${res.status}`,
        variant: res.ok ? 'default' : 'destructive',
      });
    } catch (err) {
      toast({
        title: t('common.error', 'Error'),
        description:
          err instanceof Error ? err.message : 'Failed to send test webhook',
        variant: 'destructive',
      });
    }
  };

  return (
    <AccordionItem
      value="webhooks"
      id={settingsSectionElementId('webhooks')}
      className="border rounded-lg mb-4 scroll-mt-4"
    >
      <AccordionTrigger
        className="flex items-center gap-2 p-4 hover:no-underline"
        description={t(
          'settings.webhooks.description',
          'Send signed JSON callbacks to external tools when you log food, workouts, water, or check-ins.'
        )}
      >
        <Webhook className="h-5 w-5" />
        {t('settings.webhooks.title', 'Outbound Webhooks')}
      </AccordionTrigger>
      <AccordionContent className="p-4 pt-0 space-y-4">
        <p className="text-sm text-muted-foreground">
          {t(
            'settings.webhooks.description',
            'Send signed JSON callbacks to external tools when you log food, workouts, water, or check-ins.'
          )}
        </p>

        <div className="space-y-3 rounded-md border p-3">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="webhook-name">
                {t('settings.webhooks.name', 'Name')}
              </Label>
              <Input
                id="webhook-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="n8n / Habitica"
              />
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="webhook-url">
                {t('settings.webhooks.url', 'Endpoint URL')}
              </Label>
              <Input
                id="webhook-url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/webhook"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="webhook-secret">
              {t('settings.webhooks.secret', 'Signing Secret (optional)')}
            </Label>
            <Input
              id="webhook-secret"
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder="HMAC-SHA256 secret"
            />
          </div>

          <div className="flex flex-wrap gap-4">
            {WEBHOOK_EVENT_TYPES.map((evt) => (
              <label key={evt} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={events.includes(evt)}
                  onCheckedChange={() => toggleEvent(evt)}
                />
                <span>{evt}</span>
              </label>
            ))}
          </div>

          <Button
            size="sm"
            onClick={handleCreate}
            disabled={!name.trim() || !url.trim() || events.length === 0}
          >
            {t('settings.webhooks.add', 'Add Webhook')}
          </Button>
        </div>

        <div className="space-y-2">
          {webhooks.map((wh) => (
            <div
              key={wh.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
            >
              <div className="space-y-0.5">
                <div className="font-medium text-sm">{wh.name}</div>
                <div className="text-xs text-muted-foreground">{wh.url}</div>
                <div className="text-xs text-muted-foreground">
                  {wh.events.join(', ')}
                  {wh.last_status ? ` · Last HTTP ${wh.last_status}` : ''}
                  {wh.last_error ? ` · ${wh.last_error}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  checked={wh.enabled}
                  onCheckedChange={(checked) => handleToggle(wh.id, checked)}
                  disabled={isLoading}
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleTest(wh.id)}
                  title={t('settings.webhooks.test', 'Send Test')}
                >
                  <Send className="h-3.5 w-3.5 mr-1" />
                  {t('settings.webhooks.test', 'Test')}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => handleDelete(wh.id)}
                  className="text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </AccordionContent>
    </AccordionItem>
  );
};
