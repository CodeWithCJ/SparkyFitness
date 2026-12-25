import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { useSocialStatus } from '@/hooks/Social/useSocial';
import { cn } from '@/lib/utils';
import { shareLink } from './shareDraft';

interface ShareToSocialButtonProps {
  kind: Parameters<typeof shareLink>[0];
  id: string;
  label: string;
  className?: string;
  iconClassName?: string;
}

/** Opens the composer with a diary entry attached. Own diary only. */
export const ShareToSocialButton = ({
  kind,
  id,
  label,
  className,
  iconClassName = 'h-4 w-4',
}: ShareToSocialButtonProps) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { isActingOnBehalf } = useActiveUser();
  const { isEnabled } = useWebFeatures();
  const status = useSocialStatus();
  if (
    isActingOnBehalf ||
    !isEnabled('social') ||
    !status.data?.enabled ||
    !status.data.profile
  ) {
    return null;
  }
  const title = t('social.shareToSocial', 'Share to Social');
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className={cn('h-9 w-9 text-muted-foreground', className)}
      onClick={() => navigate(shareLink(kind, id, label))}
      title={title}
      aria-label={title}
    >
      <Share2 className={iconClassName} />
    </Button>
  );
};
