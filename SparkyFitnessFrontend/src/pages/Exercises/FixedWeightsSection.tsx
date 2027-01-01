import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dumbbell, Pencil, Trash2 } from 'lucide-react';
import {
  splitGymMachines,
  type CreateGymMachineBody,
  type GymMachineResponse,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import {
  useCreateGymMachineMutation,
  useDeleteGymMachineMutation,
  useGymMachines,
  useUpdateGymMachineMutation,
} from '@/hooks/GymMachines/useGymMachines';
import { FixedWeightFormDialog } from './FixedWeightFormDialog';
import { stackSpanText } from './stackSpanText';

interface FixedWeightsSectionProps {
  canWrite: boolean;
  /** The add/edit dialog is opened from the Equipment card header too. */
  dialogOpen: boolean;
  onDialogOpenChange: (open: boolean) => void;
  /** The set being edited; null adds a new one. */
  editing: GymMachineResponse | null;
  onEdit: (item: GymMachineResponse) => void;
}

/**
 * The dumbbells, kettlebells and fixed barbells a gym has, as named sets.
 * They are gym machines of another kind, so presets pick them the same way.
 * A gym has a handful, so a plain list is enough.
 */
export const FixedWeightsSection: React.FC<FixedWeightsSectionProps> = ({
  canWrite,
  dialogOpen,
  onDialogOpenChange,
  editing,
  onEdit,
}) => {
  const { t, i18n } = useTranslation();
  const { data, isLoading, isError } = useGymMachines();
  const items = useMemo(
    () => splitGymMachines(data ?? []).fixedWeights,
    [data]
  );
  const create = useCreateGymMachineMutation('fixed_weight');
  const update = useUpdateGymMachineMutation('fixed_weight');
  const remove = useDeleteGymMachineMutation('fixed_weight');
  const [pendingDelete, setPendingDelete] = useState<GymMachineResponse | null>(
    null
  );

  const handleSubmit = (body: CreateGymMachineBody) =>
    editing
      ? update.mutateAsync({ id: editing.id, data: body })
      : create.mutateAsync({ ...body, kind: 'fixed_weight' });

  return (
    <section className="space-y-3">
      <div>
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <Dumbbell className="h-5 w-5" />
          {t('fixedWeights.title', 'Fixed weights')}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t(
            'fixedWeights.description',
            'Dumbbells, kettlebells and barbells whose weight never changes. Bars you load with plates belong under Plates & bars.'
          )}
        </p>
      </div>
      {isError ? (
        <p className="text-sm text-destructive">
          {t('fixedWeights.failedToLoad', 'Failed to load fixed weights.')}
        </p>
      ) : isLoading ? null : items.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          {t(
            'fixedWeights.empty',
            'No fixed weights yet. Add a set with the weights it has, then pick it for an exercise in a workout preset.'
          )}
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-2 px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate font-semibold">{item.name}</p>
                <p className="text-sm text-muted-foreground">
                  {stackSpanText(t, i18n.language, item.weight_stack)}
                </p>
              </div>
              {canWrite && (
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('fixedWeights.editNamed', 'Edit {{name}}', {
                      name: item.name,
                    })}
                    onClick={() => onEdit(item)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t(
                      'fixedWeights.deleteNamed',
                      'Delete {{name}}',
                      { name: item.name }
                    )}
                    onClick={() => setPendingDelete(item)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <FixedWeightFormDialog
        open={dialogOpen}
        onOpenChange={onDialogOpenChange}
        item={editing}
        onSubmit={handleSubmit}
        isSaving={create.isPending || update.isPending}
      />
      <ConfirmationDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={t('fixedWeights.deleteTitle', 'Delete these fixed weights?')}
        description={t(
          'fixedWeights.deleteDescription',
          'Workout presets that use them stay as they are; their exercises just no longer have equipment picked.'
        )}
        variant="destructive"
        confirmLabel={t('common.delete', 'Delete')}
        onConfirm={() => {
          if (pendingDelete) remove.mutate(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </section>
  );
};
