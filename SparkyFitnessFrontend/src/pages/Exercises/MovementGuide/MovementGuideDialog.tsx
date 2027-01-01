import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  onlySide,
  RECORDING_FORMAT,
  RECORDING_MAX_FRAMES,
  addMark,
  analyzeRecording,
  MIN_GUIDE_REPS,
  buildCameraGuide,
  createFormReplay,
  formOverlay,
  thinGraphPoints,
  todayInZone,
  type FormReadingsSnapshot,
  type FormHeightPoint as FormReplayPoint,
  isWideStanceExercise,
  mergeCameraGuides,
  removeMark,
  splitByView,
  summarizeCameraGuide,
  toRecordingPoint,
  type BodySide,
  type CameraGuide,
  type CameraGuideSummaryFacts,
  type CameraView,
  type FormCheckId,
  type FormPhase,
  type FormReplay,
  type FormReplayConfig,
  type FormSnapshot,
  type MovementGuideResponse,
  type RepCounterSnapshot,
  type RepJoint,
  poseSkeleton,
  type PoseLandmark,
  resolveRepMovement,
  replayJointReadings,
  indexAtTime,
  jointOverlay,
} from '@workspace/shared';
import { AlertTriangle, ChevronDown } from 'lucide-react';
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
import { usePreferences } from '@/contexts/PreferencesContext';
import { useLatestCheckInMeasurements } from '@/hooks/CheckIn/useCheckIn';
import FormReadingsPanel from './FormReadingsPanel';
import JointReadingsPanel from './JointReadingsPanel';
import {
  useMovementGuideMutations,
  useMovementGuides,
} from '@/hooks/Exercises/useMovementGuides';
import {
  MAX_VIDEO_BYTES,
  VideoError,
  analyzeVideo,
  type VideoResult,
} from './analyzeVideo';

interface Props {
  exerciseId: string;
  exerciseName: string;
  /** Chosen movement type; null goes by the name. */
  movementType?: string | null;
  onClose: () => void;
}

const selectClass =
  'mt-1 block h-10 w-full rounded-md border border-input bg-background px-2 text-sm';

/** Width of each kind of dot, and its colour. Both sit on video. */
const DOT = {
  joint: { size: 9, fill: '#62f08a' },
  counted: { size: 13, fill: '#3b7bff' },
  middle: { size: 6, fill: '#62f08a' },
};

const FORM_NOTICE_KEY = 'sparky_form_notice_version';
const FORM_NOTICE_VERSION = 1;

const CHECK_LINE_KEYS: Record<FormCheckId, readonly string[]> = {
  shoulders: ['11-12'],
  hips: ['23-24'],
  knees: ['23-25', '25-27', '24-26', '26-28'],
  straight: ['spine', '11-23', '12-24'],
  lean: ['spine', '11-23', '12-24'],
  depth: ['spine', '23-25', '24-26'],
  heels: ['27-31', '28-32'],
  hands: ['11-13', '13-15', '12-14', '14-16'],
  slowing: [],
};

/**
 * The body lines and joint dots over the video. A dot is a zero-length line
 * with a round end, so it stays round when the picture is stretched.
 */
function PoseDrawing({
  landmarks,
  joint,
  offChecks,
}: {
  landmarks: PoseLandmark[];
  joint: RepJoint;
  offChecks?: readonly FormCheckId[];
}) {
  const { lines, dots } = poseSkeleton(landmarks, joint);
  const offKeys = new Set<string>();
  if (offChecks) {
    for (const check of offChecks) {
      for (const k of CHECK_LINE_KEYS[check] ?? []) offKeys.add(k);
    }
  }
  const round = {
    vectorEffect: 'non-scaling-stroke' as const,
    strokeLinecap: 'round' as const,
  };
  return (
    <>
      {lines.map(({ key, from, to }) => {
        const isOff = offKeys.has(key);
        return (
          <line
            key={key}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            {...round}
            stroke={isOff ? '#f59e0b' : 'white'}
            strokeWidth={isOff ? 4.5 : 3}
            strokeDasharray={isOff ? undefined : '0.1 8'}
          />
        );
      })}
      {dots.map(({ key, x, y, kind }) => (
        <g key={key}>
          <line
            x1={x}
            y1={y}
            x2={x}
            y2={y}
            {...round}
            stroke="#101722"
            strokeOpacity={0.75}
            strokeWidth={DOT[kind].size + 5}
          />
          <line
            x1={x}
            y1={y}
            x2={x}
            y2={y}
            {...round}
            stroke={DOT[kind].fill}
            strokeWidth={DOT[kind].size}
          />
        </g>
      ))}
    </>
  );
}

