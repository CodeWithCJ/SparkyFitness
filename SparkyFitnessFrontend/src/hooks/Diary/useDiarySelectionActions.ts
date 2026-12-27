import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MoveDiaryEntriesBody } from '@workspace/shared';
import {
  deleteDiaryEntries,
  moveDiaryEntries,
} from '@/api/Diary/foodEntryService';
import { useMealCopy } from '@/hooks/Diary/useMealCopy';
import { useFoodEntryInvalidation } from '@/hooks/useInvalidateKeys';
import { toast } from '@/hooks/use-toast';
import type { CopyTimeChoice } from '@/pages/Diary/CopyTimeToggle';
type SelectedRow = { id: string; meal: boolean; typeId: string };
export type DiarySelection = {
  rows: Map<string, SelectedRow> | null;
  busy: boolean;
};

export function rowKey(id: string, meal: boolean) {
  return meal ? `meal:${id}` : `food:${id}`;
}

export type SelectionProps = {
  rows: Map<string, SelectedRow>;
  sourceDate: string;
  timeChoice: CopyTimeChoice;
  busy: boolean;
  update: (value: DiarySelection) => void;
};

export function useDiarySelectionActions({
  rows,
  sourceDate,
  timeChoice,
  busy,
  update,
}: SelectionProps) {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();
  const [action, setAction] = useState<'move' | 'copy' | 'delete' | null>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const selected = [...rows.values()];
  const ids = {
    foodEntryIds: selected.filter((row) => !row.meal).map((row) => row.id),
    loggedMealIds: selected.filter((row) => row.meal).map((row) => row.id),
  };
  const copy = useMealCopy(
    (input: MoveDiaryEntriesBody & { useCurrentTime: boolean }) => ({
      kind: 'entries',
      ...input,
    })
  );
  const finish = (remaining: Map<string, SelectedRow> | null) => {
    if (active.current) update({ rows: remaining, busy: false });
  };
  const submit = async (
    targetDate: string,
    targetMealTypeId: string,
    now: boolean
  ) => {
    if (busy || !rows.size) return;
    setAction(null);
    update({ rows, busy: true });
    const selection = { sourceDate, targetDate, targetMealTypeId, ...ids };
    if (action === 'copy') {
      copy.mutate(
        { ...selection, useCurrentTime: now || timeChoice.enabled },
        {
          onSettled: (result) => finish(result ? null : rows),
        }
      );
      return;
    }
    try {
      await moveDiaryEntries(selection);
      if (active.current)
        toast({ title: t('diarySelection.moved', 'Entries moved') });
      finish(null);
    } catch {
      finish(rows);
    } finally {
      invalidate();
    }
  };

  const remove = async () => {
    if (busy || !rows.size) return;
    setAction(null);
    update({ rows, busy: true });
    try {
      await deleteDiaryEntries({ sourceDate, ...ids });
      finish(null);
    } catch {
      finish(rows);
    } finally {
      invalidate();
    }
  };
  return {
    action,
    setAction,
    selected,
    submit,
    remove,
    cancel: () => finish(null),
    dialog: copy.dialog,
  };
}
