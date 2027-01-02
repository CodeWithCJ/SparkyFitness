import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MapPin, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import {
  GYM_EQUIPMENT,
  GYM_FEATURES,
  type GymResponse,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useDeleteGymMutation,
  useGyms,
  useSaveGymMutation,
} from '@/hooks/Gyms/useGyms';
import { gymEquipmentLabel, gymFeatureLabel } from '@/utils/gyms';
import { GymFormDialog } from './GymFormDialog';

/** The places a person trains and what each one has. */
export const GymsSection: React.FC<{ canWrite: boolean }> = ({ canWrite }) => {
  const { t } = useTranslation();
  const { data: gyms, isLoading } = useGyms();
  const save = useSaveGymMutation();
  const remove = useDeleteGymMutation();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<GymResponse | null>(null);
  const [pendingDelete, setPendingDelete] = useState<GymResponse | null>(null);

  const openDialog = (gym: GymResponse | null) => {
    setEditing(gym);
    setDialogOpen(true);
  };

  const summary = (gym: GymResponse) => {
    const items = [
      ...GYM_EQUIPMENT.filter((item) => gym.equipment.includes(item)).map(
        (item) => gymEquipmentLabel(t, item)
      ),
      ...GYM_FEATURES.filter((item) => gym.features.includes(item)).map(
        (item) => gymFeatureLabel(t, item)
      ),
    ];
    return items.length > 0
      ? items.join(' · ')
      : t('gyms.startingSets.bodyweight', 'Bodyweight only');
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <MapPin className="h-5 w-5" />
          {t('gyms.title', 'Gyms')}
        </h3>
        {canWrite && (
          <Button size="sm" variant="outline" onClick={() => openDialog(null)}>
            <Plus className="mr-1 h-3.5 w-3.5" />
            {t('gyms.addGym', 'Add gym')}
          </Button>
        )}
      </div>

      {isLoading ? (
        <Skeleton className="h-16" />
      ) : (gyms ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t(
            'gyms.empty',
            'No gyms yet. Add the places you train to see which exercises fit each one.'
          )}
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {(gyms ?? []).map((gym) => (
            <li key={gym.id} className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-medium">
                  <span className="truncate">{gym.name}</span>
                  {gym.is_default && (
                    <Star
                      className="h-4 w-4 shrink-0 fill-current"
                      aria-label={t('gyms.useAsDefault', 'Default gym')}
                    />
                  )}
                </div>
                <p className="text-sm text-muted-foreground">{summary(gym)}</p>
              </div>
              {canWrite && (
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => openDialog(gym)}
                    aria-label={t('gyms.editNamed', 'Edit {{name}}', {
                      name: gym.name,
                    })}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setPendingDelete(gym)}
                    aria-label={t('gyms.deleteNamed', 'Delete {{name}}', {
                      name: gym.name,
                    })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <GymFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        gym={editing}
        onSubmit={(data) =>
          editing
            ? save.mutateAsync({
                id: editing.id,
                // is_default is only ever sent as true.
                data: {
                  ...data,
                  is_default: data.is_default ? (true as const) : undefined,
                },
              })
            : save.mutateAsync({ data })
        }
        isSaving={save.isPending}
      />
      <ConfirmationDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={t('gyms.deleteTitle', 'Delete this gym?')}
        description={t(
          'gyms.deleteDescription',
          'Past workouts and machines are kept; they will no longer be linked to this gym.'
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