/** Movement height with each rep marked and, below, speed up or down. */
function HeightGraph({
  points: allPoints,
  label,
  cursorMs,
  marks,
  unclear,
  onSeek,
}: {
  points: readonly FormReplayPoint[];
  label: string;
  /** Where playback is; the whole set is drawn around it. */
  cursorMs?: number;
  /** Rep marks to number, in place of the ones the points carry. */
  marks?: readonly number[];
  /** Stretches where the joint was not clear. */
  unclear?: readonly { fromMs: number; toMs: number }[];
  onSeek?: (timeMs: number) => void;
}) {
  const points = thinGraphPoints(allPoints);
  const firstMs = points[0]?.timeMs ?? 0;
  const spanMs = Math.max(1, (points.at(-1)?.timeMs ?? 0) - firstMs);
  const xOf = (timeMs: number) =>
    Math.min(1, Math.max(0, (timeMs - firstMs) / spanMs)) * 236 + 2;
  const xAt = (index: number) => xOf(points[index]?.timeMs ?? firstMs);
  // On a replay the whole set is faint, and what has played is drawn over it.
  const toLine = (line: readonly FormReplayPoint[]) =>
    line
      .map((pt) => {
        const y = 44 - Math.max(0, Math.min(1, pt.height)) * 40;
        return `${xOf(pt.timeMs).toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  const fastest = Math.max(0.1, ...points.map((p) => Math.abs(p.speed ?? 0)));
  return (
    <svg
      viewBox="0 0 240 72"
      className="h-24 w-full rounded bg-background/60"
      role="img"
      aria-label={label}
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        if (!onSeek || box.width === 0) return;
        const share = (event.clientX - box.left) / box.width;
        onSeek(firstMs + Math.min(1, Math.max(0, share)) * spanMs);
      }}
    >
      {unclear?.map((range) => (
        <rect
          key={`unclear-${range.fromMs}`}
          x={xOf(range.fromMs)}
          y="0"
          width={Math.max(0, xOf(range.toMs) - xOf(range.fromMs))}
          height="72"
          className="fill-amber-500/20"
        />
      ))}
      {points.map((pt, idx) => {
        const size = (Math.abs(pt.speed ?? 0) / fastest) * 11;
        if (size < 0.5) return null;
        return (
          <rect
            key={pt.timeMs}
            x={xAt(idx)}
            y={(pt.speed ?? 0) > 0 ? 60 - size : 60}
            width={1.5}
            height={size}
            fill={(pt.speed ?? 0) > 0 ? '#22c55e' : '#f472b6'}
          />
        );
      })}
      {(
        marks?.map((timeMs, i) => ({ timeMs, rep: i + 1 })) ??
        points.flatMap((pt) =>
          pt.rep ? [{ timeMs: pt.timeMs, rep: pt.rep }] : []
        )
      ).map((mark) => (
        <g key={mark.rep} className="text-muted-foreground">
          <line
            x1={xOf(mark.timeMs)}
            y1="0"
            x2={xOf(mark.timeMs)}
            y2="72"
            stroke="currentColor"
            strokeOpacity={0.4}
          />
          <text
            x={xOf(mark.timeMs) - 2}
            y="8"
            fontSize="7"
            textAnchor="end"
            fill="currentColor"
          >
            {mark.rep}
          </text>
        </g>
      ))}
      {cursorMs !== undefined && (
        <line
          data-testid="graph-cursor"
          x1={xOf(cursorMs)}
          y1="0"
          x2={xOf(cursorMs)}
          y2="72"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      )}
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeOpacity={cursorMs === undefined ? 1 : 0.3}
        className="text-primary"
        points={toLine(points)}
      />
      {cursorMs !== undefined && (
        <polyline
          data-testid="graph-played"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          className="text-primary"
          points={toLine(points.filter((pt) => pt.timeMs <= cursorMs))}
        />
      )}
    </svg>
  );
}

export default function MovementGuideDialog({
  exerciseId,
  exerciseName,
  movementType,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const { formatDate, measurementUnit, timezone } = usePreferences();
  const { data: latestCheckIn } = useLatestCheckInMeasurements(
    todayInZone(timezone || 'UTC'),
    { silent: true }
  );
  const heightCm = Number(latestCheckIn?.height) || null;
  const { exercise, formExercise, defaults } = useMemo(
    () => resolveRepMovement(exerciseName, movementType),
    [exerciseName, movementType]
  );
  const { data, isLoading, isError, refetch } = useMovementGuides(exerciseId);
  const guides = data?.guides ?? [];
  const cameraGuides = guides.filter((g) => g.source === 'camera');
  const { save, remove } = useMovementGuideMutations();
  const saved = guides.map((g) => g.guide).find((g) => g.kind === 'camera');

  const [url, setUrl] = useState<string | null>(null);
  const [result, setResult] = useState<VideoResult | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState<{
    view: CameraView;
    text: string;
  } | null>(null);

  const [joint, setJoint] = useState<RepJoint>(defaults.joint);
  const [side, setSide] = useState<BodySide | 'clearer'>('clearer');
  const [view, setView] = useState<CameraView>(defaults.view);
  const [slowMotion, setSlowMotion] = useState(false);
  const [playAsLive, setPlayAsLive] = useState(false);
  const [selectedPartIdx, setSelectedPartIdx] = useState(0);
  const [guideAction, setGuideAction] = useState<{
    mode: 'add' | 'replace';
    existing: MovementGuideResponse;
  } | null>(null);
  const [pendingMergeConfirm, setPendingMergeConfirm] = useState<{
    kind: 'joint_differs' | 'depth_differs';
    built: CameraGuide;
    merged?: CameraGuide;
  } | null>(null);
  const [noticeAccepted, setNoticeAccepted] = useState(() => {
    try {
      return (
        Number(localStorage.getItem(FORM_NOTICE_KEY) ?? 0) >=
        FORM_NOTICE_VERSION
      );
    } catch {
      return false;
    }
  });
  const [noticeDeclined, setNoticeDeclined] = useState(false);
  // Pressed Play as live before accepting the notice: start once accepted.
  const [liveRequested, setLiveRequested] = useState(false);
  const [edited, setEdited] = useState<number[] | null>(null);
  const [trueCount, setTrueCount] = useState<number | null>(null);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [adjust, setAdjust] = useState(false);
  const [livePlayback, setLivePlayback] = useState<{
    cSnap: RepCounterSnapshot | null;
    fSnap: FormSnapshot | null;
    points: FormReplayPoint[];
    /** Every point of the set, for the graph. */
    whole: FormReplayPoint[];
    readings: FormReadingsSnapshot | null;
  }>({ cSnap: null, fSnap: null, points: [], whole: [], readings: null });

  const replayRef = useRef<FormReplay | null>(null);
  const wholeRef = useRef<{ key: string; points: FormReplayPoint[] } | null>(
    null
  );

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );

  const angleParts = useMemo(
    () => splitByView(result?.frames ?? [], result?.aspectRatio ?? 0.5625),
    [result]
  );
  const activePart =
    angleParts.length > 1
      ? (angleParts[selectedPartIdx] ?? angleParts[0])
      : undefined;
  const activeFrames = useMemo(
    () =>
      activePart
        ? (result?.frames ?? []).filter(
            (f) =>
              f.timeMs >= activePart.startMs && f.timeMs <= activePart.endMs
          )
        : (result?.frames ?? []),
    [result, activePart]
  );

  const matchedGuide = cameraGuides.find((g) => g.view === view);
  const sideFrames = useMemo(
    () => onlySide(activeFrames, joint, side),
    [activeFrames, joint, side]
  );
  const sideRule = side === 'clearer' ? defaults.sideRule : 'together';
  const jointReplay = useMemo(
    () =>
      formExercise
        ? null
        : replayJointReadings(
            sideFrames,
            { ...defaults, sideRule, joint, aspectRatio: result?.aspectRatio },
            view,
            edited
          ),
    [
      formExercise,
      sideFrames,
      sideRule,
      defaults,
      joint,
      result?.aspectRatio,
      view,
      edited,
    ]
  );
  const simKey = `${activeFrames.length}:${activeFrames[0]?.timeMs ?? 0}:${view}:${joint}:${side}:${slowMotion}:${matchedGuide?.id ?? ''}:${matchedGuide?.updated_at ?? ''}:${heightCm ?? ''}`;

  const getReplayConfig = (): FormReplayConfig => {
    const savedForm =
      matchedGuide?.guide.kind === 'camera'
        ? matchedGuide.guide.form
        : undefined;
    return {
      key: simKey,
      heightCm,
      frames: sideFrames,
      counterOptions: {
        ...defaults,
        sideRule,
        joint,
        aspectRatio: result?.aspectRatio ?? 0.5625,
      },
      engineOptions: formExercise
        ? {
            exercise: formExercise,
            view,
            aspectRatio: result?.aspectRatio ?? 0.5625,
            references: savedForm
              ? [{ source: 'guide', value: savedForm }]
              : undefined,
            wideStance: isWideStanceExercise(exerciseName),
          }
        : null,
    };
  };

  const stepSimTo = (targetMs: number) => {
    const cfg = getReplayConfig();
    if (!replayRef.current) {
      replayRef.current = createFormReplay(cfg);
    }
    // The whole set's graph is worked out once for each setting.
    if (wholeRef.current?.key !== cfg.key) {
      wholeRef.current = {
        key: cfg.key,
        points: createFormReplay(cfg).stepTo(Number.POSITIVE_INFINITY).points,
      };
    }
    const step = replayRef.current.stepTo(targetMs, cfg);
    if (step.advanced || step.reset) {
      setLivePlayback({
        cSnap: step.cSnap,
        fSnap: step.form,
        points: step.points,
        whole: wholeRef.current.points,
        readings: step.readings,
      });
    }
  };

  useEffect(() => {
    if (!playAsLive) return;
    stepSimTo(playheadMs);
    // Re-simulate when view, joint, side, slowMotion, part, or guide changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simKey, playAsLive]);

  // `timeupdate` fires a few times a second; follow each frame so the dots and
  // the figure keep up with playback.
  useEffect(() => {
    const element = video.current;
    if (!element || !('requestVideoFrameCallback' in element)) return;
    let id = 0;
    const tick = () => {
      const ms = element.currentTime * 1000;
      setPlayheadMs(ms);
      if (playAsLive) {
        stepSimTo(ms);
        // The next camera angle is another set, so stop where this one ends.
        if (activePart && ms >= activePart.endMs) element.pause();
      }
      id = element.requestVideoFrameCallback(tick);
    };
    id = element.requestVideoFrameCallback(tick);
    return () => element.cancelVideoFrameCallback(id);
  });

  const analysis = useMemo(
    () =>
      analyzeRecording(activeFrames, {
        ...defaults,
        joint,
        side,
        aspectRatio: result?.aspectRatio,
      }),
    [activeFrames, defaults, joint, side, result?.aspectRatio]
  );
  const marks = edited ?? analysis.marksMs;
  const count = trueCount ?? analysis.marksMs.length;

  const found = result?.frames.findIndex((f) => f.timeMs >= playheadMs) ?? -1;
  // Past the last sample the last pose stays.
  const frameIndex =
    found >= 0 ? found : Math.max(0, (result?.frames.length ?? 0) - 1);
  const frame = result?.frames[frameIndex];

  const length = Math.max(analysis.durationMs, 1);

  // One graph for the whole set: the movement, its speed and the rep marks.
  const speeds = jointReplay?.points ?? (playAsLive ? livePlayback.whole : []);
  const graphPoints = analysis.graph.map((point) => ({
    timeMs: point.timeMs,
    height: point.value,
    speed: speeds[indexAtTime(speeds, point.timeMs)]?.speed ?? null,
  }));

  const seek = (ms: number) => {
    setPlayheadMs(ms);
    if (video.current) video.current.currentTime = ms / 1000;
    if (playAsLive) stepSimTo(ms);
  };

  const startLive = () => {
    setLiveRequested(false);
    seek(activePart?.startMs ?? 0);
    setPlayAsLive(true);
    replayRef.current?.reset(getReplayConfig());
    void video.current?.play().catch(() => {
      // The browser refused to start it; the play button still works.
    });
  };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setProblem(null);
    setResult(null);
    setSavedFeedback(null);
    setSavedKey(null);
    setSelectedPartIdx(0);
    setEdited(null);
    setTrueCount(null);
    setProgress(null);
    setPlayheadMs(0);
    setAdjust(false);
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
      setSelectedPartIdx(0);
      if (!guideAction) {
        const parts = splitByView(read.frames, read.aspectRatio);
        if (parts[0]?.suggestedView) {
          setView(parts[0].suggestedView);
        }
      }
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

  const jointName = {
    knee: t('repCounting.joint.knee', 'Knee'),
    hip: t('repCounting.joint.hip', 'Hip'),
    elbow: t('repCounting.joint.elbow', 'Elbow'),
    shoulder: t('repCounting.joint.shoulder', 'Shoulder'),
  };
  const viewName = {
    front: t('repCounting.view.front', 'Front'),
    diagonal: t('repCounting.view.diagonal', 'Diagonal'),
    side: t('repCounting.view.side', 'Side'),
  };

  const phaseLabel = (phase: FormPhase): string => {
    if (formExercise === 'deadlift') {
      if (phase === 'bottom') return t('repCounting.form.phase.floor', 'Floor');
      if (phase === 'lift') return t('repCounting.form.phase.lift', 'Lift');
      if (phase === 'top') return t('repCounting.form.phase.top', 'Top');
      return t('repCounting.form.phase.lower', 'Lower');
    }
    if (phase === 'top') return t('repCounting.form.phase.start', 'Start');
    if (phase === 'lower') return t('repCounting.form.phase.down', 'Down');
    if (phase === 'bottom') return t('repCounting.form.phase.bottom', 'Bottom');
    return t('repCounting.form.phase.up', 'Up');
  };

  const checkLabel = (id: FormCheckId): string => {
    switch (id) {
      case 'hands':
        return t('repCounting.form.check.hands', 'Hands');
      case 'shoulders':
        return t('repCounting.form.check.shoulders', 'Shoulders');
      case 'hips':
        return t('repCounting.form.check.hips', 'Hips');
      case 'knees':
        return t('repCounting.form.check.knees', 'Knees');
      case 'depth':
        return t('repCounting.form.check.depth', 'Depth');
      case 'lean':
        return t('repCounting.form.check.lean', 'Lean');
      case 'heels':
        return t('repCounting.form.check.heels', 'Heels');
      case 'straight':
        return t('repCounting.form.check.straight', 'Lockout');
      case 'slowing':
        return t('repCounting.form.check.slowing', 'Speed');
    }
  };

  const cueText = (id: FormCheckId): string => {
    switch (id) {
      case 'depth':
        return t('repCounting.form.cue.depth', 'Go a bit deeper');
      case 'knees':
        return t('repCounting.form.cue.knees', 'Keep knees tracking over toes');
      case 'shoulders':
        return t('repCounting.form.cue.shoulders', 'Keep shoulders level');
      case 'hips':
        return t('repCounting.form.cue.hips', 'Keep hips level');
      case 'straight':
        return t('repCounting.form.cue.straight', 'Finish tall at the top');
      case 'hands':
        return t('repCounting.form.cue.hands', 'Keep hands steady');
      case 'lean':
        return t('repCounting.form.cue.lean', 'Stay balanced over midfoot');
      case 'heels':
        return t('repCounting.form.cue.heels', 'Keep heels down');
      case 'slowing':
        return t('repCounting.form.cue.slowing', 'Pace slowed down');
    }
  };

  const renderGuideFacts = (facts: CameraGuideSummaryFacts) =>
    facts.hasForm ? (
      <div className="text-muted-foreground space-y-0.5">
        {facts.depth && (
          <div>
            {t(
              'repCounting.guide.factDepth',
              'Depth: hips drop {{usual}}% of their standing height (varied by {{varied}}%)',
              {
                usual: facts.depth.usualPct,
                varied: facts.depth.variedPct,
              }
            )}
          </div>
        )}
        {facts.formPace && (
          <div>
            {t(
              'repCounting.guide.factPace',
              'Pace: {{lower}}s down, {{lift}}s up',
              {
                lower: facts.formPace.lowerSec,
                lift: facts.formPace.liftSec,
              }
            )}
          </div>
        )}
        {facts.lean && (
          <div>
            {t(
              'repCounting.guide.factLean',
              'Lean: {{usual}}° (varied by {{varied}}°)',
              {
                usual: facts.lean.usualDeg,
                varied: facts.lean.variedDeg,
              }
            )}
          </div>
        )}
        {facts.heels && (
          <div>
            {t(
              'repCounting.guide.factHeels',
              'Heels: {{usual}}° lift (varied by {{varied}}°)',
              {
                usual: facts.heels.usualDeg,
                varied: facts.heels.variedDeg,
              }
            )}
          </div>
        )}
        {facts.straight && (
          <div>
            {t(
              'repCounting.guide.factStraight',
              'Standing straight: {{usual}}° (varied by {{varied}}°)',
              {
                usual: facts.straight.usualDeg,
                varied: facts.straight.variedDeg,
              }
            )}
          </div>
        )}
      </div>
    ) : (
      <div className="text-muted-foreground space-y-0.5">
        <div>
          {t('repCounting.guide.legacyFacts', 'Bend range: {{deg}}°', {
            deg: facts.bendRangeDeg,
          })}
          {facts.paceSec != null
            ? ` · ${t(
                'repCounting.guide.factPaceSec',
                'Pace: {{sec}}s per rep',
                { sec: facts.paceSec }
              )}`
            : ''}
        </div>
        {formExercise && (
          <div>
            {t(
              'repCounting.guide.legacyPrompt',
              'Add a new video to also get form checks.'
            )}
          </div>
        )}
      </div>
    );

  const saveKey = `${view}:${joint}:${side}:${slowMotion}:${selectedPartIdx}:${marks.join()}`;
  const [savedKey, setSavedKey] = useState<string | null>(null);

  const commitSave = async (guideToSave: CameraGuide) => {
    try {
      await save.mutateAsync({
        exercise_id: exerciseId,
        source: 'camera',
        view,
        guide: guideToSave,
      });
      const text =
        formExercise && !guideToSave.form
          ? t(
              'repCounting.guide.savedCountingOnly',
              'Saved for counting. Not enough clear reps for form checks.'
            )
          : t('repCounting.review.savedView', 'Saved {{view}} guide.', {
              view: viewName[view],
            });
      setSavedFeedback({ view, text });
      setSavedKey(saveKey);
      setGuideAction(null);
      setPendingMergeConfirm(null);
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      if (
        status === 400 &&
        guideToSave.kind === 'camera' &&
        'form' in guideToSave &&
        guideToSave.form !== undefined
      ) {
        try {
          const { form: _dropped, ...legacyGuide } = guideToSave;
          await save.mutateAsync({
            exercise_id: exerciseId,
            source: 'camera',
            view,
            guide: legacyGuide,
          });
          setSavedFeedback({
            view,
            text: t(
              'repCounting.guide.serverOutdated',
              'Saved for counting. Update your server to save form checks.'
            ),
          });
          setGuideAction(null);
          setPendingMergeConfirm(null);
          return;
        } catch {
          // Fall through to generic failure toast.
        }
      }
      toast({
        variant: 'destructive',
        title: t('repCounting.review.saveFailed', 'Could not save the guide'),
      });
    }
  };

  const onSave = async () => {
    const built = buildCameraGuide(activeFrames, marks, {
      ...defaults,
      joint,
      view,
      side,
      aspectRatio: result?.aspectRatio,
      formExercise: formExercise ?? undefined,
      wideStance: isWideStanceExercise(exerciseName),
      slowMotion,
    });
    if (!built.ok) {
      toast({
        variant: 'destructive',
        title:
          built.problem === 'too_few_reps'
            ? t(
                'repCounting.review.tooFewReps',
                'At least {{min}} clear reps are needed',
                { min: MIN_GUIDE_REPS }
              )
            : t('repCounting.review.tooSmall', 'That joint barely moved'),
      });
      return;
    }
    // Add reps to the guide saved for the angle being written, which is not
    // always the one "Add reps" was opened from.
    const destination =
      guideAction?.mode === 'add' && matchedGuide?.guide.kind === 'camera'
        ? matchedGuide.guide
        : null;
    if (destination) {
      if (destination.joint !== built.guide.joint) {
        setPendingMergeConfirm({ kind: 'joint_differs', built: built.guide });
        return;
      }
      const merged = mergeCameraGuides(destination, built.guide);
      if (merged.depthDiffers) {
        setPendingMergeConfirm({
          kind: 'depth_differs',
          built: built.guide,
          merged: merged.guide,
        });
        return;
      }
      await commitSave(merged.guide);
      return;
    }
    await commitSave(built.guide);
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

  const selectPart = (idx: number) => {
    const part = angleParts[idx];
    if (!part) return;
    setPendingMergeConfirm(null);
    setSelectedPartIdx(idx);
    setView(part.suggestedView);
    setEdited(null);
    setTrueCount(null);
    seek(part.startMs);
  };

  const overlay =
    playAsLive && formExercise && frame && frame.landmarks.length >= 33
      ? formOverlay(frame.landmarks, view, result?.aspectRatio)
      : null;

  // Movements without written checks show their joint angles as it plays.
  const jointIndex =
    jointReplay && frame
      ? indexAtTime(jointReplay.snapshots, frame.timeMs)
      : -1;
  const jointNow = jointReplay?.snapshots[jointIndex] ?? null;
  const markers =
    overlay?.markers ??
    (jointNow && frame && frame.landmarks.length >= 33
      ? jointOverlay(
          onlySide([frame], joint, side)[0]?.landmarks ?? frame.landmarks,
          joint,
          view
        )
      : []);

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

        <div className="space-y-2 rounded-md border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              {t('repCounting.guide.savedSection', 'Saved movement')}
            </span>
            {guides.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => remove.mutate(guides.map((g) => g.id))}
              >
                {t('repCounting.guide.reset', 'Reset to default')}
              </Button>
            )}
          </div>
          {isLoading ? (
            <p className="text-muted-foreground text-xs" role="status">
              {t('repCounting.guide.loading', 'Loading saved movement…')}
            </p>
          ) : isError ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive"
              role="alert"
            >
              <span>
                {t(
                  'repCounting.guide.loadError',
                  'Could not load saved movement.'
                )}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refetch()}
              >
                {t('common.retry', 'Retry')}
              </Button>
            </div>
          ) : (
            (() => {
              const renderEntryCard = (entry: MovementGuideResponse) => {
                if (entry.guide.kind !== 'camera') return null;
                const facts = summarizeCameraGuide(
                  entry.guide,
                  entry.reps_taught,
                  entry.updated_at
                );
                const dateText = entry.updated_at
                  ? formatDate(entry.updated_at)
                  : '';
                return (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-start justify-between gap-2 rounded border bg-muted/20 p-2.5 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="font-medium">
                        {viewName[entry.guide.view]} ·{' '}
                        {t('repCounting.guide.learned', '{{count}} reps', {
                          count: entry.reps_taught,
                        })}
                        {dateText ? ` · ${dateText}` : ''}
                      </div>
                      {renderGuideFacts(facts)}
                      {entry.reps_taught < 5 && (
                        <div className="text-muted-foreground">
                          {t(
                            'repCounting.guide.lowRepsHint',
                            'Learned from only {{reps}} reps. Add reps to make it more reliable.',
                            { reps: entry.reps_taught }
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setGuideAction({ mode: 'add', existing: entry });
                          if (entry.view !== 'wrist') setView(entry.view);
                          if (entry.guide.kind === 'camera') {
                            setJoint(entry.guide.joint);
                          }
                          fileInputRef.current?.click();
                        }}
                      >
                        {t('repCounting.guide.addReps', 'Add reps')}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setGuideAction({ mode: 'replace', existing: entry });
                          if (entry.view !== 'wrist') setView(entry.view);
                          if (entry.guide.kind === 'camera') {
                            setJoint(entry.guide.joint);
                          }
                          fileInputRef.current?.click();
                        }}
                      >
                        {t('repCounting.guide.replace', 'Replace')}
                      </Button>
                      {confirmDeleteId === entry.id ? (
                        <div className="flex items-center gap-1.5">
                          <span className="text-destructive font-medium">
                            {t(
                              'repCounting.guide.confirmDelete',
                              'Delete this movement guide?'
                            )}
                          </span>
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              remove.mutate([entry.id]);
                            }}
                          >
                            {t('common.delete', 'Delete')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            {t('common.cancel', 'Cancel')}
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDeleteId(entry.id)}
                        >
                          {t('common.delete', 'Delete')}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              };
              if (formExercise) {
                return (
                  <div className="space-y-2">
                    {(['front', 'side'] as const).map((slotView) => {
                      const entry = cameraGuides.find(
                        (g) => g.view === slotView
                      );
                      if (entry) return renderEntryCard(entry);
                      // A video from in front is often read as diagonal, so
                      // that guide already fills the front slot.
                      if (
                        slotView === 'front' &&
                        cameraGuides.some((g) => g.view === 'diagonal')
                      ) {
                        return null;
                      }
                      return (
                        <div
                          key={slotView}
                          className="rounded border border-dashed px-2.5 py-2 text-xs text-muted-foreground"
                        >
                          {t(
                            'repCounting.guide.angleNotTaught',
                            '{{view}}: not taught yet',
                            { view: viewName[slotView] }
                          )}
                        </div>
                      );
                    })}
                    {cameraGuides
                      .filter((g) => g.view === 'diagonal')
                      .map(renderEntryCard)}
                  </div>
                );
              }
              if (cameraGuides.length === 0) {
                return (
                  <div className="rounded border border-dashed px-2.5 py-2 text-xs text-muted-foreground">
                    {saved?.kind === 'camera'
                      ? t(
                          'repCounting.guide.summary',
                          'Taught from {{count}} reps. Joint: {{joint}}. Filmed from: {{view}}.',
                          {
                            count: saved.reps,
                            joint: jointName[saved.joint],
                            view: viewName[saved.view],
                          }
                        )
                      : t('repCounting.guide.noneYet', 'Not taught yet')}
                  </div>
                );
              }
              return (
                <div className="space-y-2">
                  {cameraGuides.map(renderEntryCard)}
                </div>
              );
            })()
          )}
        </div>

        {guideAction && (
          <div className="flex items-center justify-between rounded-md border bg-muted/40 px-3 py-2 text-xs">
            <span className="font-medium">
              {guideAction.mode === 'add'
                ? t(
                    'repCounting.guide.addingTo',
                    'Adding reps to {{view}} guide',
                    {
                      view:
                        guideAction.existing.view !== 'wrist'
                          ? viewName[guideAction.existing.view]
                          : guideAction.existing.view,
                    }
                  )
                : t(
                    'repCounting.guide.replacingGuide',
                    'Replacing {{view}} guide',
                    {
                      view:
                        guideAction.existing.view !== 'wrist'
                          ? viewName[guideAction.existing.view]
                          : guideAction.existing.view,
                    }
                  )}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setGuideAction(null);
                setPendingMergeConfirm(null);
              }}
            >
              {t('common.cancel', 'Cancel')}
            </Button>
          </div>
        )}

        {guides.length > 0 && !result ? (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              {t('repCounting.video.addAnother', 'Add another video')}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void choose(file);
              }}
            />
          </div>
        ) : (
          <div className="space-y-1">
            <label className="text-sm font-medium block">
              {t(
                'repCounting.video.chooseReps',
                '{{min}} clear reps per angle are enough to start. 5 to 10 is better.',
                { min: MIN_GUIDE_REPS }
              )}
              <Input
                ref={fileInputRef}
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
            {guides.length === 0 && (
              <p className="text-xs text-muted-foreground">
                {formExercise
                  ? t(
                      'repCounting.video.whatItGivesForm',
                      'Builds your rep-counting guide, plus live form checks and Play as live.'
                    )
                  : t(
                      'repCounting.video.whatItGivesCount',
                      'Builds your rep-counting guide.'
                    )}
              </p>
            )}
          </div>
        )}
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
                  {overlay?.lines.map((line) => (
                    <line
                      key={line.key}
                      x1={line.x1}
                      y1={line.y1}
                      x2={line.x2}
                      y2={line.y2}
                      vectorEffect="non-scaling-stroke"
                      stroke={line.key === 'centre' ? 'white' : '#62f08a'}
                      strokeWidth={1.5}
                      strokeDasharray={
                        line.key === 'centre' ? '3 6' : undefined
                      }
                    />
                  ))}
                  {frame && frame.landmarks.length >= 33 && (
                    <PoseDrawing
                      landmarks={frame.landmarks}
                      joint={joint}
                      offChecks={
                        playAsLive && livePlayback.fSnap
                          ? livePlayback.fSnap.checks
                              .filter((c) => c.state === 'off')
                              .map((c) => c.id)
                          : undefined
                      }
                    />
                  )}
                </svg>
                {markers.map((marker) => {
                  // Out to its own side of the body, so numbers stay apart.
                  const centre = overlay?.lines.find(
                    (line) => line.key === 'centre'
                  );
                  const out = marker.x < (centre?.x1 ?? 0.5) ? -1 : 1;
                  return (
                    <span
                      key={marker.id}
                      aria-hidden="true"
                      className="pointer-events-none absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#62f08a] text-xs font-bold text-[#101722]"
                      style={{
                        left: `${(marker.x + out * 0.08) * 100}%`,
                        top: `${marker.y * 100}%`,
                      }}
                    >
                      {marker.number}
                    </span>
                  );
                })}
              </div>
            </div>
            <HeightGraph
              points={graphPoints}
              marks={marks}
              unclear={analysis.unclear}
              cursorMs={frame?.timeMs}
              onSeek={seek}
              label={t(
                'repCounting.jointReadings.graph',
                'Joint angle over time'
              )}
            />
            {formExercise && !noticeAccepted && !noticeDeclined && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-2">
                <div className="font-semibold">
                  {t(
                    'repCounting.form.safetyNotice.title',
                    'Use this as a reference only.'
                  )}
                </div>
                <p>
                  {t(
                    'repCounting.form.safetyNotice.body',
                    'These cues are estimates from your camera. They can be wrong or miss a problem, and following them blindly could lead to injury. The app cannot see a rounded back or tell whether a lift is safe for you. Learn the movement from a qualified trainer. Ask a doctor or physiotherapist first if you have an injury or health condition. Stop if you feel pain.'
                  )}
                </p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      try {
                        localStorage.setItem(
                          FORM_NOTICE_KEY,
                          String(FORM_NOTICE_VERSION)
                        );
                      } catch {
                        // Ignore storage errors.
                      }
                      setNoticeAccepted(true);
                      if (liveRequested) startLive();
                    }}
                  >
                    {t('repCounting.form.safetyNotice.confirm', 'Got it')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setNoticeDeclined(true);
                      setLiveRequested(false);
                      setPlayAsLive(false);
                    }}
                  >
                    {t('repCounting.form.safetyNotice.decline', 'Not now')}
                  </Button>
                </div>
              </div>
            )}
            {formExercise && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant="default"
                    size="sm"
                    onClick={() => {
                      if (!noticeAccepted) {
                        setNoticeDeclined(false);
                        setLiveRequested(true);
                        return;
                      }
                      if (playAsLive) {
                        setPlayAsLive(false);
                        video.current?.pause();
                        return;
                      }
                      startLive();
                    }}
                  >
                    {playAsLive
                      ? t('repCounting.review.stopLive', 'Stop live view')
                      : t('repCounting.review.playAsLive', 'Play as live')}
                  </Button>
                  <span className="text-muted-foreground">
                    {t(
                      'repCounting.review.playAsLiveDesc',
                      'Replays your video with the live rep count and form checks'
                    )}
                  </span>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={slowMotion}
                      onChange={(e) => setSlowMotion(e.target.checked)}
                    />
                    {t(
                      'repCounting.review.slowMotion',
                      'Was this slow motion?'
                    )}
                  </label>
                </div>
                <span className="text-muted-foreground">
                  {t(
                    'repCounting.form.safetyNotice.shortLine',
                    'Estimates only. Stop if it hurts.'
                  )}
                </span>
              </div>
            )}
            {playAsLive && livePlayback.fSnap && (
              <div className="rounded-md border bg-muted/20 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {phaseLabel(livePlayback.fSnap.phase)} ·{' '}
                    {t('repCounting.guide.learned', '{{count}} reps', {
                      count: livePlayback.cSnap?.count ?? 0,
                    })}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {livePlayback.fSnap.checks.map((c) => (
                      <span
                        key={c.id}
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${
                          c.state === 'off'
                            ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                            : c.state === 'ok'
                              ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                              : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {c.state === 'off' && (
                          <AlertTriangle
                            className="h-3 w-3 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span>{checkLabel(c.id)}</span>
                        {c.state === 'off' && (
                          <span className="font-semibold">
                            · {t('repCounting.form.offState', 'Off')}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
                {/* Always there, so the page does not jump when a cue comes. */}
                <div
                  className={`min-h-9 rounded px-3 py-2 text-sm font-semibold text-amber-700 dark:text-amber-300 ${
                    livePlayback.fSnap.latestCue ? 'bg-amber-500/20' : ''
                  }`}
                >
                  {livePlayback.fSnap.latestCue
                    ? cueText(livePlayback.fSnap.latestCue.id)
                    : null}
                </div>
                {livePlayback.readings && formExercise && (
                  <FormReadingsPanel
                    exercise={formExercise}
                    readings={livePlayback.readings}
                    reps={livePlayback.fSnap.finishedReps}
                    unit={measurementUnit}
                    checkLabel={checkLabel}
                  />
                )}
              </div>
            )}
            {jointReplay && jointNow && (
              <div className="space-y-3 rounded-md border p-3 text-xs">
                <JointReadingsPanel joint={joint} readings={jointNow} />
              </div>
            )}
            {angleParts.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span>
                  {t(
                    'repCounting.review.twoAnglesTitle',
                    'This video shows more than one camera angle. Pick one part to save:'
                  )}
                </span>
                {angleParts.map((part, idx) => (
                  <Button
                    key={part.startMs}
                    size="sm"
                    variant={selectedPartIdx === idx ? 'default' : 'outline'}
                    onClick={() => selectPart(idx)}
                  >
                    {t(
                      'repCounting.review.anglePart',
                      'Part {{num}} ({{view}})',
                      { num: idx + 1, view: viewName[part.suggestedView] }
                    )}
                  </Button>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p className="text-lg font-semibold" role="status">
                {t(
                  'repCounting.review.counted',
                  'We counted {{count}} reps. Is that right?',
                  { count: analysis.marksMs.length }
                )}
              </p>
              <label className="text-sm">
                {t('repCounting.review.trueCount', 'Reps you did')}
                <Input
                  type="number"
                  min={1}
                  value={count}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setTrueCount(next);
                    if (next !== marks.length) setAdjust(true);
                  }}
                  className="mt-1 w-24"
                />
              </label>
            </div>
            {marks.length !== count && (
              <p className="text-sm text-destructive" role="alert">
                {t(
                  'repCounting.review.mismatch',
                  'You did {{done}} but {{marked}} are marked. Add or remove marks.',
                  { done: count, marked: marks.length }
                )}
              </p>
            )}

            <Button
              variant="ghost"
              size="sm"
              className="self-start justify-self-start"
              aria-expanded={adjust}
              onClick={() => setAdjust(!adjust)}
            >
              {t('repCounting.review.adjust', 'Adjust')}
              <ChevronDown
                className={`ml-1 h-4 w-4 ${adjust ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </Button>

            {adjust && (
              <>
                <div>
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
                    disabled={
                      !!activePart &&
                      (playheadMs < activePart.startMs ||
                        playheadMs > activePart.endMs)
                    }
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
                  <Button variant="outline" onClick={exportFile}>
                    {t('repCounting.export.title', 'Export recording')}
                  </Button>
                </div>
              </>
            )}
            {guideAction?.mode === 'replace' &&
              guideAction.existing.guide.kind === 'camera' &&
              (() => {
                const candidate = buildCameraGuide(activeFrames, marks, {
                  ...defaults,
                  joint,
                  view,
                  side,
                  aspectRatio: result.aspectRatio,
                  formExercise: formExercise ?? undefined,
                  wideStance: isWideStanceExercise(exerciseName),
                  slowMotion,
                });
                if (!candidate.ok) return null;
                const prevFacts = summarizeCameraGuide(
                  guideAction.existing.guide,
                  guideAction.existing.guide.reps ?? 0,
                  guideAction.existing.updated_at
                );
                const nextFacts = summarizeCameraGuide(
                  candidate.guide,
                  candidate.guide.reps ?? marks.length,
                  new Date().toISOString()
                );
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-md border p-3 text-xs">
                    <div className="space-y-1">
                      <div className="font-semibold">
                        {t('repCounting.guide.previousGuide', 'Previous guide')}
                      </div>
                      {renderGuideFacts(prevFacts)}
                    </div>
                    <div className="space-y-1">
                      <div className="font-semibold">
                        {t('repCounting.guide.newGuide', 'New guide')}
                      </div>
                      {renderGuideFacts(nextFacts)}
                    </div>
                  </div>
                );
              })()}
            {pendingMergeConfirm && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-2">
                <div className="font-semibold">
                  {pendingMergeConfirm.kind === 'joint_differs'
                    ? t(
                        'repCounting.guide.jointDiffersTitle',
                        'Different joint tracked'
                      )
                    : t(
                        'repCounting.guide.depthDiffersTitle',
                        'Depth changed noticeably'
                      )}
                </div>
                <p>
                  {pendingMergeConfirm.kind === 'joint_differs'
                    ? t(
                        'repCounting.guide.jointDiffersBody',
                        'This video tracks a different joint than your saved guide. Replace the saved guide instead?'
                      )
                    : t(
                        'repCounting.guide.depthDiffersBody',
                        'Your depth changed noticeably from the saved guide. Add these reps anyway or replace the guide?'
                      )}
                </p>
                <div className="flex flex-wrap gap-2">
                  {pendingMergeConfirm.merged && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={save.isPending}
                      onClick={() => {
                        const next = pendingMergeConfirm.merged!;
                        setPendingMergeConfirm(null);
                        void commitSave(next);
                      }}
                    >
                      {t('repCounting.guide.addReps', 'Add reps')}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    disabled={save.isPending}
                    onClick={() => {
                      const next = pendingMergeConfirm.built;
                      setPendingMergeConfirm(null);
                      void commitSave(next);
                    }}
                  >
                    {t('repCounting.guide.replace', 'Replace')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setPendingMergeConfirm(null)}
                  >
                    {t('common.cancel', 'Cancel')}
                  </Button>
                </div>
              </div>
            )}
            {savedFeedback && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs"
                role="status"
              >
                <span className="font-medium">{savedFeedback.text}</span>
                {(() => {
                  const nextIdx = angleParts.findIndex(
                    (part, idx) =>
                      idx !== selectedPartIdx &&
                      part.suggestedView !== savedFeedback.view &&
                      !cameraGuides.some((g) => g.view === part.suggestedView)
                  );
                  if (nextIdx === -1) return null;
                  const nextView = angleParts[nextIdx]?.suggestedView;
                  if (!nextView) return null;
                  return (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSavedFeedback(null);
                        selectPart(nextIdx);
                      }}
                    >
                      {t(
                        'repCounting.review.nowSaveView',
                        'Now save {{view}}',
                        {
                          view: viewName[nextView],
                        }
                      )}
                    </Button>
                  );
                })()}
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                onClick={() => void onSave()}
                disabled={
                  marks.length !== count ||
                  save.isPending ||
                  savedKey === saveKey
                }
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
