import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import MovementGuideScreen from '../../src/screens/MovementGuideScreen';
import { holdRecording } from '../../src/services/repRecordingHolder';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';

let mockGuides: unknown[] = [];
const mockRemove = jest.fn();
// three.js does not load under Jest.
jest.mock('../../src/components/repCounting/BodyFigure3D', () => () => null);
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useFocusEffect: () => undefined,
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/hooks/useMovementGuides', () => ({
  useMovementGuides: () => ({ guides: mockGuides }),
  useMovementGuideMutations: () => ({ remove: { mutate: mockRemove } }),
}));
jest.mock('../../modules/pose-tracking', () => ({
  isPoseTrackingAvailable: true,
  poseTracking: {
    addListener: () => ({ remove: jest.fn() }),
    cancelAnalysis: jest.fn(),
    analyzeVideo: jest.fn(),
  },
  toPoseFrame: jest.fn(),
}));

const navigate = jest.fn();
type Props = RootStackScreenProps<'MovementGuide'>;
const renderScreen = () =>
  render(
    <MovementGuideScreen
      navigation={
        { navigate, goBack: jest.fn() } as unknown as Props['navigation']
      }
      route={
        {
          params: { exerciseId: 'e1', exerciseName: 'Back squat' },
        } as unknown as Props['route']
      }
    />
  );

beforeAll(async () => {
  await initializeI18n();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGuides = [];
  holdRecording(null);
});

it('says the exercise is not taught and offers nothing to export or reset', () => {
  renderScreen();
  expect(screen.getByText(/Not taught yet/)).toBeTruthy();
  expect(screen.getByText('Record or pick a video first')).toBeTruthy();
});

it('opens the camera to record a guide', () => {
  renderScreen();
  fireEvent.press(screen.getByText('Record'));
  expect(navigate).toHaveBeenCalledWith('RepCamera', {
    exerciseId: 'e1',
    exerciseName: 'Back squat',
    teach: true,
  });
});

it('asks before removing the saved guides', () => {
  const alert = jest.spyOn(Alert, 'alert');
  mockGuides = [
    { id: 'g1', source: 'camera', reps_taught: 9, guide: { kind: 'camera' } },
  ];
  renderScreen();
  expect(screen.getByText('Learned from 9 reps')).toBeTruthy();

  fireEvent.press(screen.getByText('Reset to default'));
  expect(mockRemove).not.toHaveBeenCalled();
  alert.mock.calls[0][2]?.[1].onPress?.();
  expect(mockRemove).toHaveBeenCalledWith(mockGuides);
});
