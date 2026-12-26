/// <reference lib="webworker" />
import {
  FilesetResolver,
  PoseLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import type { PoseFrame } from '@workspace/shared';

/** Finds body points off the main thread. Pictures never leave the browser. */
export type PoseWorkerRequest =
  | { type: 'load'; wasmPath: string; modelPath: string }
  | { type: 'frame'; bitmap: ImageBitmap; timeMs: number };

export type PoseWorkerReply =
  | { type: 'ready' }
  | { type: 'frame'; frame: PoseFrame }
  | { type: 'error'; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
let landmarker: PoseLandmarker | null = null;

const toPoints = (points: NormalizedLandmark[] | undefined) =>
  (points ?? []).map(({ x, y, z, visibility }) => ({
    x,
    y,
    z,
    visibility: visibility ?? 0,
  }));

const reply = (message: PoseWorkerReply) => scope.postMessage(message);

scope.onmessage = async (event: MessageEvent<PoseWorkerRequest>) => {
  const message = event.data;
  try {
    if (message.type === 'load') {
      const files = await FilesetResolver.forVisionTasks(
        message.wasmPath,
        true
      );
      landmarker = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: message.modelPath, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numPoses: 1,
      });
      reply({ type: 'ready' });
      return;
    }
    const result = landmarker?.detectForVideo(message.bitmap, message.timeMs);
    message.bitmap.close();
    reply({
      type: 'frame',
      frame: {
        timeMs: message.timeMs,
        landmarks: toPoints(result?.landmarks[0]),
        worldLandmarks: toPoints(result?.worldLandmarks[0]),
      },
    });
  } catch (error) {
    reply({ type: 'error', message: String(error) });
  }
};
