import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import type { PresetExerciseMachine } from '@workspace/shared';
import MachineSettingsModal from '../components/MachineSettingsModal';
import { useGymMachineMutations } from './useGymMachines';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import { addLog } from '../services/LogService';

/**
 * The dialog and its save. Mounted only while a machine is being edited, so
 * the screens that offer the edit need no query client until it is used.
 */
function MachineSettingsEditor({
  machine,
  onClose,
}: {
  machine: PresetExerciseMachine;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { updateMutation } = useGymMachineMutations();
  const updateMachineInConfigs = useActiveWorkoutStore(
    (state) => state.updateMachineInConfigs
  );

  const handleSubmit = (notes: string) => {
    const trimmed = notes.trim();
    updateMutation.mutate(
      { id: machine.id, data: { notes: trimmed === '' ? null : trimmed } },
      {
        onSuccess: (saved) => {
          updateMachineInConfigs(machine.id, { notes: saved.notes });
          onClose();
        },
        onError: (error) => {
          addLog('Failed to save machine settings', 'ERROR', [String(error)]);
          Toast.show({
            type: 'error',
            text1: t('machines.settingsSaveFailed', {
              defaultValue: 'Could not save the settings',
            }),
            text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
          });
        },
      }
    );
  };

  return (
    <MachineSettingsModal
      visible
      machineName={machine.name}
      initialNotes={machine.notes ?? ''}
      saving={updateMutation.isPending}
      onCancel={onClose}
      onSubmit={handleSubmit}
    />
  );
}

/**
 * Edit a machine's settings from inside a workout (#3990).
 *
 * The settings belong to the machine, so the change is saved there (every
 * preset that uses it shows it) and the copy this workout carries is updated
 * too, so each exercise on that machine shows the new text at once. Needs a
 * connection: nothing is changed on the phone when the save fails.
 */
export function useMachineSettingsEditor(): {
  openEditor: (machine: PresetExerciseMachine) => void;
  modal: React.ReactElement | null;
} {
  const [machine, setMachine] = useState<PresetExerciseMachine | null>(null);

  const modal = machine ? (
    <MachineSettingsEditor machine={machine} onClose={() => setMachine(null)} />
  ) : null;

  return { openEditor: setMachine, modal };
}
