import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ManageSymptomsScreen from '../../src/screens/ManageSymptomsScreen';
import {
  useSymptomActions,
  useSymptomDefinitions,
} from '../../src/hooks/useSymptoms';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';

type ScreenProps = RootStackScreenProps<'ManageSymptoms'>;

jest.mock('../../src/hooks/useSymptoms', () => ({
  useSymptomActions: jest.fn(),
  useSymptomDefinitions: jest.fn(),
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
  useNativeIOSTabsActive: () => false,
}));

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

const mockNavigation = {
  setOptions: jest.fn(),
  goBack: jest.fn(),
  navigate: jest.fn(),
  dispatch: jest.fn(),
} as unknown as ScreenProps['navigation'];

const saveMutate = jest.fn();
const updateMutate = jest.fn();

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

const renderScreen = () =>
  render(
    <SafeAreaProvider initialMetrics={{ insets, frame }}>
      <ManageSymptomsScreen
        navigation={mockNavigation}
        route={{
          key: 'ManageSymptoms',
          name: 'ManageSymptoms',
          params: undefined,
        }}
      />
    </SafeAreaProvider>
  );

const definition = (over: Record<string, unknown>) => ({
  id: 'def-1',
  name: 'hay_fever',
  display_name: 'Hay fever',
  template: 'general',
  category: 'general',
  scale_type: '1-10',
  is_episodic: false,
  is_glp1_flagged: false,
  is_pinned: false,
  is_archived: false,
  sections: null,
  custom_field_defs: [],
  ...over,
});

describe('ManageSymptomsScreen', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [],
      isLoaded: true,
    });
    (useSymptomActions as jest.Mock).mockReturnValue({
      saveDefinition: { mutate: saveMutate },
      updateDefinition: { mutate: updateMutate },
    });
  });

  it('hides a built-in without a saved definition by saving it archived', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByLabelText('Hide Headache'));

    expect(saveMutate).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'headache', is_archived: true })
    );
  });

  it('hides a saved definition with an update', () => {
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      isLoaded: true,
      definitions: [definition({})],
    });
    const screen = renderScreen();

    fireEvent.press(screen.getByLabelText('Hide Hay fever'));

    expect(updateMutate).toHaveBeenCalledWith({
      id: 'def-1',
      body: { is_archived: true },
    });
  });

  it('lists a hidden symptom once, under Hidden, and shows it again', () => {
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      isLoaded: true,
      definitions: [definition({ is_archived: true })],
    });
    const screen = renderScreen();

    expect(screen.getAllByText('Hay fever')).toHaveLength(1);
    expect(screen.getByText('Hidden')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Show Hay fever'));
    expect(updateMutate).toHaveBeenCalledWith({
      id: 'def-1',
      body: { is_archived: false },
    });
  });

  it('sorts active and hidden symptoms by label while keeping pinned symptoms first', () => {
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      isLoaded: true,
      definitions: [
        definition({
          id: '1',
          name: 'zzz',
          display_name: 'Zzz',
          is_pinned: true,
        }),
        definition({ id: '2', name: 'ache', display_name: 'ache' }),
        definition({
          id: '3',
          name: 'rash',
          display_name: 'Rash',
          is_pinned: true,
        }),
        definition({
          id: '4',
          name: 'itching',
          display_name: 'Itching',
          is_archived: true,
        }),
        definition({
          id: '5',
          name: 'dizzy',
          display_name: 'dizzy',
          is_archived: true,
        }),
      ],
    });
    const screen = renderScreen();

    expect(
      screen
        .getAllByLabelText(/^Hide /)
        .slice(0, 4)
        .map((node) => node.props.accessibilityLabel)
    ).toEqual([
      'Hide Rash',
      'Hide Zzz',
      'Hide ache',
      'Hide Acid Reflux / GERD',
    ]);
    expect(
      screen
        .getAllByLabelText(/^Show /)
        .map((node) => node.props.accessibilityLabel)
    ).toEqual(['Show dizzy', 'Show Itching']);
  });

  it('does not hide a built-in before the saved definitions have loaded', () => {
    (useSymptomDefinitions as jest.Mock).mockReturnValue({
      definitions: [],
      isLoaded: false,
    });
    const screen = renderScreen();

    fireEvent.press(screen.getByLabelText('Hide Headache'));

    expect(saveMutate).not.toHaveBeenCalled();
  });
});
