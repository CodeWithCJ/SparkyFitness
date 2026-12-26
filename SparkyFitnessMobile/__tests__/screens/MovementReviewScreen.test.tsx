import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import MovementReviewScreen from '../../src/screens/MovementReviewScreen';
import { holdRecording } from '../../src/services/repRecordingHolder';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';

jest.mock('../../src/components/repCounting/BodyFigure3D', () => () => null);
const mockUseVideoPlayer = jest.fn((_uri: string | null) => ({}));
jest.mock('expo-video', () => ({
  VideoView: () => null,
  useVideoPlayer: (uri: string | null) => mockUseVideoPlayer(uri),
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/hooks/useMovementGuides', () => ({
  useMovementGuideMutations: () => ({
    save: { mutateAsync: jest.fn(), isPending: false },
  }),
}));

type Props = RootStackScreenProps<'MovementReview'>;

beforeAll(async () => {
  await initializeI18n();
});

beforeEach(() => {
  holdRecording({
    exerciseId: '11111111-1111-4111-8111-111111111111',
    exerciseName: 'Back squat',
    exercise: 'squat',
    frames: [],
    aspectRatio: 0.5625,
    confirmedReps: 6,
  });
});

const renderScreen = () =>
  render(
    <MovementReviewScreen
      navigation={{ goBack: jest.fn() } as unknown as Props['navigation']}
      route={
        {
          params: { exerciseId: '11111111-1111-4111-8111-111111111111' },
        } as unknown as Props['route']
      }
    />
  );

it('will not save until the marks match the reps done', () => {
  renderScreen();
  expect(
    screen.getByText('You did 6 but 0 are marked. Add or remove marks.')
  ).toBeTruthy();
  expect(screen.getByText('Save as my guide')).toBeDisabled();
});

it('lets the person correct the number of reps they did', () => {
  renderScreen();
  fireEvent.press(screen.getByLabelText('One rep less'));
  expect(
    screen.getByText('You did 5 but 0 are marked. Add or remove marks.')
  ).toBeTruthy();
});

it('shows a picked video beside the figure, and none for a camera set', () => {
  renderScreen();
  expect(screen.queryByLabelText('Your video')).toBeNull();

  holdRecording({
    exerciseName: 'Back squat',
    exercise: 'squat',
    frames: [],
    aspectRatio: 0.5625,
    confirmedReps: null,
    videoUri: 'file:///cache/squat.mp4',
  });
  renderScreen();
  expect(screen.getByLabelText('Your video')).toBeTruthy();
  expect(mockUseVideoPlayer).toHaveBeenLastCalledWith(
    'file:///cache/squat.mp4'
  );
});
