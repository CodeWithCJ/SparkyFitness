import React, { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  editSeason,
  seasonGap,
  seasonProgramChoices,
  seasonStartRange,
  toggleTrainingDay,
  type SeasonBlock,
  type SeasonEdit,
  type SeasonFrame,
} from '@workspace/shared';
import BottomSheetPicker from '../BottomSheetPicker';
import CalendarSheet, { type CalendarSheetRef } from '../CalendarSheet';
import Button from '../ui/Button';
import { formatLocalizedNumber } from '../../localization';
import { formatDayLabel } from '../../utils/dayLabel';
import { dayList, seasonBlockName } from '../../utils/seasonPlanText';
import { WeekdayCircles } from './RaceFormParts';
import { programName } from './RunProgramCard';

interface Props {
  blocks: readonly SeasonBlock[];
  frame: SeasonFrame;
  onChange: (blocks: SeasonBlock[]) => void;
  /** Lets each block have its own lifting days. */
  lifting?: boolean;
}

/**
 * The blocks still to come, each open to change: its program, first day and
 * days, one more or one less. Free weeks show where they are.
 */
const SeasonBlocksEditor: React.FC<Props> = ({
  blocks,
  frame,
  onChange,
  lifting = false,
}) => {
  const { t } = useTranslation();
  const calendarRef = useRef<CalendarSheetRef>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [refused, setRefused] = useState(false);

  const apply = (edit: SeasonEdit) => {
    const after = editSeason(blocks, frame, edit);
    setRefused(after === null);
    if (!after) return;
    if (edit.type === 'remove') setOpen(null);
    if (edit.type === 'add' && open !== null && open >= edit.index) {
      setOpen(open + 1);
    }
    onChange(after);
  };

  const options = (type: 'program' | 'add', index: number) =>
    seasonProgramChoices(blocks, frame, type, index).map(
      ({ program, weeks }) => ({
        value: program.id,
        label: t('runPrograms.season.programOption', {
          name: programName(t, program.variantOf ?? program.id),
          days: formatLocalizedNumber(program.workoutsPerWeek),
          weeks: formatLocalizedNumber(weeks),
          defaultValue: '{{name}} · {{days}} days a week · {{weeks}} weeks',
        }),
      })
    );

  const addProgram = (index: number) => {
    const { from, weeks } = seasonGap(blocks, frame, index);
    // Without free weeks there is one place to add: before the race plan.
    if (weeks === 0 && index !== blocks.length - 1) return null;
    const choices = options('add', index);
    if (weeks === 0 && choices.length === 0) return null;
    const label = t('runPrograms.season.addProgram', {
      defaultValue: 'Add a program',
    });
    return (
      <View
        className="border border-border-subtle rounded-lg p-3 mb-3"
        testID={`season-gap-${index}`}
      >
        {weeks > 0 ? (
          <Text className="text-text-secondary text-sm">
            {t('runPrograms.season.gap', {
              start: formatDayLabel(from),
              count: weeks,
              formattedCount: formatLocalizedNumber(weeks),
              defaultValue:
                'Nothing planned from {{start}} · {{formattedCount}} weeks',
              defaultValue_one:
                'Nothing planned from {{start}} · {{formattedCount}} week',
              defaultValue_other:
                'Nothing planned from {{start}} · {{formattedCount}} weeks',
            })}
          </Text>
        ) : null}
        {choices.length > 0 ? (
          <BottomSheetPicker
            value=""
            options={choices}
            title={label}
            onSelect={(programId) => apply({ type: 'add', index, programId })}
            renderTrigger={({ onPress }) => (
              <Button
                variant="ghost"
                onPress={onPress}
                testID={`season-add-${index}`}
              >
                {label}
              </Button>
            )}
          />
        ) : null}
      </View>
    );
  };

  const range = open === null ? null : seasonStartRange(blocks, frame, open);

  return (
    <View testID="season-blocks-editor">
      {blocks.map((block, index) => {
        const name = seasonBlockName(
          t,
          { race_distance: frame.distance },
          block.programId
        );
        const isOpen = open === index;
        return (
          <React.Fragment key={index}>
            {addProgram(index)}
            <View className="mb-3" testID={`season-edit-${index}`}>
              <View className="flex-row items-start justify-between">
                <View className="flex-1 mr-2">
                  <Text className="text-text-primary text-sm font-semibold">
                    {name}
                  </Text>
                  <Text className="text-text-secondary text-xs mt-0.5">
                    {t('runPrograms.season.block', {
                      start: formatDayLabel(block.startDay),
                      end: formatDayLabel(block.endDay),
                      weeks: formatLocalizedNumber(block.weeks),
                      days: dayList(block.runDays),
                      defaultValue:
                        '{{start}} to {{end}} · {{weeks}} weeks · {{days}}',
                    })}
                  </Text>
                </View>
                <Button
                  variant="ghost"
                  onPress={() => {
                    setRefused(false);
                    setOpen(isOpen ? null : index);
                  }}
                  accessibilityLabel={
                    isOpen
                      ? t('runPrograms.season.closeBlock', {
                          name,
                          defaultValue: 'Close {{name}}',
                        })
                      : t('runPrograms.season.changeBlock', {
                          name,
                          defaultValue: 'Change {{name}}',
                        })
                  }
                  testID={`season-change-${index}`}
                >
                  {isOpen
                    ? t('common.done', { defaultValue: 'Done' })
                    : t('runPrograms.season.change', {
                        defaultValue: 'Change',
                      })}
                </Button>
              </View>
              {isOpen ? (
                <View className="mt-2">
                  {block.programId ? (
                    <BottomSheetPicker
                      value={block.programId}
                      options={options('program', index)}
                      placeholder={name}
                      title={t('runPrograms.season.program', {
                        defaultValue: 'Program',
                      })}
                      onSelect={(programId) =>
                        apply({ type: 'program', index, programId })
                      }
                    />
                  ) : null}
                  <Text className="text-text-primary text-sm mt-3 mb-2">
                    {t('runPrograms.season.firstDay', {
                      defaultValue: 'First day',
                    })}
                  </Text>
                  <Button
                    variant="outline"
                    onPress={() => calendarRef.current?.present()}
                    testID="season-first-day"
                  >
                    {formatDayLabel(block.startDay, 'long')}
                  </Button>
                  <Text className="text-text-primary text-sm mt-3 mb-2">
                    {t('runPrograms.season.runDays', {
                      defaultValue: 'Run days',
                    })}
                  </Text>
                  <WeekdayCircles
                    days={block.runDays}
                    onToggle={(day) =>
                      apply({
                        type: 'runDays',
                        index,
                        days: toggleTrainingDay(block.runDays, day),
                      })
                    }
                    testID="edit-run-day"
                    label={t('runPrograms.season.runDays', {
                      defaultValue: 'Run days',
                    })}
                  />
                  {lifting ? (
                    <>
                      <Text className="text-text-primary text-sm mt-3 mb-2">
                        {t('runPrograms.season.liftingDays', {
                          defaultValue: 'Lifting days',
                        })}
                      </Text>
                      <WeekdayCircles
                        days={block.liftingDays ?? []}
                        onToggle={(day) =>
                          apply({
                            type: 'liftingDays',
                            index,
                            days: toggleTrainingDay(
                              block.liftingDays ?? [],
                              day
                            ),
                          })
                        }
                        testID="edit-lifting-day"
                        label={t('runPrograms.season.liftingDays', {
                          defaultValue: 'Lifting days',
                        })}
                      />
                    </>
                  ) : null}
                  {refused ? (
                    <Text
                      className="text-text-primary text-sm mt-3"
                      accessibilityRole="alert"
                      testID="season-refused"
                    >
                      {t('runPrograms.season.doesNotFit', {
                        defaultValue:
                          'That does not fit. Every block needs at least two days to run, and enough weeks before the race.',
                      })}
                    </Text>
                  ) : null}
                  {block.programId ? (
                    <View className="mt-2">
                      <Button
                        variant="ghost"
                        onPress={() => apply({ type: 'remove', index })}
                        testID="season-remove-block"
                      >
                        {t('runPrograms.season.removeBlock', {
                          defaultValue: 'Remove this block',
                        })}
                      </Button>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          </React.Fragment>
        );
      })}
      {open !== null && range && blocks[open] ? (
        <CalendarSheet
          ref={calendarRef}
          selectedDate={blocks[open].startDay}
          minDate={range.first}
          maxDate={range.last}
          onSelectDate={(day) => apply({ type: 'start', index: open, day })}
        />
      ) : null}
    </View>
  );
};

export default SeasonBlocksEditor;
