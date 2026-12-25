import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SOCIAL_REPORT_REASONS,
  type SocialReportBody,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { useSocialMutation } from '@/hooks/Social/useSocial';
import { toast } from '@/hooks/use-toast';
import { socialActions } from '@/hooks/Social/useSocialData';

export type ReportTarget =
  { post_id: string } | { comment_id: string } | { user_id: string };

export const ReportDialog = ({
  target,
  onClose,
}: {
  target: ReportTarget | null;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const [reason, setReason] = useState<SocialReportBody['reason']>('spam');
  const [details, setDetails] = useState('');
  const labels: Record<SocialReportBody['reason'], string> = {
    spam: t('social.report.spam', 'Spam'),
    harassment: t('social.report.harassment', 'Harassment or bullying'),
    hate: t('social.report.hate', 'Hate'),
    violence: t('social.report.violence', 'Violence or threats'),
    sexual: t('social.report.sexual', 'Sexual content'),
    self_harm: t('social.report.selfHarm', 'Self-harm or disordered eating'),
    other: t('social.report.other', 'Something else'),
  };
  const send = useSocialMutation<void, void>(
    () =>
      socialActions.report({
        ...target!,
        reason,
        details: details.trim() || undefined,
      }),
    () => {
      toast({ title: t('social.report.sent', 'Report sent to the admin.') });
      setDetails('');
      onClose();
    }
  );
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('social.report.title', 'Report')}</DialogTitle>
          <DialogDescription>
            {t(
              'social.report.description',
              "Your server's admin reviews reports. The person is not told who reported."
            )}
          </DialogDescription>
        </DialogHeader>
        <RadioGroup
          value={reason}
          onValueChange={(value) =>
            setReason(value as SocialReportBody['reason'])
          }
        >
          {SOCIAL_REPORT_REASONS.map((value) => (
            <div key={value} className="flex items-center gap-2">
              <RadioGroupItem value={value} id={`report-${value}`} />
              <Label htmlFor={`report-${value}`}>{labels[value]}</Label>
            </div>
          ))}
        </RadioGroup>
        <Textarea
          value={details}
          maxLength={1000}
          aria-label={t('social.report.details', 'Details (optional)')}
          placeholder={t('social.report.details', 'Details (optional)')}
          onChange={(event) => setDetails(event.target.value)}
        />
        <DialogFooter>
          <Button disabled={send.isPending} onClick={() => send.mutate()}>
            {t('social.report.send', 'Send report')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
