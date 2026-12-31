import { AppState } from 'react-native';
import * as Speech from 'expo-speech';
import { getAppLocale } from '../localization';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { addLog } from './LogService';
import { beginCueDucking, endCueDucking } from './sounds';
import {
  loadSpeechVoices,
  resolveSpeechVoice,
  speechVoicesReady,
} from './speechVoice';

const CUE_STALE_MS = 1000;

let activeCueId = 0;
let speakingCue = false;
let duckingActive = false;

function releaseDucking(): void {
  if (!duckingActive) return;
  duckingActive = false;
  endCueDucking();
}

function speakLine(text: string, isCue: boolean): void {
  if (AppState.currentState !== 'active') return;
  const { guidedSpeechRate } = useAppPreferencesStore.getState();
  const locale = getAppLocale();
  const requestId = ++activeCueId;

  const dispatch = () => {
    if (requestId !== activeCueId) return;
    if (AppState.currentState !== 'active') return;
    const voice = resolveSpeechVoice(locale);
    if (isCue) {
      speakingCue = true;
      if (!duckingActive) {
        duckingActive = true;
        beginCueDucking();
      }
    }
    const finish = () => {
      if (isCue && requestId === activeCueId) {
        speakingCue = false;
        releaseDucking();
      }
    };
    try {
      Speech.speak(text, {
        ...(voice ? { voice } : { language: locale }),
        rate: guidedSpeechRate,
        onDone: finish,
        onStopped: finish,
        onError: () => {
          finish();
        },
      });
    } catch (error) {
      finish();
      addLog(`Form speech failed: ${String(error)}`, 'ERROR');
    }
  };

  if (speechVoicesReady()) {
    dispatch();
  } else {
    void loadSpeechVoices().then(dispatch).catch(dispatch);
  }
}

/**
 * Speaks the rep count if spoken cues are enabled and not muted, without
 * cutting off an active form cue.
 */
export function speakFormRepCount(count: number, muted: boolean): void {
  if (muted) return;
  if (speakingCue) return;
  speakLine(String(count), false);
}

/**
 * Speaks a form cue immediately, interrupting any active rep count.
 * Drops cues queued more than 1000 ms ago so the lifter never hears stale advice.
 */
export function speakFormCue(
  text: string,
  queuedAtMs: number,
  muted: boolean
): void {
  if (muted) return;
  if (!useAppPreferencesStore.getState().formSpokenCuesEnabled) return;
  if (Date.now() - queuedAtMs > CUE_STALE_MS) return;
  try {
    void Speech.stop();
  } catch {
    // Ignore stop errors before speaking the cue.
  }
  speakLine(text, true);
}

/** Stops any in-flight form speech and releases music ducking. */
export function stopFormSpeech(): void {
  activeCueId += 1;
  speakingCue = false;
  releaseDucking();
  try {
    void Speech.stop();
  } catch {
    // Ignore stop errors during teardown.
  }
}
