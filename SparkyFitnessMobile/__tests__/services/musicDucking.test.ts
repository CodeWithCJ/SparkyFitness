import { AppState, Platform } from 'react-native';
import * as Speech from 'expo-speech';
import {
  createAudioPlayer,
  setAudioModeAsync,
  setIsAudioActiveAsync,
} from 'expo-audio';
import {
  __resetSoundsForTests,
  beginCueDucking,
  endCueDucking,
  playIntervalCue,
  startIntervalAudioSession,
  startRecordingCueSession,
  stopIntervalAudioSession,
} from '../../src/services/sounds';
import { __resetSpeechForTests, speakGuided } from '../../src/services/speech';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';

const mockSetAudioMode = setAudioModeAsync as jest.MockedFunction<
  typeof setAudioModeAsync
>;
const mockSetActive = setIsAudioActiveAsync as jest.MockedFunction<
  typeof setIsAudioActiveAsync
>;
const mockSpeak = Speech.speak as jest.MockedFunction<typeof Speech.speak>;
// Registered once, when sounds.ts loads.
const appStateListeners = jest
  .mocked(AppState.addEventListener)
  .mock.calls.map(([, listener]) => listener);

describe('music ducking during cues (#1560)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    __resetAppPreferencesStoreForTests();
    __resetSoundsForTests();
    __resetSpeechForTests();
    mockSetAudioMode.mockClear();
    mockSetActive.mockClear();
    mockSpeak.mockClear();
    Object.defineProperty(AppState, 'currentState', {
      get: () => 'active',
      configurable: true,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('never touches the audio session while the setting is off', async () => {
    await startIntervalAudioSession();
    mockSetAudioMode.mockClear();
    expect(beginCueDucking()).toBe(false);
    playIntervalCue('work');
    jest.advanceTimersByTime(5000);
    await Promise.resolve();
    expect(mockSetAudioMode).not.toHaveBeenCalled();
    expect(mockSetActive).not.toHaveBeenCalled();
  });

  it('ducks for a cue, then restores mixing without deactivating audio', async () => {
    useAppPreferencesStore.getState().setDuckMusicDuringCues(true);
    await startIntervalAudioSession();
    mockSetAudioMode.mockClear();

    playIntervalCue('work');
    expect(mockSetAudioMode).toHaveBeenLastCalledWith({
      playsInSilentMode: true,
      interruptionMode: 'duckOthers',
    });

    await jest.advanceTimersByTimeAsync(1200 + 600);
    expect(mockSetAudioMode).toHaveBeenLastCalledWith({
      playsInSilentMode: true,
      interruptionMode: 'mixWithOthers',
    });
    // Deactivating would pause and block the next cue; expo-audio releases
    // the session itself once its players finish.
    expect(mockSetActive).not.toHaveBeenCalled();
  });

  it('ducks once for overlapping cues and restores after the last', async () => {
    useAppPreferencesStore.getState().setDuckMusicDuringCues(true);
    expect(beginCueDucking()).toBe(true);
    expect(beginCueDucking()).toBe(true);
    endCueDucking();
    await jest.advanceTimersByTimeAsync(1000);
    expect(
      mockSetAudioMode.mock.calls.filter(
        ([mode]) => mode.interruptionMode === 'duckOthers'
      )
    ).toHaveLength(1);
    endCueDucking();
    await jest.advanceTimersByTimeAsync(600);
    expect(mockSetAudioMode).toHaveBeenLastCalledWith(
      expect.objectContaining({ interruptionMode: 'mixWithOthers' })
    );
    // An extra release is harmless.
    endCueDucking();
  });

  it('ducks while a guided line is spoken', async () => {
    useAppPreferencesStore.getState().setDuckMusicDuringCues(true);
    useAppPreferencesStore.getState().setGuidedWorkoutEnabled(true);
    speakGuided(['Bench press, set one']);
    // The first cue waits for the installed voices to be read.
    await jest.advanceTimersByTimeAsync(0);
    const options = mockSpeak.mock.calls[0][1]!;
    options.onStart?.();
    expect(mockSetAudioMode).toHaveBeenLastCalledWith(
      expect.objectContaining({ interruptionMode: 'duckOthers' })
    );
    options.onDone?.();
    await jest.advanceTimersByTimeAsync(600);
    expect(mockSetAudioMode).toHaveBeenLastCalledWith(
      expect.objectContaining({ interruptionMode: 'mixWithOthers' })
    );
  });

  it("a stopped session's cue timer can't release the next session's cue", async () => {
    useAppPreferencesStore.getState().setDuckMusicDuringCues(true);
    await startIntervalAudioSession();
    playIntervalCue('work'); // its release is due in 1200 ms
    await stopIntervalAudioSession();
    await startIntervalAudioSession();
    mockSetAudioMode.mockClear();
    expect(beginCueDucking()).toBe(true); // a new, still-playing cue
    await jest.advanceTimersByTimeAsync(2000);
    expect(mockSetAudioMode).not.toHaveBeenCalledWith(
      expect.objectContaining({ interruptionMode: 'mixWithOthers' })
    );
  });

  describe('holding Android audio focus with a silent loop', () => {
    const originalOS = Platform.OS;
    const mockCreatePlayer = jest.mocked(createAudioPlayer);
    beforeEach(() => {
      Platform.OS = 'android';
      mockCreatePlayer.mockClear();
      useAppPreferencesStore.getState().setDuckMusicDuringCues(true);
    });
    afterEach(() => {
      Platform.OS = originalOS;
    });

    it('plays while a cue is spoken and stops after it', async () => {
      beginCueDucking();
      await jest.advanceTimersByTimeAsync(0);
      const player = mockCreatePlayer.mock.results[0].value;
      expect(player.loop).toBe(true);
      expect(player.play).toHaveBeenCalledTimes(1);
      expect(player.pause).not.toHaveBeenCalled();
      endCueDucking();
      await jest.advanceTimersByTimeAsync(600);
      expect(player.pause).toHaveBeenCalledTimes(1);
    });

    it('does not start when the session stopped before the mode applied', async () => {
      beginCueDucking();
      await stopIntervalAudioSession();
      await jest.advanceTimersByTimeAsync(0);
      expect(mockCreatePlayer).not.toHaveBeenCalled();
    });

    it('stops when the session ends during a cue', async () => {
      beginCueDucking();
      await jest.advanceTimersByTimeAsync(0);
      const player = mockCreatePlayer.mock.results[0].value;
      await stopIntervalAudioSession();
      expect(player.pause).toHaveBeenCalledTimes(1);
    });

    it('restores the music without a timer while off screen', async () => {
      Object.defineProperty(AppState, 'currentState', {
        get: () => 'background',
        configurable: true,
      });
      beginCueDucking();
      await jest.advanceTimersByTimeAsync(0);
      const player = mockCreatePlayer.mock.results[0].value;
      endCueDucking();
      expect(player.pause).toHaveBeenCalledTimes(1);
    });

    it('keeps playing when the screen locks during a recording cue', async () => {
      await startRecordingCueSession();
      beginCueDucking();
      await jest.advanceTimersByTimeAsync(0);
      expect(mockSetAudioMode).toHaveBeenLastCalledWith({
        playsInSilentMode: true,
        interruptionMode: 'duckOthers',
        shouldPlayInBackground: true,
      });
      const player = mockCreatePlayer.mock.results[0].value;
      Object.defineProperty(AppState, 'currentState', {
        get: () => 'background',
        configurable: true,
      });
      appStateListeners.forEach((listener) => listener('background'));
      expect(player.pause).not.toHaveBeenCalled();
      endCueDucking();
      expect(player.pause).toHaveBeenCalledTimes(1);
    });

    it('keeps the music low between cues, but not once the screen locks', async () => {
      beginCueDucking();
      await jest.advanceTimersByTimeAsync(0);
      const player = mockCreatePlayer.mock.results[0].value;
      endCueDucking();
      beginCueDucking();
      endCueDucking();
      expect(player.pause).not.toHaveBeenCalled();
      appStateListeners.forEach((listener) => listener('background'));
      expect(player.pause).toHaveBeenCalledTimes(1);
    });

    it('is not used on iOS', async () => {
      Platform.OS = 'ios';
      beginCueDucking();
      await jest.advanceTimersByTimeAsync(0);
      expect(mockCreatePlayer).not.toHaveBeenCalled();
    });
  });
});
