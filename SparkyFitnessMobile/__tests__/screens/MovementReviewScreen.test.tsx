import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { PoseFrame, PoseLandmark } from '@workspace/shared';
import MovementReviewScreen from '../../src/screens/MovementReviewScreen';
import { holdRecording } from '../../src/services/repRecordingHolder';
import { initializeI18n } from '../../src/localization/i18n';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import { FORM_SAFETY_NOTICE_VERSION } from '../../src/utils/formFeedbackCopy';
import type { RootStackScreenProps } from '../../src/types/navigation';

const mockMutateAsync = jest.fn();

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ getQueryData: () => undefined }),
}));
jest.mock('../../src/hooks/useBodyHeightCm', () => ({
  useBodyHeightCm: () => null,
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: undefined }),
}));

jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/hooks/useMovementGuides', () => ({
  movementGuidesQueryKey: ['movement-guides'],
  useMovementGuideMutations: () => ({
    save: { mutateAsync: mockMutateAsync, isPending: false },
  }),
}));
const mockPlayer = {
  playing: false,
  currentTime: 0,
  pause: jest.fn(),
  play: jest.fn(),
};
jest.mock('expo-video', () => ({
  useVideoPlayer: () => mockPlayer,
  VideoView: 'VideoView',
}));
jest.mock('../../src/services/formSpeech', () => ({
  speakFormCue: jest.fn(),
  speakFormRepCount: jest.fn(),
  stopFormSpeech: jest.fn(),
}));
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

function makePoseLandmarks(
  view: 'front' | 'side',
  kneeAngleDeg: number
): PoseLandmark[] {
  const pts: PoseLandmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 1,
  }));
  const shoulderSpread = view === 'front' ? 0.14 : 0.02;
  const hipSpread = view === 'front' ? 0.11 : 0.02;
  const rad = ((180 - kneeAngleDeg) * Math.PI) / 180;
  const hipY = view === 'front' ? 0.5 + 0.15 * Math.sin(rad) : 0.5;
  const kneeOut = 0.22 * Math.sin(rad);

  // Shoulders (11, 12)
  pts[11] = { x: 0.5 - shoulderSpread, y: hipY - 0.25, z: 0, visibility: 1 };
  pts[12] = { x: 0.5 + shoulderSpread, y: hipY - 0.25, z: 0, visibility: 1 };
  // Hips (23, 24)
  pts[23] = { x: 0.5 - hipSpread, y: hipY, z: 0, visibility: 1 };
  pts[24] = { x: 0.5 + hipSpread, y: hipY, z: 0, visibility: 1 };
  // Knees (25, 26)
  pts[25] = {
    x: 0.5 - hipSpread + (view === 'side' ? kneeOut : -kneeOut),
    y: 0.72,
    z: 0,
    visibility: 1,
  };
  pts[26] = {
    x: 0.5 + hipSpread + kneeOut,
    y: 0.72,
    z: 0,
    visibility: 1,
  };
  // Ankles (27, 28)
  pts[27] = { x: 0.5 - hipSpread, y: 0.9, z: 0, visibility: 1 };
  pts[28] = { x: 0.5 + hipSpread, y: 0.9, z: 0, visibility: 1 };
  // Heels (29, 30) & Foot index (31, 32)
  pts[29] = { x: 0.5 - hipSpread, y: 0.93, z: 0, visibility: 1 };
  pts[30] = { x: 0.5 + hipSpread, y: 0.93, z: 0, visibility: 1 };
  pts[31] = { x: 0.5 - hipSpread + 0.05, y: 0.93, z: 0, visibility: 1 };
  pts[32] = { x: 0.5 + hipSpread + 0.05, y: 0.93, z: 0, visibility: 1 };
  return pts;
}

function makeTwoPartRecording(): PoseFrame[] {
  const frames: PoseFrame[] = [];
  let t = 0;
  const addPhase = (view: 'front' | 'side', reps: number) => {
    for (let i = 0; i < 12; i += 1) {
      frames.push({ timeMs: t, landmarks: makePoseLandmarks(view, 175) });
      t += 66;
    }
    for (let r = 0; r < reps; r += 1) {
      for (let i = 0; i < 38; i += 1) {
        const s = i / 38;
        const deg = 175 - Math.sin(Math.PI * s) * 95;
        frames.push({ timeMs: t, landmarks: makePoseLandmarks(view, deg) });
        t += 66;
      }
    }
    for (let i = 0; i < 12; i += 1) {
      frames.push({ timeMs: t, landmarks: makePoseLandmarks(view, 175) });
      t += 66;
    }
  };
  addPhase('front', 6);
  addPhase('side', 6);
  return frames;
}

type Props = RootStackScreenProps<'MovementReview'>;
const renderReview = (
  params?: Partial<Props['route']['params']>,
  goBack = jest.fn()
) =>
  render(
    <MovementReviewScreen
      navigation={
        {
          navigate: jest.fn(),
          goBack,
        } as unknown as Props['navigation']
      }
      route={
        {
          params: {
            exerciseId: '11111111-1111-4111-8111-111111111111',
            exerciseName: 'Back Squat',
            videoUri: 'file:///tmp/sample.mp4',
            ...params,
          },
        } as unknown as Props['route']
      }
    />
  );

