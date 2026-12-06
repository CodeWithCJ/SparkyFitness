import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Cog, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  gymMachineTitle,
  type CreateGymMachineBody,
  type GymMachineResponse,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import {
  useCreateGymMachineMutation,
  useDeleteGymMachineMutation,
  useGymMachines,
  useUpdateGymMachineMutation,
} from '@/hooks/GymMachines/useGymMachines';
import { MachineFormDialog } from './MachineFormDialog';

const MachineCard: React.FC<{
  machine: GymMachineResponse;
  onEdit: () => void;
  onDelete: () => void;
  readOnly: boolean;
}> = ({ machine, onEdit, onDelete, readOnly }) => {
  const { t } = useTranslation();
  return (
    <Card data-testid="machine-card">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">
          <span className="break-words">{gymMachineTitle(machine)}</span>
        </CardTitle>
        {machine.brand && (
          <p className="text-sm text-muted-foreground">{machine.brand}</p>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {machine.notes && (
          <p className="whitespace-pre-line">{machine.notes}</p>
        )}
        <p className="text-muted-foreground">
          {t('machines.presetCount', {
            count: machine.preset_count,
            defaultValue: 'Used in {{count}} workout presets',
          })}
        </p>
        {!readOnly && (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={onEdit}>
              <Pencil className="mr-1 h-3.5 w-3.5" />
              {t('common.edit', 'Edit')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={onDelete}
              aria-label={t('common.delete', 'Delete')}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

/** The gym machines a person trains on (#3990), next to shoes and plates. */
export const MachinesSection: React.FC<{ canWrite: boolean }> = ({
  canWrite,
}) => {
  const { t } = useTranslation();
  const { data: machines, isLoading, isError } = useGymMachines();
  const createMachine = useCreateGymMachineMutation();
  const updateMachine = useUpdateGymMachineMutation();
  const deleteMachine = useDeleteGymMachineMutation();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<GymMachineResponse | null>(null);
  const [pendingDelete, setPendingDelete] = useState<GymMachineResponse | null>(
    null
  );

  const openAdd = () => {
    setEditing(null);
    setDialogOpen(true);
  };
  const handleSubmit = (data: CreateGymMachineBody) =>
    editing
      ? updateMachine.mutateAsync({ id: editing.id, data })
      : createMachine.mutateAsync(data);

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <Cog className="h-5 w-5" />
          {t('machines.title', 'Machines')}
        </h3>
        {canWrite && (
          <Button size="sm" variant="outline" onClick={openAdd}>
            <Plus className="mr-1 h-3.5 w-3.5" />
            {t('machines.addMachine', 'Add machine')}
          </Button>
        )}
      </div>
      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : isError ? (
        <p className="text-sm text-destructive">
          {t('machines.failedToLoad', 'Failed to load machines.')}
        </p>
      ) : (machines ?? []).length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          {t(
            'machines.empty',
            'No machines yet. Add the machines from your gym with their number and your settings, then pick one for an exercise in a workout preset.'
          )}
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(machines ?? []).map((machine) => (
            <MachineCard
              key={machine.id}
              machine={machine}
              readOnly={!canWrite}
              onEdit={() => {
                setEditing(machine);
                setDialogOpen(true);
              }}
              onDelete={() => setPendingDelete(machine)}
            />
          ))}
        </div>
      )}

      <MachineFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        machine={editing}
        onSubmit={handleSubmit}
        isSaving={createMachine.isPending || updateMachine.isPending}
      />
      <ConfirmationDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={t('machines.deleteTitle', 'Delete this machine?')}
        description={t(
          'machines.deleteDescription',
          'Workout presets that use this machine stay as they are; their exercises are just no longer linked to a machine.'
        )}
        variant="destructive"
        confirmLabel={t('common.delete', 'Delete')}
        onConfirm={() => {
          if (pendingDelete) deleteMachine.mutate(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </section>
  );
};
