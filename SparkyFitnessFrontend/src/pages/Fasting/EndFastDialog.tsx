import React from 'react';
import { useOnChange } from '@/hooks/useOnChange';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { DateTimeInput } from '@/components/ui/TimeInput';
import type { FastingOutcomeFields } from '@workspace/shared';
import {
  emptyFastOutcomeForm,
  fastOutcomePayload,
  isFastOutcomeFormEmpty,
  type FastOutcomeForm,
} from '@workspace/shared';
import { FastOutcomeFields } from './FastOutcomeFields';

import { Trans, useTranslation } from 'react-i18next';
interface EndFastDialogProps {
  isOpen: boolean;
  onClose: () => void;
  // onEnd may receive optional weight, mood, and custom start/end Date values
  onEnd: (
    startTime: Date,
    endTime: Date,
    weight?: number,
    mood?: { value: number; notes: string },
    outcome?: FastingOutcomeFields
  ) => void | Promise<void>;
  durationFormatted: string;
  initialStartISO?: string | null;
  initialEndISO?: string | null;
}

const EndFastDialog: React.FC<EndFastDialogProps> = ({
  isOpen,
  onClose,
  onEnd,
  durationFormatted,
  initialStartISO = null,
  initialEndISO = null,
}) => {
  const { t } = useTranslation();
  const formatForLocalInput = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const [startLocal, setStartLocal] = React.useState<string>(() => {
    if (initialStartISO) {
      const d = new Date(initialStartISO);
      return formatForLocalInput(d);
    }
    return '';
  });
  const [endLocal, setEndLocal] = React.useState<string>(() => {
    if (initialEndISO) {
      const d = new Date(initialEndISO);
      return formatForLocalInput(d);
    }
    return '';
  });

  const [outcomeForm, setOutcomeForm] =
    React.useState<FastOutcomeForm>(emptyFastOutcomeForm);

  // A new attempt (the dialog opening, or another fast) starts with no answers;
  // a failed submit keeps them, because the dialog stays open for the retry.
  // Which attempt a pending submit belongs to, so an older one finishing late
  // cannot clear or close a newer one.
  const attemptRef = React.useRef(0);
  const submittingRef = React.useRef(false);
  const startNewAttempt = () => {
    attemptRef.current += 1;
    if (isOpen) setOutcomeForm(emptyFastOutcomeForm);
  };
  useOnChange([isOpen], startNewAttempt);
  // Another fast is a new attempt too, but not while a submit is pending: then
  // the change is the ended fast leaving the current-fast query (for nothing, or
  // for the eating window that follows it) and must not stop it closing.
  useOnChange([initialStartISO], () => {
    if (initialStartISO && !submittingRef.current) startNewAttempt();
  });

  // Sync local inputs when props change (dialog may mount before activeFast is available)
  useOnChange([initialStartISO, initialEndISO, isOpen], () => {
    try {
      if (initialStartISO)
        setStartLocal(formatForLocalInput(new Date(initialStartISO)));
      if (initialEndISO)
        setEndLocal(formatForLocalInput(new Date(initialEndISO)));
    } catch (e) {
      // ignore
    }
  });

  const handleConfirm = async () => {
    // Convert local datetime-local value back to a Date object in user's local timezone
    const start = startLocal ? new Date(startLocal) : new Date();
    const end = endLocal ? new Date(endLocal) : new Date();
    // Nothing answered sends nothing, so a plain end behaves exactly as before.
    const attempt = attemptRef.current;
    submittingRef.current = true;
    try {
      await onEnd(
        start,
        end,
        undefined,
        undefined,
        isFastOutcomeFormEmpty(outcomeForm)
          ? undefined
          : fastOutcomePayload(outcomeForm)
      );
    } catch {
      // The failure is reported by the mutation; keep the answers for a retry.
      return;
    } finally {
      submittingRef.current = false;
    }
    if (attempt !== attemptRef.current) return;
    setOutcomeForm(emptyFastOutcomeForm);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t('fasting.endFastDialog.fastCompleted', 'Fast Completed! 🎉')}
          </DialogTitle>
          <DialogDescription>
            <Trans
              i18nKey="fasting.endFastDialog.youFastedFor2"
              defaults={'You fasted for <span>{{durationFormatted}}</span>.'}
              values={{ durationFormatted }}
              components={{ span: <span className="font-bold text-primary" /> }}
            />
          </DialogDescription>
        </DialogHeader>

        <div className="py-4 space-y-4">
          <p className="text-muted-foreground text-center">
            {t(
              'fasting.endFastDialog.greatJobYouCanEdit',
              'Great job! You can edit the start/end times below if you missed pressing the buttons.'
            )}
          </p>
          <div className="grid grid-cols-1 gap-2">
            <label id="end-fast-start-label" className="text-sm">
              {t('fasting.endFastDialog.startTime', 'Start Time')}
            </label>
            <DateTimeInput
              aria-labelledby="end-fast-start-label"
              value={startLocal}
              onChange={setStartLocal}
            />
            <label id="end-fast-end-label" className="text-sm">
              {t('fasting.endFastDialog.endTime', 'End Time')}
            </label>
            <DateTimeInput
              aria-labelledby="end-fast-end-label"
              value={endLocal}
              onChange={setEndLocal}
            />
          </div>
          <FastOutcomeFields value={outcomeForm} onChange={setOutcomeForm} />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button onClick={handleConfirm}>
            {t('fasting.endFastDialog.endFast', 'End Fast')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default EndFastDialog;