beforeAll(async () => {
  await initializeI18n();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockPlayer.currentTime = 0;
  useAppPreferencesStore.getState().setFormSafetyNoticeVersion(0);
  useAppPreferencesStore.getState().setFormCuesEnabled(true);
  holdRecording({
    frames: makeTwoPartRecording(),
    aspectRatio: 0.5625,
    source: 'video',
    videoUri: 'file:///tmp/sample.mp4',
  });
});

it('gates Play as live behind safety notice, shows phase panel on accept, and seeks + restarts on part 2', () => {
  renderReview();

  // Two parts are offered
  expect(screen.getByText(/Part 1/)).toBeTruthy();
  const part2Btn = screen.getByText(/Part 2/);
  expect(part2Btn).toBeTruthy();

  // Pressing Play as live before accepting shows the safety notice modal
  fireEvent.press(screen.getByText('Play as live'));
  expect(screen.getByText('Use this as a reference only.')).toBeTruthy();
  expect(screen.queryByText(/0 reps/)).toBeNull();

  // Accepting opens Play as live phase panel
  fireEvent.press(screen.getByText('Got it'));
  expect(screen.getByText(/0 reps/)).toBeTruthy();
  expect(screen.getByText('Start')).toBeTruthy();
  expect(screen.getByText('Down')).toBeTruthy();
  expect(screen.getByText('Bottom')).toBeTruthy();
  expect(screen.getByText('Up')).toBeTruthy();

  // Choosing Part 2 seeks video to part 2 start and resets count to 0
  fireEvent.press(part2Btn);
  expect(mockPlayer.currentTime).toBeGreaterThan(1);
  expect(screen.getByText(/0 reps/)).toBeTruthy();
});

it('starts Add reps on a Front card as Front and prompts to replace when joint differs', () => {
  const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  renderReview({
    mode: 'add',
    existingGuide: {
      id: 'g-1',
      exercise_id: '11111111-1111-4111-8111-111111111111',
      source: 'camera',
      view: 'front',
      reps_taught: 5,
      updated_at: '2026-12-31T00:00:00.000Z',
      guide: {
        kind: 'camera',
        version: 1,
        joint: 'hip',
        sideRule: 'together',
        startsAt: 'straight',
        minSwing: 40,
        view: 'front',
        range: { low: 80, high: 170 },
        repMs: 2400,
        reps: 5,
      },
    },
  });

  // Starts with Front view selected from existingGuide
  expect(screen.getAllByText('Front').length).toBeGreaterThan(0);

  // Open Adjust to switch joint to Knee (different from existingGuide.guide.joint === 'hip')
  fireEvent.press(screen.getByText('Adjust'));
  fireEvent.press(screen.getByText('Knee'));
  fireEvent.press(screen.getByText('Save as my guide'));

  expect(alertSpy).toHaveBeenCalledWith(
    'Different joint selected',
    expect.any(String),
    expect.any(Array)
  );
  expect(mockMutateAsync).not.toHaveBeenCalled();
});

it('plays the live view without stopping the video on every frame', () => {
  jest.useFakeTimers();
  try {
    useAppPreferencesStore
      .getState()
      .setFormSafetyNoticeVersion(FORM_SAFETY_NOTICE_VERSION);
    renderReview();
    fireEvent.press(screen.getByText('Play as live'));
    expect(mockPlayer.play).toHaveBeenCalledTimes(1);

    for (let tick = 1; tick <= 20; tick += 1) {
      mockPlayer.currentTime = tick * 0.2;
      act(() => {
        jest.advanceTimersByTime(200);
      });
    }
    expect(mockPlayer.play).toHaveBeenCalledTimes(1);
    expect(mockPlayer.pause).not.toHaveBeenCalled();
    // 4 seconds in, the first made-up rep is done.
    expect(screen.getByText(/1 rep\b/)).toBeTruthy();

    fireEvent.press(screen.getByText('Stop live view'));
    expect(mockPlayer.pause).toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('stays open to save the other angle, then leaves', async () => {
  const goBack = jest.fn();
  mockMutateAsync.mockResolvedValue({});
  renderReview({}, goBack);

  await act(async () => {
    fireEvent.press(screen.getByText('Save as my guide'));
  });
  expect(mockMutateAsync).toHaveBeenCalledTimes(1);
  expect(goBack).not.toHaveBeenCalled();

  fireEvent.press(screen.getByText('Now save Side'));
  await act(async () => {
    fireEvent.press(screen.getByText('Save as my guide'));
  });
  expect(mockMutateAsync).toHaveBeenCalledTimes(2);
  expect(mockMutateAsync.mock.calls[1][0].view).toBe('side');
  expect(goBack).toHaveBeenCalledTimes(1);
});

jest.mock('../../src/hooks/useExerciseMovementType', () => ({
  useExerciseMovementType: () => null,
}));
