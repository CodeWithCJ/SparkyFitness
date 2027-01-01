import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  MIN_GUIDE_REPS,
  type MovementGuideResponse,
  type PoseFrame,
  type PoseLandmark,
  type SaveMovementGuideBody,
} from '@workspace/shared';
import MovementGuideDialog from '@/pages/Exercises/MovementGuide/MovementGuideDialog';
import { analyzeVideo } from '@/pages/Exercises/MovementGuide/analyzeVideo';

let mockGuides: MovementGuideResponse[] = [];
let mockQuery = { isLoading: false, isError: false };
const mockRefetch = jest.fn();
const mockSave = jest.fn();

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDate: (date: string) => date.slice(0, 10),
    measurementUnit: 'cm',
    timezone: 'UTC',
  }),
}));

jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useLatestCheckInMeasurements: () => ({ data: null }),
}));

jest.mock('@/hooks/Exercises/useMovementGuides', () => ({
  useMovementGuides: () => ({
    data: { guides: mockGuides },
    refetch: mockRefetch,
    ...mockQuery,
  }),
  useMovementGuideMutations: () => ({
    save: { mutateAsync: mockSave, isPending: false },
    remove: { mutate: jest.fn() },
  }),
}));
jest.mock('@/pages/Exercises/MovementGuide/analyzeVideo', () => ({
  MAX_VIDEO_BYTES: 500 * 1024 * 1024,
  VideoError: class extends Error {},
  analyzeVideo: jest.fn(),
}));

const point = (x: number, y: number): PoseLandmark => ({
  x,
  y,
  z: 0,
  visibility: 1,
});

/** A made-up body squatting; `bend` is 0 standing and 1 at the bottom. */
function body(view: 'front' | 'side', bend: number): PoseLandmark[] {
  const points = Array.from({ length: 33 }, () => point(0.5, 0.5));
  const shoulder = view === 'front' ? 0.18 : 0.02;
  const hip = view === 'front' ? 0.11 : 0.02;
  const hipY = 0.5 + 0.17 * bend;
  const kneeOut = 0.2 * bend;
  const pair = (left: number, half: number, y: number, move = 0) => {
    points[left] = point(0.5 - half + move, y);
    points[left + 1] = point(0.5 + half + move, y);
  };
  pair(11, shoulder, hipY - 0.25);
  pair(23, hip, hipY);
  pair(25, hip, 0.7, kneeOut);
  pair(27, hip, 0.9);
  pair(29, hip, 0.93);
  pair(31, hip, 0.93, 0.05);
  return points;
}

/** The front, then a cut to the side, `reps` squats in each. */
function twoAngles(reps: number): PoseFrame[] {
  const frames: PoseFrame[] = [];
  const add = (view: 'front' | 'side', bend: number) => {
    const landmarks = body(view, bend);
    frames.push({
      timeMs: frames.length * 66,
      landmarks,
      worldLandmarks: landmarks,
    });
  };
  for (const view of ['front', 'side'] as const) {
    for (let i = 0; i < 15; i++) add(view, 0);
    for (let i = 0; i < reps * 38; i++) {
      add(view, (1 - Math.cos((i / 38) * 2 * Math.PI)) / 2);
    }
    for (let i = 0; i < 15; i++) add(view, 0);
  }
  return frames;
}

const open = () =>
  render(
    <MovementGuideDialog
      exerciseId="ex-1"
      exerciseName="Barbell Squat"
      onClose={jest.fn()}
    />
  );

async function pick(reps: number) {
  (analyzeVideo as jest.Mock).mockResolvedValue({
    frames: twoAngles(reps),
    aspectRatio: 0.5625,
  });
  const input = document.querySelector('input[type="file"]')!;
  await act(async () => {
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'squat.mp4', { type: 'video/mp4' })] },
    });
  });
}

beforeEach(() => {
  mockGuides = [];
  mockQuery = { isLoading: false, isError: false };
  jest.clearAllMocks();
  localStorage.clear();
  URL.createObjectURL = jest.fn(() => 'blob:test');
  URL.revokeObjectURL = jest.fn();
  HTMLMediaElement.prototype.play = jest.fn().mockResolvedValue(undefined);
  HTMLMediaElement.prototype.pause = jest.fn();
  mockSave.mockImplementation(async (sent: SaveMovementGuideBody) => {
    mockGuides = [
      ...mockGuides.filter((g) => g.view !== sent.view),
      {
        ...sent,
        id: `guide-${sent.view}`,
        reps_taught: sent.guide.reps,
        updated_at: '2026-12-31T10:00:00.000Z',
      } as MovementGuideResponse,
    ];
  });
});

describe('MovementGuideDialog', () => {
  it('says which angles are not taught yet', () => {
    open();
    expect(screen.getByText('Front: not taught yet')).toBeTruthy();
    expect(screen.getByText('Side: not taught yet')).toBeTruthy();
  });

  it('never calls a loading or failed read "not taught"', () => {
    mockQuery = { isLoading: true, isError: false };
    const { unmount } = open();
    expect(screen.queryByText(/not taught yet/i)).toBeNull();
    unmount();

    mockQuery = { isLoading: false, isError: true };
    open();
    expect(screen.queryByText(/not taught yet/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mockRefetch).toHaveBeenCalled();
  });

  it('saves both angles of one video without a second upload', async () => {
    const { rerender } = open();
    await pick(MIN_GUIDE_REPS);
    const save = () =>
      act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: 'Save as my guide' })
        );
      });
    await save();
    fireEvent.click(screen.getByRole('button', { name: 'Now save Side' }));
    await save();

    expect(mockSave.mock.calls.map(([sent]) => sent.view)).toEqual([
      'front',
      'side',
    ]);
    for (const [sent] of mockSave.mock.calls) {
      expect(sent.guide.reps).toBe(MIN_GUIDE_REPS);
      expect(sent.guide.form).toBeDefined();
    }
    expect(analyzeVideo).toHaveBeenCalledTimes(1);

    rerender(
      <MovementGuideDialog
        exerciseId="ex-1"
        exerciseName="Barbell Squat"
        onClose={jest.fn()}
      />
    );
    expect(screen.queryByText(/not taught yet/i)).toBeNull();
    expect(screen.getAllByText(/Depth: hips drop/)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Now save/ })).toBeNull();
  });

  it('refuses fewer reps than the minimum', async () => {
    open();
    await pick(MIN_GUIDE_REPS - 1);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save as my guide' }));
    });
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('starts the replay only once the notice is accepted', async () => {
    open();
    await pick(MIN_GUIDE_REPS);
    fireEvent.click(screen.getByRole('button', { name: 'Play as live' }));
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Stop live view' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Stop live view' })).toBeTruthy();
  });
});
