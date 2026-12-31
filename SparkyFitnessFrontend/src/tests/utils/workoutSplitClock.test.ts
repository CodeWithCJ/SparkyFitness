import { HYBRID_RACE_PRESET_DESCRIPTION } from '@workspace/shared';
import {
  buildPresetSessionCreateRequestFromDraft,
  createWorkoutPlaybackDraftFromPreset,
  type WorkoutPlaybackDraft,
} from '@/utils/workoutPlayback';
import {
  adjustSplit,
  draftSplitSummary,
  startSplitClock,
  tapSplit,
  undoSplit,
} from '@/utils/workoutSplitClock';
import type { WorkoutPreset } from '@/types/workout';

const exercise = (name: string, category: string) => ({
  exercise_id: name,
  exercise_name: name,
  category,
  sets: [{ set_number: 1, set_type: 'Working Set' }],
});

const preset = {
  id: 1,
  name: 'Race',
  description: HYBRID_RACE_PRESET_DESCRIPTION,
  user_id: 'u',
  workout_format: 'for_time',
  exercises: [
    exercise('Running', 'cardio'),
    exercise('Sled Push', 'strength'),
    exercise('Running', 'cardio'),
    exercise('Wall Balls', 'strength'),
  ],
} as unknown as WorkoutPreset;

const T0 = Date.parse('2026-12-28T10:00:00.000Z');
const at = (s: number) => T0 + s * 1000;

const race = (): WorkoutPlaybackDraft => {
  let draft = createWorkoutPlaybackDraftFromPreset(preset, '2026-12-28');
  draft = startSplitClock(draft, at(0));
  for (const s of [300, 420, 730, 900]) draft = tapSplit(draft, at(s));
  return draft;
};

describe('web split clock', () => {
  it('is on for a run and station alternation, without transitions', () => {
    const draft = createWorkoutPlaybackDraftFromPreset(preset, '2026-12-28');
    expect(draft.split_clock).toBe(true);
    expect(draft.split_transitions).toBe(false);
  });

  it('stays off for a race-shaped workout that was not made as a race', () => {
    const draft = createWorkoutPlaybackDraftFromPreset(
      { ...preset, description: undefined },
      '2026-12-28'
    );
    expect(draft.split_clock).toBe(false);
  });

  it('records one split per tap and sends them with the kind', () => {
    const draft = race();
    const summary = draftSplitSummary(draft)!;
    expect(summary.splits.map((s) => s.seconds)).toEqual([300, 120, 310, 170]);
    expect(summary.totalSeconds).toBe(900);

    const request = buildPresetSessionCreateRequestFromDraft(draft, 'UTC');
    expect(request.activity_details?.[0]?.detail_data).toMatchObject({
      kind: 'hybrid_race',
      elapsed_seconds: 900,
    });
    expect(request.exercises?.map((e) => e.duration_minutes)).toEqual([
      5,
      2,
      310 / 60,
      170 / 60,
    ]);
    expect(request.exercises?.[0]?.sets?.[0]).toMatchObject({
      started_at: new Date(at(0)).toISOString(),
      completed_at: new Date(at(300)).toISOString(),
    });
  });

  it('undoes the last tap', () => {
    const draft = undoSplit(race());
    expect(draftSplitSummary(draft)!.splits).toHaveLength(3);
    expect(tapSplit(draft, at(960)).exercises[3]!.sets[0]!.completed).toBe(
      true
    );
  });

  it('starts a part again from the end of the one before it after two undos', () => {
    let draft = undoSplit(undoSplit(race()));
    draft = tapSplit(draft, at(800));
    draft = tapSplit(draft, at(900));
    const summary = draftSplitSummary(draft)!;
    expect(summary.splits.map((s) => s.seconds)).toEqual([
      300, 120, 380, 100,
    ]);
    expect(draft.exercises[3]!.sets[0]!.started_at).toBe(
      new Date(at(800)).toISOString()
    );
  });

  it('moves time to a neighbour without changing the total', () => {
    const summary = draftSplitSummary(adjustSplit(race(), 0, -5, at(900)))!;
    expect(summary.splits.map((s) => s.seconds)).toEqual([295, 125, 310, 170]);
    expect(summary.totalSeconds).toBe(900);
  });
});
