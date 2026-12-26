import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UsersRound } from 'lucide-react';
import type { SocialAdminSettings } from '@workspace/shared';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useSocialMutation } from '@/hooks/Social/useSocial';
import {
  socialActions,
  useSocialAdminReports,
  useSocialAdminSettings,
} from '@/hooks/Social/useSocialData';
import LoadError from '@/pages/Challenges/LoadError';
import { reportReasonLabels } from '@/pages/Social/socialCopy';

const SettingsForm = ({ initial }: { initial: SocialAdminSettings }) => {
  const { t } = useTranslation();
  const [settings, setSettings] = useState(initial);
  const save = useSocialMutation((next: SocialAdminSettings) =>
    socialActions.saveAdminSettings(next)
  );
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <Label htmlFor="enable-social">
          {t('admin.social.enable', 'Allow Social on this server')}
        </Label>
        <Switch
          id="enable-social"
          checked={settings.enable_social}
          onCheckedChange={(enable_social) =>
            setSettings({ ...settings, enable_social })
          }
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="social-contact">
          {t('admin.social.contact', 'Contact for reports')}
        </Label>
        <Input
          id="social-contact"
          aria-describedby="social-contact-help"
          value={settings.report_contact}
          maxLength={200}
          onChange={(event) =>
            setSettings({ ...settings, report_contact: event.target.value })
          }
        />
        <p id="social-contact-help" className="text-sm text-muted-foreground">
          {t(
            'admin.social.contactHelp',
            'An email address or name. People see it with the community rules when they join Social, so they know who to reach about a problem.'
          )}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="social-words">
          {t('admin.social.words', 'Blocked words, one per line')}
        </Label>
        <Textarea
          id="social-words"
          value={settings.blocked_words}
          rows={3}
          onChange={(event) =>
            setSettings({ ...settings, blocked_words: event.target.value })
          }
        />
      </div>
      <Button disabled={save.isPending} onClick={() => save.mutate(settings)}>
        {t('common.save', 'Save')}
      </Button>
    </div>
  );
};

const Reports = () => {
  const { t } = useTranslation();
  const reports = useSocialAdminReports();
  const resolve = useSocialMutation(
    (input: { id: string; status: 'resolved' | 'dismissed'; hide: boolean }) =>
      socialActions.resolveReport(input.id, input.status, input.hide)
  );
  return (
    <div className="space-y-2 border-t pt-4">
      <h3 className="font-medium">
        {t('admin.social.reports', 'Open reports')}
      </h3>
      {reports.isPending && (
        <p className="text-sm text-muted-foreground">
          {t('common.loading', 'Loading...')}
        </p>
      )}
      {reports.isError && !reports.data && (
        <LoadError
          message={t('social.loadFailed', 'Could not load this.')}
          onRetry={() => void reports.refetch()}
        />
      )}
      {reports.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t('admin.social.noReports', 'No open reports.')}
        </p>
      )}
      {reports.data?.map((report) => (
        <div key={report.id} className="space-y-2 rounded-lg border p-3">
          <p className="text-sm">
            <span className="font-medium">
              {report.target_name} (@{report.target_handle})
            </span>{' '}
            ·{' '}
            {(reportReasonLabels(t) as Record<string, string>)[report.reason] ??
              report.reason}
          </p>
          {report.content_excerpt && (
            <p className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-sm">
              {report.content_excerpt}
            </p>
          )}
          {report.photo_ids?.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {report.photo_ids.map((photoId) => {
                const url = `/api/v2/social/admin/reports/${report.id}/photos/${photoId}`;
                return (
                  <a key={photoId} href={url} target="_blank" rel="noreferrer">
                    <img
                      src={`${url}?size=small`}
                      alt={t('admin.social.reportedPhoto', 'Reported photo')}
                      className="h-20 w-20 rounded object-cover"
                    />
                  </a>
                );
              })}
            </div>
          )}
          {report.details && <p className="text-sm">{report.details}</p>}
          <div className="flex flex-wrap gap-2">
            {(report.post_id || report.comment_id) && (
              <Button
                size="sm"
                variant="destructive"
                onClick={() =>
                  resolve.mutate({
                    id: report.id,
                    status: 'resolved',
                    hide: true,
                  })
                }
              >
                {t('admin.social.hide', 'Hide content')}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                resolve.mutate({
                  id: report.id,
                  status: 'resolved',
                  hide: false,
                })
              }
            >
              {t('admin.social.resolve', 'Mark resolved')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                resolve.mutate({
                  id: report.id,
                  status: 'dismissed',
                  hide: false,
                })
              }
            >
              {t('admin.social.dismiss', 'Dismiss')}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
};

/** The server-wide Social switch, word list, contact and report queue. */
export const SocialSettings = () => {
  const { t } = useTranslation();
  const settings = useSocialAdminSettings();
  const open = useSocialAdminReports().data?.length ?? 0;
  if (settings.isError && !settings.data) {
    return (
      <div className="rounded-lg border p-4">
        <LoadError
          message={t('social.loadFailed', 'Could not load this.')}
          onRetry={() => void settings.refetch()}
        />
      </div>
    );
  }
  if (!settings.data) return null;
  return (
    <Accordion type="multiple" defaultValue={[]} className="w-full">
      <AccordionItem value="social" className="rounded-lg border">
        <AccordionTrigger
          className="flex items-center gap-2 p-4 hover:no-underline"
          description={
            open > 0
              ? t('admin.social.openReports', {
                  count: open,
                  defaultValue_one: '{{count}} open report',
                  defaultValue_other: '{{count}} open reports',
                })
              : t(
                  'admin.social.description',
                  'Turn Social on or off, block words and answer reports.'
                )
          }
        >
          <UsersRound className="h-5 w-5" aria-hidden />
          {t('admin.social.title', 'Social')}
        </AccordionTrigger>
        <AccordionContent className="space-y-4 p-4 pt-0">
          <SettingsForm initial={settings.data} />
          <Reports />
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};
