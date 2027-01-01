import React from 'react';
import { Alert, Linking, Share } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { initializeI18n } from '../../src/localization';
import {
  LiveShareRunningCard,
  LiveShareSetupCard,
  type LiveShareChoice,
} from '../../src/components/recording/LiveShareCard';
import {
  startLiveShare,
  stopLiveShare,
  useLiveShare,
  type LiveShare,
} from '../../src/services/liveShareService';

jest.mock('../../src/services/liveShareService', () => ({
  cancelLiveShareCreation: jest.fn(),
  startLiveShare: jest.fn(),
  stopLiveShare: jest.fn(() => Promise.resolve(true)),
  useLiveShare: jest.fn(() => null),
}));

const link = (host: string): LiveShare => ({
  id: 'share-1',
  url: `https://${host}/live#token`,
  expiresAt: Date.now() + 3_600_000,
  serverConfigId: 'server-1',
  recordingId: null,
});
const off: LiveShareChoice = { enabled: false, hours: 4, showTrail: false };
const on: LiveShareChoice = { ...off, enabled: true };

const setup = (choice: LiveShareChoice, onChange = jest.fn()) =>
  render(
    <LiveShareSetupCard activity="run" choice={choice} onChange={onChange} />
  );

beforeAll(async () => {
  await initializeI18n('en');
});
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useLiveShare).mockReturnValue(null);
  jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

it('shows only the switch while off', () => {
  const screen = setup(off);
  expect(screen.getByTestId('live-share-switch').props.value).toBe(false);
  expect(screen.queryByText('Make the link and share it')).toBeNull();
});

it('says it is not an emergency service as soon as it is on', () => {
  expect(setup(on).getByText(/This is not an emergency service/)).toBeTruthy();
});

it('makes a link with the chosen limit and opens the share sheet', async () => {
  jest.mocked(startLiveShare).mockResolvedValue(link('fit.example.com'));
  const screen = setup({ ...on, hours: 8, showTrail: true });
  fireEvent.press(screen.getByText('Make the link and share it'));
  await waitFor(() => expect(Share.share).toHaveBeenCalledTimes(1));
  expect(startLiveShare).toHaveBeenCalledWith({
    activity: 'run',
    hours: 8,
    show_trail: true,
  });
  expect(Share.share).toHaveBeenCalledWith({
    message: 'Follow my live location: https://fit.example.com/live#token',
  });
});

it('warns before sharing a home network address', async () => {
  const share = link('192.168.1.20');
  jest.mocked(startLiveShare).mockResolvedValue(share);
  const screen = setup(on);
  fireEvent.press(screen.getByText('Make the link and share it'));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
  expect(Share.share).not.toHaveBeenCalled();
  const buttons = jest.mocked(Alert.alert).mock.calls[0]?.[2];
  buttons?.find(({ text }) => text === 'Open the link myself')?.onPress?.();
  expect(Linking.openURL).toHaveBeenCalledWith(share.url);
});

it('stops the link when switched off', () => {
  jest.mocked(useLiveShare).mockReturnValue(link('fit.example.com'));
  const onChange = jest.fn();
  const screen = setup(on, onChange);
  fireEvent(screen.getByTestId('live-share-switch'), 'valueChange', false);
  expect(stopLiveShare).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith(off);
});

it('marks a recording that is shared, with a way to stop', () => {
  expect(render(<LiveShareRunningCard />).toJSON()).toBeNull();
  jest.mocked(useLiveShare).mockReturnValue(link('fit.example.com'));
  const screen = render(<LiveShareRunningCard />);
  expect(screen.getByText('Sharing your live location')).toBeTruthy();
  fireEvent.press(screen.getByTestId('live-share-stop'));
  expect(stopLiveShare).toHaveBeenCalledTimes(1);
});
