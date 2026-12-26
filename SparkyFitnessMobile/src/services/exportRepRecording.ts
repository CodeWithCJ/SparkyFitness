import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import {
  RECORDING_FORMAT,
  RECORDING_MAX_FRAMES,
  repRecordingSchema,
  toRecordingPoint,
} from '@workspace/shared';
import type { HeldRecording } from './repRecordingHolder';

/** Writes the movement numbers to a temporary file and opens the share sheet. */
export async function exportRepRecording(
  recording: HeldRecording
): Promise<void> {
  const payload = repRecordingSchema.parse({
    format: RECORDING_FORMAT,
    version: 1,
    kind: 'camera',
    exercise_name: recording.exerciseName.slice(0, 200),
    exercise: recording.exercise,
    confirmed_reps: recording.confirmedReps ?? 0,
    device_model: `${Platform.OS} ${Platform.Version}`,
    app_version: Constants.expoConfig?.version ?? 'unknown',
    frames: recording.frames.slice(0, RECORDING_MAX_FRAMES).map((frame) => ({
      t: frame.timeMs,
      p: frame.landmarks.map(toRecordingPoint),
      w: frame.worldLandmarks?.map(toRecordingPoint),
    })),
  });
  const file = new File(Paths.cache, 'sparky-rep-recording.json');
  file.create({ overwrite: true });
  file.write(JSON.stringify(payload));
  await Sharing.shareAsync(file.uri, { mimeType: 'application/json' });
}
