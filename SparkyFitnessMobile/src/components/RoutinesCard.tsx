import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import type { RoutineItem } from '@workspace/shared';
import Icon from './Icon';
import { useRoutinesForDay, useSetRoutineDone } from '../hooks/useRoutines';
import { useMobileFeatures } from '../hooks/useMobileFeatures';

interface RoutinesCardProps {
  selectedDate: string;
  /** `card` is the Dashboard card, `section` the Diary section. */
  variant?: 'card' | 'section';
  /** Given, a card with no routines yet explains how to add one. */
  onSetUp?: () => void;
  /** Given, a card with routines links to where they are edited. */
  onEdit?: () => void;
}

interface RoutineRowProps {
  routine: RoutineItem;
  disabled: boolean;
  onToggle: () => void;
  notesOpen: boolean;
  onToggleNotes: () => void;
}

const RoutineRow: React.FC<RoutineRowProps> = ({
  routine,
  disabled,
  onToggle,
  notesOpen,
  onToggleNotes,
}) => {
  const { t } = useTranslation();
  const [accentPrimary] = useCSSVariable(['--color-accent-primary']) as [
    string,
  ];
  const done = routine.done === true;
  const label = routine.display_name?.trim() || routine.name;
  const notes = routine.notes?.trim();
  return (
    <View className="py-2" testID={`routine-row-${routine.id}`}>
      <View className="flex-row items-center">
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: done, disabled }}
          accessibilityLabel={t('routines.toggleA11y', {
            defaultValue: '{{name}}, {{state}}',
            name: label,
            state: done
              ? t('routines.stateDone', { defaultValue: 'done' })
              : t('routines.stateNotDone', { defaultValue: 'not done' }),
          })}
          disabled={disabled}
          onPress={onToggle}
          hitSlop={8}
          testID={`routine-checkbox-${routine.id}`}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
          className={`h-6 w-6 rounded-md border-2 items-center justify-center mr-3 ${
            done ? 'bg-accent-primary border-accent-primary' : 'border-border'
          }`}
        >
          {done ? <Icon name="checkmark" size={16} color="#ffffff" /> : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          disabled={disabled}
          onPress={onToggle}
          className="flex-1"
        >
          <Text
            className={`text-base ${
              done
                ? 'text-text-muted line-through'
                : 'text-text-primary font-medium'
            }`}
          >
            {label}
          </Text>
        </Pressable>
        {routine.streak > 0 ? (
          <Text
            className="text-xs text-text-secondary ml-2"
            testID={`routine-streak-${routine.id}`}
            style={{ color: accentPrimary }}
          >
            {t('routines.streak', {
              count: routine.streak,
              defaultValue: '🔥 {{count}} days',
              defaultValue_one: '🔥 {{count}} day',
              defaultValue_other: '🔥 {{count}} days',
            })}
          </Text>
        ) : null}
      </View>
      {notes ? (
        <>
          <Pressable
            accessibilityRole="button"
            onPress={onToggleNotes}
            className="ml-9 mt-1"
          >
            <Text className="text-xs text-text-secondary">
              {notesOpen
                ? t('routines.hideNotes', { defaultValue: 'Hide notes' })
                : t('routines.showNotes', { defaultValue: 'Show notes' })}
            </Text>
          </Pressable>
          {notesOpen ? (
            <Text className="text-sm text-text-secondary ml-9 mt-1">
              {notes}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
};

/**
 * The day's routines: due ones grouped by routine group (ungrouped last), each
 * with a checkbox and streak. Not-due routines sit behind a toggle so a person
 * can still tick one off. Hidden while the Routines feature is off; with no
 * routines it shows only the setup note, and only when given `onSetUp`.
 */
const NO_ROUTINES: readonly RoutineItem[] = [];

const RoutinesCard: React.FC<RoutinesCardProps> = ({
  selectedDate,
  variant = 'card',
  onSetUp,
  onEdit,
}) => {
  const { isEnabled } = useMobileFeatures();
  const featureOn = isEnabled('routines');
  const { data } = useRoutinesForDay(selectedDate, featureOn);
  const { mutate: setRoutineDone, isPending } = useSetRoutineDone();

  return (
    <RoutinesCardView
      routines={featureOn ? (data?.routines ?? NO_ROUTINES) : NO_ROUTINES}
      variant={variant}
      isPending={isPending}
      onSetUp={featureOn && data ? onSetUp : undefined}
      onEdit={onEdit}
      onToggle={(routine) =>
        setRoutineDone({
          routineId: routine.id,
          date: selectedDate,
          done: routine.done !== true,
        })
      }
    />
  );
};

export function RoutinesCardView({
  routines,
  variant = 'card',
  isPending = false,
  onToggle,
  onSetUp,
  onEdit,
}: {
  routines: readonly RoutineItem[];
  variant?: RoutinesCardProps['variant'];
  isPending?: boolean;
  onToggle?: (routine: RoutineItem) => void;
  onSetUp?: () => void;
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  const textSecondary = useCSSVariable('--color-text-secondary') as string;
  const [showNotDue, setShowNotDue] = useState(false);
  const [openNotes, setOpenNotes] = useState<ReadonlySet<string>>(new Set());

  const due = useMemo(
    () => routines.filter((routine) => routine.due),
    [routines]
  );
  const notDue = useMemo(
    () => routines.filter((routine) => !routine.due),
    [routines]
  );

  if (routines.length === 0) {
    if (!onSetUp) return null;
    return (
      <View
        testID="routines-setup-card"
        className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
      >
        <Text className="text-md font-bold text-text-secondary">
          {t('routines.title', { defaultValue: 'Routines' })}
        </Text>
        <Text className="text-sm text-text-muted mt-2">
          {t('routines.none', {
            defaultValue:
              'No routines yet. Routines are Yes / No custom measurements.',
          })}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={onSetUp}
          testID="routines-setup-action"
          className="py-1 mt-1"
        >
          <Text className="text-sm font-semibold text-accent-primary">
            {t('routines.setupAction', { defaultValue: 'Add a routine' })}
          </Text>
        </Pressable>
      </View>
    );
  }

  const groupOf = (routine: RoutineItem): string =>
    routine.routine_group?.trim() ?? '';
  const groupNames = (list: readonly RoutineItem[]): string[] => {
    const names = new Set(list.map(groupOf));
    return [...names].sort((a, b) => {
      if (a === '') return 1;
      if (b === '') return -1;
      return a.localeCompare(b);
    });
  };

  const toggleNotes = (id: string) => {
    setOpenNotes((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderGroup = (name: string, list: readonly RoutineItem[]) => (
    <View key={`group-${name || 'ungrouped'}`} className="mt-2">
      {name ? (
        <Text className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-1">
          {name}
        </Text>
      ) : null}
      {list.map((routine) => (
        <RoutineRow
          key={routine.id}
          routine={routine}
          disabled={isPending}
          onToggle={() => onToggle?.(routine)}
          notesOpen={openNotes.has(routine.id)}
          onToggleNotes={() => toggleNotes(routine.id)}
        />
      ))}
    </View>
  );

  const renderGrouped = (list: readonly RoutineItem[]) =>
    groupNames(list).map((name) =>
      renderGroup(
        name,
        list.filter((routine) => groupOf(routine) === name)
      )
    );

  return (
    <View
      testID={variant === 'card' ? 'routines-card' : 'routines-section'}
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
    >
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center gap-2">
          <Text className="text-md font-bold text-text-secondary">
            {t('routines.title', { defaultValue: 'Routines' })}
          </Text>
          {onEdit ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('routines.editLink', {
                defaultValue: 'Edit in Custom Measurements',
              })}
              onPress={onEdit}
              hitSlop={12}
              testID="routines-edit-action"
            >
              <Icon name="pencil" size={16} color={textSecondary} />
            </Pressable>
          ) : null}
        </View>
        <Text className="text-xs text-text-muted">
          {t('routines.doneCount', {
            defaultValue: '{{done}} of {{total}} done',
            done: due.filter((routine) => routine.done === true).length,
            total: due.length,
          })}
        </Text>
      </View>
      {due.length === 0 ? (
        <Text className="text-sm text-text-muted mt-2">
          {t('routines.nothingDue', {
            defaultValue: 'Nothing due today.',
          })}
        </Text>
      ) : (
        renderGrouped(due)
      )}
      {notDue.length > 0 ? (
        <View className="mt-2">
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowNotDue((value) => !value)}
            testID="routines-not-due-toggle"
            className="py-1"
          >
            <Text className="text-sm text-text-secondary">
              {showNotDue
                ? t('routines.hideNotDue', {
                    defaultValue: 'Hide not due today ({{count}})',
                    defaultValue_one: 'Hide not due today ({{count}})',
                    defaultValue_other: 'Hide not due today ({{count}})',
                    count: notDue.length,
                  })
                : t('routines.showNotDue', {
                    defaultValue: 'Not due today ({{count}})',
                    defaultValue_one: 'Not due today ({{count}})',
                    defaultValue_other: 'Not due today ({{count}})',
                    count: notDue.length,
                  })}
            </Text>
          </Pressable>
          {showNotDue ? renderGrouped(notDue) : null}
        </View>
      ) : null}
    </View>
  );
}

export default RoutinesCard;
