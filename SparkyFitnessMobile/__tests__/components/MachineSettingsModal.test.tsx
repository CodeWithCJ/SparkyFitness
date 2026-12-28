import React from 'react';
import { Modal } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import MachineSettingsModal from '../../src/components/MachineSettingsModal';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardProvider: ({ children }: { children: React.ReactNode }) => children,
  KeyboardAvoidingView: ({ children }: { children: React.ReactNode }) =>
    children,
}));

const onCancel = jest.fn();
const onSubmit = jest.fn();

const renderModal = (saving = false) =>
  render(
    <MachineSettingsModal
      visible
      machineName="Chest press"
      initialNotes="Seat 4"
      saving={saving}
      onCancel={onCancel}
      onSubmit={onSubmit}
    />
  );

beforeAll(async () => {
  await initializeI18n();
});
beforeEach(() => {
  jest.clearAllMocks();
});

describe('MachineSettingsModal (#3990)', () => {
  it('starts from the saved settings and submits the edited text', () => {
    renderModal();
    expect(screen.getByText('Chest press')).toBeTruthy();
    fireEvent.changeText(screen.getByDisplayValue('Seat 4'), 'Seat 5');
    fireEvent.press(screen.getByText('Save'));
    expect(onSubmit).toHaveBeenCalledWith('Seat 5');
  });

  it('closes from Cancel, the backdrop and the system back action', () => {
    renderModal();
    fireEvent.press(screen.getByText('Cancel'));
    fireEvent.press(screen.getAllByLabelText('Cancel')[0]);
    screen.UNSAFE_getByType(Modal).props.onRequestClose();
    expect(onCancel).toHaveBeenCalledTimes(3);
  });

  it('stays open while the settings are being saved', () => {
    renderModal(true);
    fireEvent.press(screen.getAllByLabelText('Cancel')[0]);
    screen.UNSAFE_getByType(Modal).props.onRequestClose();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
