import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MfaRequirementGate from '../../src/components/MfaRequirementGate';
import { useMfaRequirement } from '../../src/hooks/useMfaRequirement';
import { mfaStatusQueryKey } from '../../src/hooks/queryKeys';

jest.mock('../../src/hooks/useMfaRequirement', () => ({
  useMfaRequirement: jest.fn(),
}));
jest.mock('../../src/screens/MfaSetupScreen', () => {
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ onDone }: { onDone: () => void }) => (
      <View>
        <Text>setup screen</Text>
        <Pressable onPress={onDone}>
          <Text>finish setup</Text>
        </Pressable>
      </View>
    ),
  };
});

const mockUseMfaRequirement = jest.mocked(useMfaRequirement);
const server = (id: string) => ({ id }) as never;
const status = (enrolled: boolean, required = true) => ({
  required,
  enrolled,
  emailCodesAvailable: false,
});

function renderGate(queryClient = new QueryClient()) {
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <MfaRequirementGate>
        <Text>the app</Text>
      </MfaRequirementGate>
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, again: () => view.rerender(tree()), queryClient };
}

beforeEach(() => jest.clearAllMocks());

describe('MfaRequirementGate', () => {
  it('opens the app while nothing is known', () => {
    mockUseMfaRequirement.mockReturnValue({
      status: null,
      activeConfig: server('a'),
    });
    renderGate();
    expect(screen.getByText('the app')).toBeTruthy();
  });

  it('opens the app when the requirement is off or the account is set up', () => {
    mockUseMfaRequirement.mockReturnValue({
      status: status(false, false),
      activeConfig: server('a'),
    });
    const { again } = renderGate();
    expect(screen.getByText('the app')).toBeTruthy();
    mockUseMfaRequirement.mockReturnValue({
      status: status(true),
      activeConfig: server('a'),
    });
    again();
    expect(screen.getByText('the app')).toBeTruthy();
  });

  it('shows only the setup screen for an account that must set it up', () => {
    mockUseMfaRequirement.mockReturnValue({
      status: status(false),
      activeConfig: server('a'),
    });
    renderGate();
    expect(screen.getByText('setup screen')).toBeTruthy();
    expect(screen.queryByText('the app')).toBeNull();
  });

  it('stays on the setup screen after the account is set up, until it is done', () => {
    mockUseMfaRequirement.mockReturnValue({
      status: status(false),
      activeConfig: server('a'),
    });
    const queryClient = new QueryClient();
    queryClient.setQueryData(mfaStatusQueryKey, status(false));
    const { again } = renderGate(queryClient);

    mockUseMfaRequirement.mockReturnValue({
      status: status(true),
      activeConfig: server('a'),
    });
    again();
    expect(screen.getByText('setup screen')).toBeTruthy();

    fireEvent.press(screen.getByText('finish setup'));
    expect(screen.getByText('the app')).toBeTruthy();
    expect(queryClient.getQueryData(mfaStatusQueryKey)).toEqual(status(true));
  });

  it('keeps the setup screen when the connection drops partway', () => {
    mockUseMfaRequirement.mockReturnValue({
      status: status(false),
      activeConfig: server('a'),
    });
    const { again } = renderGate();
    expect(screen.getByText('setup screen')).toBeTruthy();
    mockUseMfaRequirement.mockReturnValue({
      status: null,
      activeConfig: server('a'),
    });
    again();
    expect(screen.getByText('setup screen')).toBeTruthy();
    expect(screen.queryByText('the app')).toBeNull();
  });

  it('lets go when the requirement is turned off meanwhile', () => {
    mockUseMfaRequirement.mockReturnValue({
      status: status(false),
      activeConfig: server('a'),
    });
    const { again } = renderGate();
    mockUseMfaRequirement.mockReturnValue({
      status: status(false, false),
      activeConfig: server('a'),
    });
    again();
    expect(screen.getByText('the app')).toBeTruthy();
  });

  it('does not carry the setup screen over to another server', () => {
    mockUseMfaRequirement.mockReturnValue({
      status: status(false),
      activeConfig: server('a'),
    });
    const { again } = renderGate();
    mockUseMfaRequirement.mockReturnValue({
      status: status(true),
      activeConfig: server('b'),
    });
    again();
    expect(screen.getByText('the app')).toBeTruthy();
  });
});
