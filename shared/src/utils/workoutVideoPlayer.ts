import { z } from 'zod';
import {
  advanceWorkoutVideo,
  type buildWorkoutVideoTimeline,
  type WorkoutVideoRange,
} from './workoutVideo.ts';

const playbackMessageSchema = z.object({
  workoutVideo: z.literal(true),
  token: z.string(),
  error: z.literal(true).optional(),
  seconds: z.number().finite().nonnegative().optional(),
  ended: z.boolean().optional(),
  ranges: z
    .array(
      z.object({
        start: z.number().finite().nonnegative(),
        end: z.number().finite().nonnegative(),
      })
    )
    .optional(),
});

export type WorkoutVideoPlaybackMessage = z.infer<typeof playbackMessageSchema>;

export function readWorkoutVideoPlaybackMessage(
  value: unknown,
  token: string
): WorkoutVideoPlaybackMessage | null {
  if (typeof value !== 'string') return null;
  try {
    const parsed = playbackMessageSchema.safeParse(JSON.parse(value));
    return parsed.success && parsed.data.token === token ? parsed.data : null;
  } catch {
    return null;
  }
}

export function createWorkoutVideoTracker() {
  let played: WorkoutVideoRange[] = [];
  const completed = new Set<string | number>();
  let hasEnded = false;

  return (
    timeline: ReturnType<typeof buildWorkoutVideoTimeline>,
    message: WorkoutVideoPlaybackMessage,
    exerciseKey: (index: number) => string | number
  ) => {
    const completedIndexes: number[] = [];
    for (const range of message.ranges ?? []) {
      const result = advanceWorkoutVideo(timeline, played, range);
      played = result.played;
      for (const index of result.completedIndexes) {
        const key = exerciseKey(index);
        if (!completed.has(key)) {
          completed.add(key);
          completedIndexes.push(index);
        }
      }
    }
    const ended = message.ended === true && !hasEnded;
    hasEnded = message.ended === true;
    return { completedIndexes, ended };
  };
}

/**
 * A small document shared by the web iframe and the native WebView. Dynamic
 * values are escaped for a JSON script literal. The URL is assigned to the
 * video element after it has been validated by the caller.
 */
export function buildWorkoutVideoDocument(
  url: string,
  origin: string,
  title: string,
  token: string
): string {
  const config = JSON.stringify({ url, origin, title, token }).replaceAll(
    '<',
    '\\u003c'
  );
  return `<!doctype html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src http: https:; frame-src 'none'; base-uri 'none'; form-action 'none'">
<style>
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #000; }
  video { width: 100%; height: 100%; display: block; border: 0; }
</style>
</head>
<body>
<script>
const config = ${config};
const send = (message) => {
  const json = JSON.stringify({ workoutVideo: true, token: config.token, ...message });
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(json);
  else window.parent.postMessage(json, config.origin);
};

const video = document.createElement('video');
video.controls = true;
video.playsInline = true;
video.preload = 'metadata';
video.src = config.url;
video.setAttribute('aria-label', config.title);
window.pauseWorkoutVideo = () => video.pause();
const publish = () => send({
  seconds: video.currentTime,
  ended: video.ended,
  ranges: Array.from({ length: video.played.length }, (_, i) => ({
    start: video.played.start(i), end: video.played.end(i),
  })),
});
for (const event of ['loadedmetadata', 'timeupdate', 'seeking', 'seeked', 'pause', 'ended']) {
  video.addEventListener(event, publish);
}
video.addEventListener("error", () => send({ error: true }));
document.body.append(video);
</script>
</body>
</html>`;
}
