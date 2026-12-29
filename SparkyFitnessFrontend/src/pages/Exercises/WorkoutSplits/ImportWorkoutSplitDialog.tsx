import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ImportWorkoutSplitRequest,
  WorkoutSplit,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import PlanTrainingDays from '../PlanTrainingDays';
import RunnerProgramOptions from './RunnerProgramOptions';
import {
  runnerPhaseTexts,
  sessionName,
  splitName,
  venueLabel,
} from '@/utils/workoutSplits';

interface ImportWorkoutSplitDialogProps {
  /** The split being added; the dialog is closed when null. */
  split: WorkoutSplit | null;
  /** For a runner's program: how the switch starts. */
  newToLifting?: boolean;
  busy: boolean;
  onCancel: () => void;
  onImport: (split: WorkoutSplit, body: ImportWorkoutSplitRequest) => void;
}

/** Asks for the plan's name and the medical disclaimer before adding a split. */
const ImportWorkoutSplitDialog = ({
  split,
  newToLifting,
  busy,
  onCancel,
  onImport,
}: ImportWorkoutSplitDialogProps) => (
  <Dialog open={split !== null} onOpenChange={(open) => !open && onCancel()}>
    <DialogContent className="max-h-[90vh] overflow-y-auto">
      {split ? (
        // Keyed so the form starts fresh (name, switch, tick) for each split.
        <ImportForm
          key={split.id}
          split={split}
          newToLifting={newToLifting}
          busy={busy}
          onCancel={onCancel}
          onImport={onImport}
        />
      ) : null}
    </DialogContent>
  </Dialog>
);

interface ImportFormProps extends Omit<ImportWorkoutSplitDialogProps, 'split'> {
  split: WorkoutSplit;
}

const ImportForm = ({
  split,
  newToLifting: startsNew = true,
  busy,
  onCancel,
  onImport,
}: ImportFormProps) => {
  const { t } = useTranslation();
  const forRunners = split.goal === 'running';
  const defaultName = splitName(t, split.id);
  // The same program comes in a home, garage and gym version, so the plan
  // name says which one.
  const [planName, setPlanName] = useState(
    `${defaultName} (${venueLabel(t, split.venue)})`
  );
  const [activate, setActivate] = useState(true);
  const [trainingDays, setTrainingDays] = useState<number[] | null>(null);
  const [newToLifting, setNewToLifting] = useState(startsNew);
  const [accepted, setAccepted] = useState(false);
  const trimmedName = planName.trim();

  const submit = () => {
    const sessionNames = Object.fromEntries(
      split.sessions.map((session) => [session.id, sessionName(t, session.id)])
    );
    onImport(split, {
      planName: trimmedName,
      sessionNames,
      activate,
      ...(forRunners
        ? {
            // Left out until picked, so the server suggests them.
            ...(trainingDays ? { trainingDays } : {}),
            runner: { newToLifting, phases: runnerPhaseTexts(t) },
          }
        : { trainingDays: trainingDays ?? [] }),
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {t('workoutSplits.import.title', 'Add {{name}}', {
            name: defaultName,
          })}
        </DialogTitle>
        <DialogDescription>
          {forRunners
            ? t(
                'workoutSplits.runner.message',
                'This adds its exercises to your library and a dated plan for each part below, with its own presets. You set your starting weights as you log your first workout.'
              )
            : t(
                'workoutSplits.import.message',
                'This adds its exercises to your library, a preset for each session and a plan that runs them in order. You set your starting weights as you log your first workout.'
              )}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="workout-split-plan-name">
            {t('workoutSplits.import.planName', 'Plan name')}
          </Label>
          <Input
            id="workout-split-plan-name"
            value={planName}
            maxLength={120}
            onChange={(event) => setPlanName(event.target.value)}
          />
        </div>
        {forRunners ? (
          <RunnerProgramOptions
            days={trainingDays}
            onDays={setTrainingDays}
            newToLifting={newToLifting}
            onNewToLifting={setNewToLifting}
          />
        ) : (
          <PlanTrainingDays
            days={trainingDays ?? []}
            onChange={setTrainingDays}
          />
        )}
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="workout-split-activate">
            {t('workoutSplits.import.activate', 'Make it my active plan')}
          </Label>
          <Switch
            id="workout-split-activate"
            checked={activate}
            onCheckedChange={setActivate}
          />
        </div>
        <div className="flex items-start gap-2">
          <Checkbox
            id="workout-split-disclaimer"
            checked={accepted}
            onCheckedChange={(checked) => setAccepted(checked === true)}
          />
          <Label
            htmlFor="workout-split-disclaimer"
            className="text-sm font-normal leading-snug"
          >
            {t(
              'workoutSplits.import.disclaimer',
              'I understand that I should check with a doctor or healthcare professional before starting a new workout program, especially with a medical condition or an injury. A program does not replace medical advice, and I am responsible for my own health.'
            )}
          </Label>
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button
          type="button"
          disabled={busy || !accepted || trimmedName === ''}
          onClick={submit}
        >
          {busy
            ? t('workoutSplits.import.adding', 'Adding...')
            : t('workoutSplits.import.add', 'Add program')}
        </Button>
      </DialogFooter>
    </>
  );
};

export default ImportWorkoutSplitDialog;
