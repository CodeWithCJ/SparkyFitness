import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  RECORDING_FORMAT,
  RECORDING_MAX_FRAMES,
  REP_EXERCISE_DEFAULTS,
  addMark,
  analyzeRecording,
  buildBodyPose,
  buildCameraGuide,
  guessRepExercise,
  removeMark,
  restingBodyPose,
  toRecordingPoint,
  type BodyPose,
  type BodySide,
  type CameraView,
  type RepJoint,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { toast } from '@/hooks/use-toast';
import {
  useMovementGuideMutations,
  useMovementGuides,
} from '@/hooks/Exercises/useMovementGuides';
import BodyFigure from './BodyFigure';
import GuideReplayFigure from './GuideReplayFigure';
import {
  MAX_VIDEO_BYTES,
  VideoError,
  analyzeVideo,
  type VideoResult,
} from './analyzeVideo';

interface Props {
  exerciseId: string;
  exerciseName: string;
  onClose: () => void;
}

const BONES: readonly (readonly [number, number])[] = [
  [11, 12],
  [23, 24],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 25],
  [25, 27],
  [24, 26],
  [26, 28],
];

const selectClass =
  'mt-1 block h-10 w-full rounded-md border border-input bg-background px-2 text-sm';

export default function MovementGuideDialog({
  exerciseId,
  exerciseName,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const exercise = guessRepExercise(exerciseName);
  const defaults = REP_EXERCISE_DEFAULTS[exercise ?? 'squat'];
  const { data } = useMovementGuides(exerciseId);
  const guides = data?.guides ?? [];
  const { save, remove } = useMovementGuideMutations();
  const saved = guides
    .map((g) => g.guide)
    .find((g) => g.kind === 'camera' && g.replay);

  const [url, setUrl] = useState<string | null>(null);
  const [result, setResult] = useState<VideoResult | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const video = useRef<HTMLVideoElement>(null);

  const [joint, setJoint] = useState<RepJoint>(defaults.joint);
  const [side, setSide] = useState<BodySide | 'clearer'>('clearer');
  const [view, setView] = useState<CameraView>(defaults.view);
  const [edited, setEdited] = useState<number[] | null>(null);
  const [trueCount, setTrueCount] = useState<number | null>(null);
  const [playheadMs, setPlayheadMs] = useState(0);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );

  // `timeupdate` fires a few times a second; follow each frame so the dots and
  // the figure keep up with playback.
  useEffect(() => {
    const element = video.current;
    if (!element || !('requestVideoFrameCallback' in element)) return;
    let id = 0;
    const tick = () => {
      setPlayheadMs(element.currentTime * 1000);
      id = element.requestVideoFrameCallback(tick);
    };
    id = element.requestVideoFrameCallback(tick);
    return () => element.cancelVideoFrameCallback(id);
  }, [result]);

  const analysis = useMemo(
    () =>
      analyzeRecording(result?.frames ?? [], {
        ...defaults,
        joint,
        side,
        aspectRatio: result?.aspectRatio,
      }),
    [result, defaults, joint, side]
  );
  const marks = edited ?? analysis.marksMs;
  const count = trueCount ?? analysis.marksMs.length;

  const poses = useMemo(() => {
    const built: BodyPose[] = [];
    for (const frame of result?.frames ?? []) {
      built.push(
        buildBodyPose(frame, built.at(-1) ?? null) ?? restingBodyPose()
      );
    }
    return built;
  }, [result]);

  const found = result?.frames.findIndex((f) => f.timeMs >= playheadMs) ?? -1;
  // Past the last sample the last pose stays.
  const frameIndex =
    found >= 0 ? found : Math.max(0, (result?.frames.length ?? 0) - 1);
  const frame = result?.frames[frameIndex];
  const pose = poses[frameIndex] ?? restingBodyPose();

  const length = Math.max(analysis.durationMs, 1);
  const path = analysis.graph
    .map(
      (point, i) =>
        `${i === 0 ? 'M' : 'L'}${((point.timeMs / length) * 1000).toFixed(1)} ${(56 - point.value * 50).toFixed(1)}`
    )
    .join('');

  const seek = (ms: number) => {
    setPlayheadMs(ms);
    if (video.current) video.current.currentTime = ms / 1000;
  };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setProblem(null);
    setResult(null);
    setEdited(null);
    setTrueCount(null);
    setProgress(null);
    setPlayheadMs(0);
    if (file.size > MAX_VIDEO_BYTES) {
      setProblem(
        t('repCounting.video.tooBig', 'Choose a video smaller than 500 MB.')
      );
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    setProgress(0);
    try {
      const read = await analyzeVideo(next, setProgress, controller.signal);
      if (controller.signal.aborted) return;
      if (!read.frames.some((f) => f.landmarks.length > 0)) {
        setProblem(
          t('repCounting.video.noPerson', 'No person was found in that video.')
        );
        return;
      }
      setResult(read);
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error instanceof VideoError ? error.problem : null;
      setProblem(
        code === 'too_long'
          ? t('repCounting.video.tooLong', 'Trim the video to 2 minutes.')
          : code === 'cannot_open'
            ? t(
                'repCounting.video.cannotOpen',
                "This browser can't open this video. Use the app or an MP4."
              )
            : t(
                'repCounting.video.failed',
                'That video could not be read in this browser.'
              )
      );
    } finally {
      if (abort.current === controller) setProgress(null);
    }
  };

  const onSave = async () => {
    const built = buildCameraGuide(result?.frames ?? [], marks, {
      ...defaults,
      joint,
      view,
      side,
      aspectRatio: result?.aspectRatio,
    });
    if (!built.ok) {
      toast({
        variant: 'destructive',
        title:
          built.problem === 'too_few_reps'
            ? t('repCounting.review.tooFew', 'At least 5 clear reps are needed')
            : t('repCounting.review.tooSmall', 'That joint barely moved'),
      });
      return;
    }
    try {
      await save.mutateAsync({
        exercise_id: exerciseId,
        source: 'camera',
        view,
        guide: built.guide,
      });
      onClose();
    } catch {
      toast({
        variant: 'destructive',
        title: t('repCounting.review.saveFailed', 'Could not save the guide'),
      });
    }
  };

  const exportFile = () => {
    if (!result) return;
    const payload = {
      format: RECORDING_FORMAT,
      version: 1,
      kind: 'camera',
      exercise_name: exerciseName.slice(0, 200),
      exercise,
      // Unknown rather than a number the file format would refuse.
      confirmed_reps:
        Number.isInteger(count) && count >= 0 && count <= 1000 ? count : null,
      device_model: 'web browser',
      app_version: 'web',
      frames: result.frames.slice(0, RECORDING_MAX_FRAMES).map((f) => ({
        t: f.timeMs,
        p: f.landmarks.map(toRecordingPoint),
        w: f.worldLandmarks?.map(toRecordingPoint),
      })),
    };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(payload)], { type: 'application/json' })
    );
    link.download = 'sparky-rep-recording.json';
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t('repCounting.guide.titleFor', 'Movement guide for {{name}}', {
              name: exerciseName,
            })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'repCounting.guide.privacyWeb',
              'Your video stays in this browser. It is not uploaded or kept. Only use videos you may use.'
            )}
          </DialogDescription>
        </DialogHeader>

        {guides.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
            <span>
              {t('repCounting.guide.saved', 'A saved guide is in use.')}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => remove.mutate(guides.map((g) => g.id))}
            >
              {t('repCounting.guide.reset', 'Reset to default')}
            </Button>
          </div>
        )}

        {!result && saved?.kind === 'camera' && saved.replay && (
          <div className="h-[280px] rounded-lg bg-muted">
            <GuideReplayFigure
              replay={saved.replay}
              joint={saved.joint}
              label={t(
                'repCounting.guide.replay',
                'One rep from your guide. Drag to turn.'
              )}
              unavailable={t(
                'repCounting.review.noThreeD',
                'The 3D figure is not available in this browser.'
              )}
            />
          </div>
        )}

        <label className="text-sm font-medium">
          {t('repCounting.video.choose', 'Video of about 10 reps')}
          <Input
            type="file"
            accept="video/*"
            className="mt-1"
            onChange={(e) => {
              const file = e.target.files?.[0];
              // So the same file can be picked again after a failure.
              e.target.value = '';
              void choose(file);
            }}
          />
        </label>
        {progress !== null && (
          <p className="text-sm" role="status">
            {t('repCounting.video.reading', 'Reading video… {{percent}}%', {
              percent: Math.round(progress * 100),
            })}
          </p>
        )}
        {problem && (
          <p className="text-sm text-destructive" role="alert">
            {problem}
          </p>
        )}

        {result && url && (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="relative flex items-center justify-center overflow-hidden rounded-lg bg-black">
                <div
                  className="relative max-h-[360px] w-full"
                  style={{
                    aspectRatio: result.aspectRatio,
                    maxWidth: 360 * result.aspectRatio,
                  }}
                >
                  <video
                    ref={video}
                    src={url}
                    muted
                    playsInline
                    controls
                    className="h-full w-full"
                    onTimeUpdate={(e) =>
                      setPlayheadMs(e.currentTarget.currentTime * 1000)
                    }
                  />
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 1 1"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  >
                    {frame &&
                      frame.landmarks.length >= 33 &&
                      BONES.map(([a, b]) => (
                        <line
                          key={`${a}-${b}`}
                          x1={frame.landmarks[a]!.x}
                          y1={frame.landmarks[a]!.y}
                          x2={frame.landmarks[b]!.x}
                          y2={frame.landmarks[b]!.y}
                          stroke="white"
                          strokeWidth={2}
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                  </svg>
                </div>
              </div>
              <div className="h-[360px] rounded-lg bg-muted">
                <BodyFigure
                  pose={pose}
                  joint={joint}
                  label={t(
                    'repCounting.review.figure',
                    '3D figure repeating your movement. Drag to turn.'
                  )}
                  unavailable={t(
                    'repCounting.review.noThreeD',
                    'The 3D figure is not available in this browser.'
                  )}
                />
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              {t(
                'repCounting.review.approximate',
                'Approximate movement. Drag the figure to turn it.'
              )}
            </p>

            <div>
              <svg
                viewBox="0 0 1000 64"
                preserveAspectRatio="none"
                className="h-16 w-full text-primary"
                aria-hidden="true"
              >
                {analysis.unclear.map((range) => (
                  <rect
                    key={range.fromMs}
                    x={(range.fromMs / length) * 1000}
                    width={((range.toMs - range.fromMs) / length) * 1000}
                    height={64}
                    className="fill-amber-500/20"
                  />
                ))}
                <path
                  d={path}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
                {marks.map((mark) => (
                  <line
                    key={mark}
                    x1={(mark / length) * 1000}
                    x2={(mark / length) * 1000}
                    y1={50}
                    y2={64}
                    stroke="currentColor"
                    strokeWidth={5}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>
              <input
                type="range"
                min={0}
                max={length}
                value={Math.min(playheadMs, length)}
                onChange={(e) => seek(Number(e.target.value))}
                className="w-full"
                aria-label={t(
                  'repCounting.review.position',
                  'Position in the video'
                )}
              />
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <Button
                variant="secondary"
                onClick={() => setEdited(addMark(marks, playheadMs))}
              >
                {t('repCounting.review.add', 'Add rep')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => setEdited(removeMark(marks, playheadMs))}
              >
                {t('repCounting.review.remove', 'Remove rep')}
              </Button>
              <label className="text-sm">
                {t('repCounting.review.joint', 'Joint')}
                <select
                  className={selectClass}
                  value={joint}
                  onChange={(e) => {
                    setJoint(e.target.value as RepJoint);
                    setEdited(null);
                  }}
                >
                  <option value="knee">
                    {t('repCounting.joint.knee', 'Knee')}
                  </option>
                  <option value="hip">
                    {t('repCounting.joint.hip', 'Hip')}
                  </option>
                  <option value="elbow">
                    {t('repCounting.joint.elbow', 'Elbow')}
                  </option>
                  <option value="shoulder">
                    {t('repCounting.joint.shoulder', 'Shoulder')}
                  </option>
                </select>
              </label>
              <label className="text-sm">
                {t('repCounting.review.side', 'Side')}
                <select
                  className={selectClass}
                  value={side}
                  onChange={(e) =>
                    setSide(e.target.value as BodySide | 'clearer')
                  }
                >
                  <option value="clearer">
                    {t('repCounting.side.clearer', 'Clearer side')}
                  </option>
                  <option value="left">
                    {t('repCounting.side.left', 'Left')}
                  </option>
                  <option value="right">
                    {t('repCounting.side.right', 'Right')}
                  </option>
                </select>
              </label>
              <label className="text-sm">
                {t('repCounting.review.angle', 'Filmed from')}
                <select
                  className={selectClass}
                  value={view}
                  onChange={(e) => setView(e.target.value as CameraView)}
                >
                  <option value="front">
                    {t('repCounting.view.front', 'Front')}
                  </option>
                  <option value="diagonal">
                    {t('repCounting.view.diagonal', 'Diagonal')}
                  </option>
                  <option value="side">
                    {t('repCounting.view.side', 'Side')}
                  </option>
                </select>
              </label>
              <label className="text-sm">
                {t('repCounting.review.trueCount', 'Reps you did')}
                <Input
                  type="number"
                  min={1}
                  value={count}
                  onChange={(e) => setTrueCount(Number(e.target.value))}
                  className="mt-1 w-24"
                />
              </label>
            </div>
            <p className="text-sm" role="status">
              {marks.length === count
                ? t('repCounting.review.match', 'The marks match your count.')
                : t(
                    'repCounting.review.mismatch',
                    'You did {{done}} but {{marked}} are marked. Add or remove marks.',
                    { done: count, marked: marks.length }
                  )}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={exportFile}>
                {t('repCounting.export.title', 'Export recording')}
              </Button>
              <Button
                onClick={() => void onSave()}
                disabled={marks.length !== count || save.isPending}
              >
                {t('repCounting.review.save', 'Save as my guide')}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
