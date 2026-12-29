import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pause, Pencil, Play, Save, Trash2, Wind } from 'lucide-react';
import {
  advanceBreath,
  BREATH_PHASE_MAX_SECONDS,
  BREATH_PHASES,
  BREATHING_PATTERN_NAME_MAX,
  breathPhaseMinSeconds,
  BUILTIN_BREATHING_PATTERN_KEYS,
  CUSTOM_BREATHING_PATTERN_KEY,
  isBuiltinBreathingPatternKey,
  isValidBreathTiming,
  resolveBreathingPattern,
  startBreath,
  type BreathPhase,
  type BreathTiming,
  type ResolvedBreathingPattern,
} from '@workspace/shared';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  useBreathingPatterns,
  useCreateMindfulnessSessionMutation,
  useDeleteBreathingPatternMutation,
  useSaveBreathingPatternMutation,
} from '@/hooks/CheckIn/useMindfulness';
import {
  breathPhaseFieldLabel,
  breathPhasePrompt,
  builtinPatternDescription,
  builtinPatternName,
  sessionBreathPatternLabel,
} from './breathingPatternLabels';

interface BreathingPacerProps {
  selectedDate: string;
  visible: boolean;
}

/** The custom form keeps what was typed, so a field can be empty for a moment. */
type TimingDraft = Record<BreathPhase, string>;

const toDraft = (timing: BreathTiming): TimingDraft => ({
  inhale: String(timing.inhale),
  hold_in: String(timing.hold_in),
  exhale: String(timing.exhale),
  hold_out: String(timing.hold_out),
});

const fromDraft = (draft: TimingDraft): BreathTiming => ({
  inhale: Number(draft.inhale),
  hold_in: Number(draft.hold_in),
  exhale: Number(draft.exhale),
  hold_out: Number(draft.hold_out),
});

const formatSeconds = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
};

