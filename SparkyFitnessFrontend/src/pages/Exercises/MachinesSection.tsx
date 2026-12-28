import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ColumnDef } from '@tanstack/react-table';
import { Cog, Edit, MoreHorizontal, Trash2 } from 'lucide-react';
import { machineStackSpan, type GymMachineResponse } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/DataTable';
import type { DataTableFeatures } from '@/components/ui/dataTableFeatures';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import {
  useCreateGymMachineMutation,
  useDeleteGymMachineImageMutation,
  useDeleteGymMachineMutation,
  useGymMachines,
  useSetGymMachineImageMutation,
  useUpdateGymMachineMutation,
} from '@/hooks/GymMachines/useGymMachines';
import { resolveFoodImageSrc } from '@/utils/foodImages';
import {
  MachineFormDialog,
  type MachinePhotoChange,
} from './MachineFormDialog';

interface MachinesSectionProps {
  canWrite: boolean;
  /** The add/edit dialog is opened from the Equipment card header too. */
  dialogOpen: boolean;
  onDialogOpenChange: (open: boolean) => void;
  /** The machine being edited; null adds a new one. */
  editing: GymMachineResponse | null;
  onEdit: (machine: GymMachineResponse) => void;
}

/** Case-insensitive match on number, name, brand and settings. */
function matchesSearch(machine: GymMachineResponse, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [machine.label, machine.name, machine.brand, machine.notes].some(
    (value) => value?.toLowerCase().includes(needle)
  );
}

/**
 * The gym machines a person trains on (#3990), next to shoes and plates. A
 * gym can have dozens, so they use the searchable, paged DataTable the
 * exercise, food and preset libraries use rather than one card each.
 */
export const MachinesSection: React.FC<MachinesSectionProps> = ({
  canWrite,
  dialogOpen,
  onDialogOpenChange,
  editing,
  onEdit,
}) => {
  const { t, i18n } = useTranslation();
  const { data: machines, isLoading, isError } = useGymMachines();
  const createMachine = useCreateGymMachineMutation();
  const updateMachine = useUpdateGymMachineMutation();
  const deleteMachine = useDeleteGymMachineMutation();
  const setImage = useSetGymMachineImageMutation();
  const deleteImage = useDeleteGymMachineImageMutation();

  const [search, setSearch] = useState('');
  const [pendingDelete, setPendingDelete] = useState<GymMachineResponse | null>(
    null
  );

  const handleSubmit = async (
    data: Parameters<typeof createMachine.mutateAsync>[0],
    photo: MachinePhotoChange
  ) => {
    const saved = editing
      ? await updateMachine.mutateAsync({ id: editing.id, data })
      : await createMachine.mutateAsync(data);
    try {
      if (photo.kind === 'set') {
        await setImage.mutateAsync({ id: saved.id, file: photo.file });
      } else if (photo.kind === 'remove') {
        await deleteImage.mutateAsync(saved.id);
      }
    } catch {
      // The machine is saved and the mutation already showed the error; let
      // the dialog close, since saving again would add the machine twice.
    }
  };

  const filtered = useMemo(
    () => (machines ?? []).filter((machine) => matchesSearch(machine, search)),
    [machines, search]
  );

  const columns = useMemo<ColumnDef<DataTableFeatures, GymMachineResponse>[]>(
    () => [
      {
        id: 'photo',
        header: t('machines.photo', 'Photo'),
        enableSorting: false,
        cell: ({ row }) => {
          const src = resolveFoodImageSrc(row.original.image_url);
          return src ? (
            <img
              src={src}
              alt={t('machines.photoOf', 'Photo of {{name}}', {
                name: row.original.name,
              })}
              loading="lazy"
              className="h-10 w-10 rounded-md object-cover"
            />
          ) : null;
        },
        meta: { hideOnMobile: true },
      },
      {
        accessorKey: 'label',
        header: t('machines.label', 'Number'),
        cell: ({ row }) => (
          <span className="font-mono">{row.original.label ?? '–'}</span>
        ),
      },
      {
        accessorKey: 'name',
        header: t('machines.name', 'Name'),
        cell: ({ row }) => (
          <span className="font-semibold">{row.original.name}</span>
        ),
      },
      {
        accessorKey: 'brand',
        header: t('machines.brand', 'Brand'),
        cell: ({ row }) => row.original.brand ?? '–',
        meta: { hideOnMobile: true },
      },
      {
        id: 'weight_stack',
        header: t('machines.stack.title', 'Weight stack'),
        enableSorting: false,
        // The stack's span (#3990), so machines still missing one show.
        cell: ({ row }) => {
          const span = machineStackSpan(row.original.weight_stack);
          if (span == null) return '–';
          const format = new Intl.NumberFormat(i18n.language, {
            maximumFractionDigits: 3,
          });
          return t(
            'machines.stack.span',
            '{{lightest}}–{{heaviest}} {{unit}}',
            {
              lightest: format.format(span.lightest),
              heaviest: format.format(span.heaviest),
              unit:
                span.unit === 'kg'
                  ? t('machines.stack.unitKg', 'kg')
                  : t('machines.stack.unitLb', 'lb'),
            }
          );
        },
      },
      {
        accessorKey: 'notes',
        header: t('machines.notes', 'Settings & notes'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="whitespace-pre-line text-sm">
            {row.original.notes ?? '–'}
          </span>
        ),
        meta: { colSpan: 2 },
      },
      {
        accessorKey: 'preset_count',
        header: t('machines.presets', 'Presets'),
        cell: ({ row }) => row.original.preset_count,
        meta: { hideOnMobile: true },
      },
      ...(canWrite
        ? [
            {
              id: 'actions',
              header: t('common.actions', 'Actions'),
              cell: ({ row }) => (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" className="h-8 w-8 p-0">
                      <span className="sr-only">
                        {t('machines.openMenu', 'Open menu')}
                      </span>
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuLabel>
                      {t('common.actions', 'Actions')}
                    </DropdownMenuLabel>
                    <DropdownMenuItem onClick={() => onEdit(row.original)}>
                      <Edit className="mr-2 h-4 w-4" />
                      {t('common.edit', 'Edit')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => setPendingDelete(row.original)}
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      {t('common.delete', 'Delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ),
              enableSorting: false,
            } satisfies ColumnDef<DataTableFeatures, GymMachineResponse>,
          ]
        : []),
    ],
    [t, i18n.language, canWrite, onEdit]
  );

  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-lg font-semibold">
        <Cog className="h-5 w-5" />
        {t('machines.title', 'Machines')}
      </h3>
      {isError ? (
        <p className="text-sm text-destructive">
          {t('machines.failedToLoad', 'Failed to load machines.')}
        </p>
      ) : !isLoading && (machines ?? []).length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          {t(
            'machines.empty',
            'No machines yet. Add the machines from your gym with their number and your settings, then pick one for an exercise in a workout preset.'
          )}
        </p>
      ) : (
        <DataTable
          columns={columns}
          data={filtered}
          isLoading={isLoading}
          titleColumnId="name"
          getRowId={(machine) => machine.id}
          onRowDoubleClick={canWrite ? onEdit : undefined}
          searchPlaceholder={t('machines.search', 'Search machines...')}
          onSearchChange={setSearch}
        />
      )}

      <MachineFormDialog
        open={dialogOpen}
        onOpenChange={onDialogOpenChange}
        machine={editing}
        onSubmit={handleSubmit}
        isSaving={
          createMachine.isPending ||
          updateMachine.isPending ||
          setImage.isPending ||
          deleteImage.isPending
        }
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
