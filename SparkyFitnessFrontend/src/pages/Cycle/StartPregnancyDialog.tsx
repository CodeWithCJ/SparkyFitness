import { useTranslation } from 'react-i18next';
import { pregnancyPrefillFromTest } from '@workspace/shared';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  useCycleOverview,
  useFertilityQuery,
  useUpsertCycleSettingsMutation,
} from '@/hooks/useCycle';
import PregnancySetup from './pregnancy/PregnancySetup';
import TestDisclaimer from './TestDisclaimer';

/**
 * The pregnancy setup form, prefilled from the cycle a positive test was taken
 * in. Nothing changes until the form is saved.
 */
export default function StartPregnancyDialog({
  testDay,
  onClose,
}: {
  testDay: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fertility = useFertilityQuery(testDay);
  const overview = useCycleOverview(testDay);
  const upsertSettings = useUpsertCycleSettingsMutation();

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="sr-only">
            {t('pregnancy.setup.title', 'Start pregnancy tracking')}
          </DialogTitle>
        </DialogHeader>
        {fertility.isLoading || overview.isLoading ? (
          <div className="h-64 animate-pulse rounded-2xl bg-muted/40" />
        ) : (
          <PregnancySetup
            initial={pregnancyPrefillFromTest({
              testDay,
              ovulationDay: fertility.data?.ovulationEstimate?.date,
              cycleStart: overview.data?.currentCycleStart,
            })}
            onStarted={() => {
              upsertSettings.mutate({ mode: 'pregnant' });
              onClose();
            }}
          />
        )}
        <TestDisclaimer />
      </DialogContent>
    </Dialog>
  );
}