/** The breathing guide: pick or type a pattern, follow it, log the session. */
export const BreathingPacer: React.FC<BreathingPacerProps> = ({
  selectedDate,
  visible,
}) => {
  const { t } = useTranslation();
  const { data: savedPatterns = [] } = useBreathingPatterns({
    enabled: visible,
  });
  const { mutateAsync: createSession } = useCreateMindfulnessSessionMutation();
  const { mutate: savePattern, isPending: isSaving } =
    useSaveBreathingPatternMutation();
  const { mutate: deletePattern } = useDeleteBreathingPatternMutation();

  // A built-in pattern's key, a saved pattern's id, or `custom`.
  const [choice, setChoice] = useState<string>('box');
  const [draft, setDraft] = useState<TimingDraft>(() =>
    toDraft({ inhale: 4, hold_in: 0, exhale: 6, hold_out: 0 })
  );
  const [draftName, setDraftName] = useState('');
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  // The pattern of the run in progress, held so nothing can change it midway.
  const [running, setRunning] = useState<ResolvedBreathingPattern | null>(null);
  const [breath, setBreath] = useState(() =>
    startBreath(resolveBreathingPattern('box', [], fromDraft(draft)))
  );
  const [elapsed, setElapsed] = useState(0);

  const customTiming = fromDraft(draft);
  const pattern =
    running ?? resolveBreathingPattern(choice, savedPatterns, customTiming);
  const savedPattern = savedPatterns.find(({ id }) => id === choice);
  const isCustom = choice === CUSTOM_BREATHING_PATTERN_KEY;
  const canStart = isValidBreathTiming(pattern);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      setElapsed((prev) => prev + 1);
      setBreath((prev) => advanceBreath(running, prev));
    }, 1000);
    return () => clearInterval(timer);
  }, [running]);

  if (!visible) return null;

  const handleStart = () => {
    setBreath(startBreath(pattern));
    setElapsed(0);
    setRunning(pattern);
  };

  const handleStop = async () => {
    setRunning(null);
    if (elapsed > 0) {
      await createSession({
        entry_date: selectedDate,
        duration_seconds: elapsed,
        session_type: 'breathwork',
        provider: 'manual',
        breath_pattern: pattern,
      });
      setElapsed(0);
    }
  };

  const handleEditSaved = () => {
    if (!savedPattern) return;
    setDraft(toDraft(savedPattern));
    setDraftName(savedPattern.name);
    setChoice(CUSTOM_BREATHING_PATTERN_KEY);
  };

  const handleSavePattern = (e: React.FormEvent) => {
    e.preventDefault();
    const name = draftName.trim();
    if (!name || !canStart) return;
    savePattern(
      { name, ...customTiming },
      { onSuccess: (saved) => setChoice(saved.id) }
    );
  };

  const handleDeleteSaved = () => {
    if (!savedPattern) return;
    deletePattern(savedPattern.id);
    setIsConfirmingDelete(false);
    setChoice('box');
  };

  const description = isBuiltinBreathingPatternKey(pattern.key)
    ? builtinPatternDescription(t, pattern.key)
    : pattern.name
      ? t('mindfulness.pacer.savedDesc', 'Saved pattern')
      : t('mindfulness.pacer.customDesc', 'Your own seconds for each step');

  const choices = [
    ...BUILTIN_BREATHING_PATTERN_KEYS.map((key) => ({
      id: key as string,
      label: builtinPatternName(t, key),
    })),
    ...savedPatterns.map(({ id, name }) => ({ id, label: name })),
    {
      id: CUSTOM_BREATHING_PATTERN_KEY,
      label: t('mindfulness.pacer.customName', 'Custom'),
    },
  ];

  return (
    <Card className="border-blue-500/30 bg-blue-950/20 shadow-lg">
      <CardHeader className="space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <CardTitle className="text-xl flex items-center gap-2 break-words">
              <Wind className="w-5 h-5 text-blue-400 shrink-0" />
              {canStart
                ? sessionBreathPatternLabel(t, pattern)
                : t('mindfulness.pacer.customName', 'Custom')}
            </CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
          {!running && savedPattern && (
            <div className="flex gap-1 shrink-0">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground"
                onClick={handleEditSaved}
                title={t('mindfulness.pacer.editPattern', 'Edit pattern')}
                aria-label={t('mindfulness.pacer.editPattern', 'Edit pattern')}
              >
                <Pencil className="w-4 h-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-destructive"
                onClick={() => setIsConfirmingDelete(true)}
                title={t('mindfulness.pacer.deletePattern', 'Delete pattern')}
                aria-label={t(
                  'mindfulness.pacer.deletePattern',
                  'Delete pattern'
                )}
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            </div>
          )}
        </div>

        {!running && (
          <div className="flex flex-wrap gap-2">
            {choices.map(({ id, label }) => (
              <Button
                key={id}
                size="sm"
                variant={choice === id ? 'secondary' : 'ghost'}
                aria-pressed={choice === id}
                onClick={() => setChoice(id)}
                className="text-xs max-w-full"
              >
                <span className="truncate">{label}</span>
              </Button>
            ))}
          </div>
        )}

        {!running && isCustom && (
          <form onSubmit={handleSavePattern} className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {BREATH_PHASES.map((phase) => (
                <div key={phase} className="space-y-1">
                  <Label htmlFor={`breath-${phase}`} className="text-xs">
                    {t('mindfulness.pacer.stepSeconds', '{{step}} (sec)', {
                      step: breathPhaseFieldLabel(t, phase),
                    })}
                  </Label>
                  <Input
                    id={`breath-${phase}`}
                    type="number"
                    inputMode="numeric"
                    min={breathPhaseMinSeconds(phase)}
                    max={BREATH_PHASE_MAX_SECONDS}
                    step="1"
                    value={draft[phase]}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, [phase]: e.target.value }))
                    }
                  />
                </div>
              ))}
            </div>
            <p
              className={`text-xs ${canStart ? 'text-muted-foreground' : 'text-destructive'}`}
            >
              {t(
                'mindfulness.pacer.customHint',
                'Whole seconds: 1 to {{max}} to breathe in and out, 0 to {{max}} to hold.',
                { max: BREATH_PHASE_MAX_SECONDS }
              )}
            </p>
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1 space-y-1">
                <Label htmlFor="breath-name" className="text-xs">
                  {t('mindfulness.pacer.patternName', 'Pattern name')}
                </Label>
                <Input
                  id="breath-name"
                  value={draftName}
                  maxLength={BREATHING_PATTERN_NAME_MAX}
                  placeholder={t(
                    'mindfulness.pacer.patternNamePlaceholder',
                    'e.g. Evening breathing'
                  )}
                  onChange={(e) => setDraftName(e.target.value)}
                />
              </div>
              <Button
                type="submit"
                variant="outline"
                disabled={!canStart || !draftName.trim() || isSaving}
              >
                <Save className="w-4 h-4 mr-2" />
                {t('mindfulness.pacer.savePattern', 'Save pattern')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'mindfulness.pacer.saveHint',
                'Saving under a name you already use replaces that pattern.'
              )}
            </p>
          </form>
        )}
      </CardHeader>
      <CardContent className="flex flex-col items-center justify-center py-8">
        <div className="relative flex items-center justify-center w-52 h-52 mb-6">
          <div
            className={`absolute rounded-full border-2 border-blue-400/40 transition-all duration-1000 ease-in-out ${
              running && breath.phase === 'inhale'
                ? 'w-48 h-48 bg-blue-500/20 scale-100'
                : running && breath.phase === 'hold_in'
                  ? 'w-48 h-48 bg-indigo-500/30 scale-100'
                  : running && breath.phase === 'exhale'
                    ? 'w-24 h-24 bg-blue-500/10 scale-75'
                    : 'w-32 h-32 bg-blue-500/10 scale-90'
            }`}
          />
          <div className="z-10 text-center">
            <p className="text-2xl font-bold tracking-wide text-foreground">
              {running
                ? breathPhasePrompt(t, breath.phase)
                : t('mindfulness.pacer.ready', 'Ready')}
            </p>
            {running && (
              <p className="text-4xl font-extrabold text-blue-400 mt-1 font-mono">
                {breath.secondsLeft}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-4">
          {!running ? (
            <Button
              onClick={handleStart}
              disabled={!canStart}
              className="bg-blue-600 hover:bg-blue-500 text-white px-8"
            >
              <Play className="w-4 h-4 mr-2" />
              {t('mindfulness.pacer.begin', 'Begin Breathing')}
            </Button>
          ) : (
            <Button
              onClick={() => void handleStop()}
              variant="destructive"
              className="px-8"
            >
              <Pause className="w-4 h-4 mr-2" />
              {t(
                'mindfulness.pacer.complete2',
                'Complete ({{breathElapsed}})',
                { breathElapsed: formatSeconds(elapsed) }
              )}
            </Button>
          )}
        </div>
      </CardContent>

      <AlertDialog
        open={isConfirmingDelete}
        onOpenChange={setIsConfirmingDelete}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('mindfulness.pacer.deletePatternTitle', 'Delete “{{name}}”?', {
                name: savedPattern?.name ?? '',
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'mindfulness.pacer.deletePatternDescription',
                'Sessions you already logged with it stay as they are.'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {t('mindfulness.actions.cancel', 'Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteSaved}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t('mindfulness.deleteDialog.confirm', 'Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};
