import { Fragment, useId, useState } from 'react';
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
import WeekdayPicker from '@/components/WeekdayPicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { formatDayLabel, programName } from '@/utils/runPrograms';
import { dayList, raceDistanceLabel } from './seasonText';

interface SeasonBlocksEditorProps {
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
const SeasonBlocksEditor = ({
  blocks,
  frame,
  onChange,
  lifting = false,
}: SeasonBlocksEditorProps) => {
  const { t } = useTranslation();
  const locale = t('i18n.locale', 'en-US');
  const id = useId();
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
      ({ program, weeks }) => (
        <SelectItem key={program.id} value={program.id}>
          {t(
            'trainingPrograms.season.programOption',
            '{{name}} · {{days}} days a week · {{weeks}} weeks',
            {
              name: programName(t, program.variantOf ?? program.id),
              days: program.workoutsPerWeek,
              weeks,
            }
          )}
        </SelectItem>
      )
    );

  const addProgram = (index: number) => {
    const { from, weeks } = seasonGap(blocks, frame, index);
    // Without free weeks there is one place to add: before the race plan.
    if (weeks === 0 && index !== blocks.length - 1) return null;
    const choices = options('add', index);
    if (weeks === 0 && choices.length === 0) return null;
    const label = t('trainingPrograms.season.addProgram', 'Add a program');
    return (
      <li
        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed p-3 text-sm"
        data-testid={`season-gap-${index}`}
      >
        {weeks > 0 ? (
          <span className="text-muted-foreground">
            {t(
              'trainingPrograms.season.gap',
              'Nothing planned from {{start}} · {{weeks}} weeks',
              { start: formatDayLabel(from, locale), weeks }
            )}
          </span>
        ) : null}
        {choices.length > 0 ? (
          // Always back to its placeholder: picking adds, nothing stays picked.
          <Select
            value=""
            onValueChange={(programId) =>
              apply({ type: 'add', index, programId })
            }
          >
            <SelectTrigger className="w-full sm:w-56" aria-label={label}>
              <SelectValue placeholder={label} />
            </SelectTrigger>
            <SelectContent>{choices}</SelectContent>
          </Select>
        ) : null}
      </li>
    );
  };

  const row = (block: SeasonBlock, index: number) => {
    const name = block.programId
      ? programName(t, block.programId)
      : t('trainingPrograms.season.titles.plan', '{{label}} race plan', {
          label: raceDistanceLabel(t, frame.distance),
        });
    const isOpen = open === index;
    const range = isOpen ? seasonStartRange(blocks, frame, index) : null;
    return (
      <li className="space-y-3 text-sm" data-testid={`season-edit-${index}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <span className="font-medium">{name}</span>
            <span className="block text-xs text-muted-foreground">
              {t(
                'trainingPrograms.season.form.block',
                '{{start}} to {{end}} · {{weeks}} weeks · {{days}}',
                {
                  start: formatDayLabel(block.startDay, locale),
                  end: formatDayLabel(block.endDay, locale),
                  weeks: block.weeks,
                  days: dayList(block.runDays, locale),
                }
              )}
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={isOpen}
            aria-label={
              isOpen
                ? t('trainingPrograms.season.closeBlock', 'Close {{name}}', {
                    name,
                  })
                : t('trainingPrograms.season.changeBlock', 'Change {{name}}', {
                    name,
                  })
            }
            onClick={() => {
              setRefused(false);
              setOpen(isOpen ? null : index);
            }}
          >
            {isOpen
              ? t('common.done', 'Done')
              : t('trainingPrograms.season.change', 'Change')}
          </Button>
        </div>
        {isOpen && range ? (
          <div className="space-y-3 rounded-md bg-muted/40 p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {block.programId ? (
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-program`}>
                    {t('trainingPrograms.season.program', 'Program')}
                  </Label>
                  <Select
                    value={block.programId}
                    onValueChange={(programId) =>
                      apply({ type: 'program', index, programId })
                    }
                  >
                    <SelectTrigger id={`${id}-program`}>
                      <SelectValue placeholder={name} />
                    </SelectTrigger>
                    <SelectContent>{options('program', index)}</SelectContent>
                  </Select>
                </div>
              ) : null}
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-start`}>
                  {t('trainingPrograms.season.firstDay', 'First day')}
                </Label>
                <FirstDayInput
                  id={`${id}-start`}
                  day={block.startDay}
                  range={range}
                  onPick={(day) => apply({ type: 'start', index, day })}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>{t('trainingPrograms.season.runDays', 'Run days')}</Label>
              <WeekdayPicker
                label={t(
                  'trainingPrograms.season.runDaysOf',
                  'Run days of {{name}}',
                  { name }
                )}
                days={block.runDays}
                onToggle={(day) =>
                  apply({
                    type: 'runDays',
                    index,
                    days: toggleTrainingDay(block.runDays, day),
                  })
                }
              />
            </div>
            {lifting ? (
              <div className="space-y-2">
                <Label>
                  {t('trainingPrograms.season.liftingDays', 'Lifting days')}
                </Label>
                <WeekdayPicker
                  label={t(
                    'trainingPrograms.season.liftingDaysOf',
                    'Lifting days of {{name}}',
                    { name }
                  )}
                  days={block.liftingDays ?? []}
                  onToggle={(day) =>
                    apply({
                      type: 'liftingDays',
                      index,
                      days: toggleTrainingDay(block.liftingDays ?? [], day),
                    })
                  }
                />
              </div>
            ) : null}
            {refused ? (
              <p role="alert" className="text-sm text-destructive">
                {t(
                  'trainingPrograms.season.doesNotFit',
                  'That does not fit. Every block needs at least two days to run, and enough weeks before the race.'
                )}
              </p>
            ) : null}
            {block.programId ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => apply({ type: 'remove', index })}
              >
                {t('trainingPrograms.season.removeBlock', 'Remove this block')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <ol className="space-y-3" data-testid="season-blocks-editor">
      {blocks.map((block, index) => (
        // Rows have no identity of their own; their place is what is edited.
        <Fragment key={index}>
          {addProgram(index)}
          {row(block, index)}
        </Fragment>
      ))}
    </ol>
  );
};

/** A day still being typed is kept here until it is one that can be picked. */
const FirstDayInput = ({
  id,
  day,
  range,
  onPick,
}: {
  id: string;
  day: string;
  range: { first: string; last: string };
  onPick: (day: string) => void;
}) => {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Input
      id={id}
      type="date"
      min={range.first}
      max={range.last}
      value={typed ?? day}
      onChange={(e) => {
        const picked = e.target.value;
        const fits = picked >= range.first && picked <= range.last;
        setTyped(fits ? null : picked);
        if (fits) onPick(picked);
      }}
      onBlur={() => setTyped(null)}
    />
  );
};

export default SeasonBlocksEditor;
