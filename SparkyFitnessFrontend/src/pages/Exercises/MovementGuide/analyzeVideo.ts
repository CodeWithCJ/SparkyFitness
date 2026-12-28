import type { PoseFrame } from '@workspace/shared';
import type { PoseWorkerReply, PoseWorkerRequest } from './poseWorker';

export const MAX_VIDEO_SECONDS = 120;
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const FRAMES_PER_SECOND = 15;
const LONGEST_SIDE = 640;

export type VideoProblem = 'too_long' | 'cannot_open' | 'tracker_failed';

export class VideoError extends Error {
  constructor(readonly problem: VideoProblem) {
    super(problem);
  }
}

export interface VideoResult {
  frames: PoseFrame[];
  aspectRatio: number;
}

function openVideo(url: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  return new Promise((resolve, reject) => {
    video.onloadeddata = () => resolve(video);
    video.onerror = () => reject(new VideoError('cannot_open'));
  });
}

/** Reads a video from disk frame by frame, without uploading any of it. */
export async function analyzeVideo(
  url: string,
  onProgress: (share: number) => void,
  signal: AbortSignal
): Promise<VideoResult> {
  const video = await openVideo(url);
  // The dialog may have closed while the video was opening.
  if (signal.aborted) return { frames: [], aspectRatio: 1 };
  if (video.duration > MAX_VIDEO_SECONDS) throw new VideoError('too_long');

  const worker = new Worker(new URL('./poseWorker.ts', import.meta.url), {
    type: 'module',
  });
  const ask = (request: PoseWorkerRequest, transfer: Transferable[] = []) =>
    new Promise<PoseWorkerReply>((resolve, reject) => {
      const fail = () => reject(new VideoError('tracker_failed'));
      worker.onerror = fail;
      worker.onmessage = (event: MessageEvent<PoseWorkerReply>) =>
        event.data.type === 'error' ? fail() : resolve(event.data);
      signal.addEventListener('abort', fail, { once: true });
      worker.postMessage(request, transfer);
    });

  try {
    await ask({
      type: 'load',
      wasmPath: '/pose/wasm',
      modelPath: '/pose/pose_landmarker_full.task',
    });
    const scale = Math.min(
      1,
      LONGEST_SIDE / Math.max(video.videoWidth, video.videoHeight)
    );
    const frames: PoseFrame[] = [];
    const step = 1 / FRAMES_PER_SECOND;
    for (let time = 0; time < video.duration; time += step) {
      if (signal.aborted) break;
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
        video.currentTime = time + 0.001;
      });
      const bitmap = await createImageBitmap(video, {
        resizeWidth: Math.round(video.videoWidth * scale),
        resizeHeight: Math.round(video.videoHeight * scale),
      });
      const answer = await ask(
        { type: 'frame', bitmap, timeMs: Math.round(time * 1000) + 1 },
        [bitmap]
      );
      if (answer.type === 'frame') frames.push(answer.frame);
      onProgress(time / video.duration);
    }
    return { frames, aspectRatio: video.videoWidth / video.videoHeight };
  } finally {
    worker.terminate();
    video.removeAttribute('src');
  }
}
