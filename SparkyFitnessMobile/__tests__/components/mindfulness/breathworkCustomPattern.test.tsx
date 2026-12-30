import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BreathworkModal } from '../../../src/components/mindfulness/BreathworkModal';
import { initializeI18n } from '../../../src/localization/i18n';

jest.mock('../../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});

const mockSavePattern = jest.fn((body: { name: string }) =>
  Promise.resolve({ id: 'new', ...body })
);
let mockCanSave = true;
jest.mock('../../../src/hooks/useBreathingPatterns', () => ({
  useBreathingPatterns: () => ({
    patterns: [
      {
        id: 'p1',
        name: 'Evening',
        inhale: 3,
        hold_in: 0,
        exhale: 7,
        hold_out: 0,
      },
    ],
    canSave: mockCanSave,
    savePattern: mockSavePattern,
    deletePattern: jest.fn(),
    isSaving: false,
  }),
}));

const metrics = {
  insets: { top: 0, bottom: 0, left: 0, right: 0 },
  frame: { x: 0, y: 0, width: 390, height: 844 },
};
const onSave = jest.fn((..._args: unknown[]) => Promise.resolve());
const show = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <BreathworkModal visible onClose={jest.fn()} onSave={onSave} />
    </SafeAreaProvider>
  );
const wait = (seconds: number) =>
  act(() => {
    jest.advanceTimersByTime(seconds * 1000);
  });

describe('BreathworkModal patterns', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });
  beforeEach(() => {
    mockCanSave = true;
    jest.clearAllMocks();
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('paces a custom pattern through a pause and logs it', async () => {
    show();
    fireEvent.press(screen.getByText('Custom'));
    fireEvent.changeText(screen.getByLabelText('Inhale'), '1');
    fireEvent.press(screen.getByLabelText('Decrease Exhale'));
    fireEvent.press(screen.getByText('Start Breathing'));
    expect(screen.getByText('Inhale')).toBeTruthy();
    wait(1);
    expect(screen.getByText('Exhale')).toBeTruthy();
    wait(5);
    expect(screen.getByText('Inhale')).toBeTruthy();

    fireEvent.press(screen.getByText('Pause'));
    wait(10);
    fireEvent.press(screen.getByText('Resume'));
    wait(6);
    expect(screen.getByText('2')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByText('Finish & Save'));
    });
    expect(onSave).toHaveBeenCalledWith(12, 'breathwork', {
      key: 'custom',
      name: null,
      inhale: 1,
      hold_in: 0,
      exhale: 5,
      hold_out: 0,
    });
  });

  it('edits a saved pattern and saves it under its name', async () => {
    show();
    fireEvent.press(screen.getByText('Evening'));
    fireEvent.press(screen.getByText('Edit pattern'));
    fireEvent.press(screen.getByLabelText('Increase Hold after exhale'));
    await act(async () => {
      fireEvent.press(screen.getByText('Save'));
    });
    expect(mockSavePattern).toHaveBeenCalledWith({
      name: 'Evening',
      inhale: 3,
      hold_in: 0,
      exhale: 7,
      hold_out: 1,
    });
  });

  it('still takes a custom pattern when the server cannot keep any', () => {
    mockCanSave = false;
    show();
    fireEvent.press(screen.getByText('Custom'));
    expect(screen.getByLabelText('Inhale')).toBeTruthy();
    expect(screen.queryByLabelText('Pattern name')).toBeNull();
  });
});
