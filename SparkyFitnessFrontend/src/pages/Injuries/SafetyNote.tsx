import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';
import { INJURY_WARNING_SIGNS } from '@workspace/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { warningSignLabel } from './labels';

const SafetyNote = () => {
  const { t } = useTranslation();
  return (
    <Alert>
      <TriangleAlert className="h-4 w-4" />
      <AlertTitle>
        {t('injuries.safety.title', 'See a doctor first if you have any of:')}
      </AlertTitle>
      <AlertDescription>
        <p>
          {INJURY_WARNING_SIGNS.map((sign) => warningSignLabel(t, sign)).join(
            ' · '
          )}
        </p>
        <p className="mt-1 text-muted-foreground">
          {t(
            'injuries.safety.disclaimer',
            'This records what you log. It does not diagnose, and it never says you are fit to train.'
          )}
        </p>
      </AlertDescription>
    </Alert>
  );
};

export default SafetyNote;
