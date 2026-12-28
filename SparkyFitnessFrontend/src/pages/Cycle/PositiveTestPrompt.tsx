import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import StartPregnancyDialog from './StartPregnancyDialog';
import TestDisclaimer from './TestDisclaimer';

export default function PositiveTestPrompt({
  testDay,
  onDismiss,
}: {
  testDay: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const [setupOpen, setSetupOpen] = useState(false);
  return (
    <div
      role="status"
      className="space-y-3 rounded-xl border-2 border-rose-500/60 p-3"
    >
      <p className="font-semibold">
        {t('cycle.tests.positiveTitle', 'Positive pregnancy test logged')}
      </p>
      <p className="text-sm">
        {t(
          'cycle.tests.positiveConfirm',
          'Confirm the result with your healthcare provider.'
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => setSetupOpen(true)}>
          {t('cycle.tests.startPregnancy', 'Start pregnancy tracking')}
        </Button>
        <Button type="button" variant="outline" onClick={onDismiss}>
          {t('cycle.tests.notNow', 'Not now')}
        </Button>
      </div>
      <TestDisclaimer />
      {setupOpen && (
        <StartPregnancyDialog
          testDay={testDay}
          onClose={() => setSetupOpen(false)}
        />
      )}
    </div>
  );
}
