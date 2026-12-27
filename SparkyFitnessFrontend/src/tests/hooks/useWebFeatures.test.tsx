import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  FeatureChoicesResponse,
  SharedCycleSettings,
} from '@workspace/shared';
import { cycleKeys, useUpsertCycleSettingsMutation } from '@/hooks/useCycle';
import {
  useCycleSwitch,
  useWebFeatures,
} from '@/hooks/Settings/useWebFeatures';
import { getSettings, putSettings } from '@/api/Cycle/cycleService';
import { getFeatureChoices } from '@/api/Settings/featureChoices';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('@/api/Cycle/cycleService', () => ({
  getSettings: jest.fn(),
  putSettings: jest.fn(),
}));

jest.mock('@/api/Settings/featureChoices', () => ({
  getFeatureChoices: jest.fn(),
  updateFeatureChoices: jest.fn(),
}));

let mockActingOnBehalf = false;
let mockSignedIn = true;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    isActingOnBehalf: mockActingOnBehalf,
    activeUserId: mockSignedIn ? 'user-1' : null,
  }),
}));

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

const getMock = getSettings as jest.Mock;
const putMock = putSettings as jest.Mock;
const getChoicesMock = getFeatureChoices as jest.Mock;

const cycleRow = (
  overrides: Partial<SharedCycleSettings> = {}
): SharedCycleSettings => ({
  enabled: true,
  mode: 'standard',
  luteal_phase_length: 14,
  birth_control_method: 'none',
  conditions: [],
  show_fertile_window: true,
  preferred_products: [],
  dismissed_prompts: [],
  terminology: 'default',
  discreet_mode: false,
  onboarded_at: '2026-10-01T00:00:00.000Z',
  ...overrides,
});

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const rendered = renderHook(
    () => ({ features: useWebFeatures(), cycle: useCycleSwitch() }),
    { wrapper }
  );
  return { ...rendered, client };
}

// Only the hook the chat button reaches on every page, the sign-in ones
// included; `useCycleSwitch` belongs to Settings, behind the sign-in.
function setupFeaturesOnly() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const rendered = renderHook(() => useWebFeatures(), { wrapper });
  return { ...rendered, client };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('useWebFeatures', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockActingOnBehalf = false;
    mockSignedIn = true;
    getChoicesMock.mockResolvedValue({ feature_choices: {} });
  });

  it('asks the server for nothing while nobody is signed in', async () => {
    mockSignedIn = false;
    getMock.mockResolvedValue(cycleRow());
    getChoicesMock.mockResolvedValue({
      feature_choices: { web: { labResults: false } },
    });
    const { result, client } = setupFeaturesOnly();
    // Let a request that should not have started show itself.
    await act(async () => {
      await Promise.resolve();
    });

    expect(getMock).not.toHaveBeenCalled();
    expect(getChoicesMock).not.toHaveBeenCalled();
    expect(client.getQueryState(cycleKeys.settings())?.fetchStatus).toBe(
      'idle'
    );
    expect(client.getQueryState(['featureChoices'])?.fetchStatus).toBe('idle');
    // Every feature is at its default, as while the choices load.
    expect(result.current.isEnabled('cycle')).toBe(false);
    expect(result.current.isEnabled('labResults')).toBe(true);
    expect(result.current.isEnabled('aiCoaches')).toBe(false);
    expect(result.current.hiddenCustomCategories.size).toBe(0);
  });

  it('reads the switches once someone signs in', async () => {
    mockSignedIn = false;
    getMock.mockResolvedValue(cycleRow());
    getChoicesMock.mockResolvedValue({
      feature_choices: { web: { labResults: false } },
    });
    const { result, rerender } = setupFeaturesOnly();
    expect(getMock).not.toHaveBeenCalled();
    expect(getChoicesMock).not.toHaveBeenCalled();

    mockSignedIn = true;
    rerender();

    await waitFor(() =>
      expect(result.current.isEnabled('labResults')).toBe(false)
    );
    await waitFor(() => expect(result.current.isEnabled('cycle')).toBe(true));
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(getChoicesMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no choice', {}, true],
    ['turned off on the website', { web: { labResults: false } }, false],
    [
      'turned off in the mobile app only',
      { mobile: { labResults: false } },
      true,
    ],
    ['turned back on', { web: { labResults: true } }, true],
  ] as const)(
    'lab results with %s',
    async (_label, feature_choices, expected) => {
      getMock.mockResolvedValue(null);
      getChoicesMock.mockResolvedValue({ feature_choices });
      const { result, client } = setup();
      await waitFor(() =>
        expect(client.getQueryState(['featureChoices'])?.status).toBe('success')
      );
      expect(result.current.features.isEnabled('labResults')).toBe(expected);
      expect(result.current.features.isExplicitlyOff('labResults')).toBe(
        !expected
      );
    }
  );

  it('keeps lab results on with a server older than Features', async () => {
    getMock.mockResolvedValue(null);
    getChoicesMock.mockResolvedValue(null);
    const { result, client } = setup();
    await waitFor(() =>
      expect(client.getQueryState(['featureChoices'])?.status).toBe('success')
    );
    expect(client.getQueryData(['featureChoices'])).toBeNull();
    expect(result.current.features.isEnabled('labResults')).toBe(true);
    expect(result.current.features.isExplicitlyOff('labResults')).toBe(false);
  });

  it('keeps lab results on while the choices load or after they fail', async () => {
    getMock.mockResolvedValue(null);
    const pending = deferred<FeatureChoicesResponse>();
    getChoicesMock.mockReturnValueOnce(pending.promise);
    const { result, client } = setup();
    expect(result.current.features.isEnabled('labResults')).toBe(true);

    getChoicesMock.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      await client.resetQueries({ queryKey: ['featureChoices'] });
    });
    await waitFor(() =>
      expect(client.getQueryState(['featureChoices'])?.status).toBe('error')
    );
    expect(result.current.features.isEnabled('labResults')).toBe(true);
  });

  it.each([
    ['on', cycleRow(), true],
    ['turned off', cycleRow({ enabled: false }), false],
    ['never set up (no row)', null, false],
  ])('cycle is %s', async (_label, row, expected) => {
    getMock.mockResolvedValue(row);
    const { result } = setup();
    await waitFor(() => expect(result.current.cycle.state).toBe('ready'));
    expect(result.current.features.isEnabled('cycle')).toBe(expected);
    expect(result.current.cycle.on).toBe(expected);
    expect(result.current.cycle.needsSetup).toBe(false);
  });

  it.each([
    ['turned off on purpose', cycleRow({ enabled: false }), true],
    ['on', cycleRow(), false],
    ['never set up (no row)', null, false],
  ])(
    'hides the reproductive Health categories only when cycle is %s',
    async (_label, row, hidden) => {
      getMock.mockResolvedValue(row);
      const { result } = setup();
      await waitFor(() => expect(result.current.cycle.state).toBe('ready'));
      const { isExplicitlyOff, hiddenCustomCategories } =
        result.current.features;
      expect(isExplicitlyOff('cycle')).toBe(hidden);
      expect(hiddenCustomCategories.has('menstruation_flow')).toBe(hidden);
      expect(hiddenCustomCategories.has('ovulation_test')).toBe(hidden);
    }
  );

  it.each([
    ['no choice', {}, true],
    ['turned off on the website', { web: { medications: false } }, false],
    [
      'turned off in the mobile app only',
      { mobile: { medications: false } },
      true,
    ],
  ] as const)(
    'medications with %s',
    async (_label, feature_choices, expected) => {
      getMock.mockResolvedValue(null);
      getChoicesMock.mockResolvedValue({ feature_choices });
      const { result, client } = setup();
      await waitFor(() =>
        expect(client.getQueryState(['featureChoices'])?.status).toBe('success')
      );
      const { isEnabled, isShown, hiddenCustomCategories } =
        result.current.features;
      expect(isEnabled('medications')).toBe(expected);
      expect(isShown('medications')).toBe(expected);
      // The GLP-1 check-in answers hide only while it is off on purpose.
      expect(hiddenCustomCategories.has('GLP Hunger')).toBe(!expected);
    }
  );

  it.each([
    ['no choice', {}, true],
    ['turned off on the website', { web: { symptoms: false } }, false],
    [
      'turned off in the mobile app only',
      { mobile: { symptoms: false } },
      true,
    ],
  ] as const)('symptoms with %s', async (_label, feature_choices, expected) => {
    getMock.mockResolvedValue(null);
    getChoicesMock.mockResolvedValue({ feature_choices });
    const { result, client } = setup();
    await waitFor(() =>
      expect(client.getQueryState(['featureChoices'])?.status).toBe('success')
    );
    const { isEnabled, isShown, isExplicitlyOff } = result.current.features;
    expect(isEnabled('symptoms')).toBe(expected);
    expect(isShown('symptoms')).toBe(expected);
    // The symptoms shown on Medications hide only while it is off on purpose.
    expect(isExplicitlyOff('symptoms')).toBe(!expected);
  });

  it('shows medications while the choices load', () => {
    getMock.mockResolvedValue(null);
    getChoicesMock.mockReturnValue(new Promise(() => {}));
    const { result } = setup();
    expect(result.current.features.isShown('medications')).toBe(true);
    expect(result.current.features.hiddenCustomCategories.size).toBe(0);
  });

  it("ignores the owner's choices while acting for them", async () => {
    mockActingOnBehalf = true;
    getMock.mockResolvedValue(cycleRow({ enabled: false }));
    getChoicesMock.mockResolvedValue({
      feature_choices: {
        web: {
          medications: false,
          labResults: false,
          symptoms: false,
          recipeBook: false,
        },
      },
    });
    const { result, client } = setup();
    await waitFor(() =>
      expect(client.getQueryState(['featureChoices'])?.status).toBe('success')
    );
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    const { isEnabled, isShown, isExplicitlyOff, hiddenCustomCategories } =
      result.current.features;
    // The owner's own switch is unchanged; what the delegate sees is not.
    expect(isEnabled('medications')).toBe(false);
    expect(isShown('medications')).toBe(true);
    expect(isEnabled('recipeBook')).toBe(false);
    expect(isShown('recipeBook')).toBe(true);
    expect(isShown('labResults')).toBe(true);
    expect(hiddenCustomCategories.size).toBe(0);
    // Nothing is off on purpose for the delegate, so the owner's symptoms
    // still show on Medications.
    expect(isEnabled('symptoms')).toBe(false);
    expect(isShown('symptoms')).toBe(true);
    expect(isExplicitlyOff('symptoms')).toBe(false);
  });

  it('hides nothing while cycle settings load', () => {
    getMock.mockReturnValue(new Promise(() => {}));
    const { result } = setup();
    expect(result.current.features.isExplicitlyOff('cycle')).toBe(false);
    expect(result.current.features.hiddenCustomCategories.size).toBe(0);
  });

  it('stays usable when a later refetch fails, with what loaded', async () => {
    getMock.mockResolvedValueOnce(cycleRow());
    const { result, client } = setup();
    await waitFor(() => expect(result.current.cycle.state).toBe('ready'));

    getMock.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      await client.refetchQueries({ queryKey: cycleKeys.settings() });
      // Lets the observers hear about the failed refetch.
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(client.getQueryState(cycleKeys.settings())?.status).toBe('error');
    expect(result.current.cycle.state).toBe('ready');
    expect(result.current.cycle.on).toBe(true);
  });

  it('keeps cycle off while its settings load or after they fail', async () => {
    const pending = deferred<SharedCycleSettings>();
    getMock.mockReturnValueOnce(pending.promise);
    const { result } = setup();
    expect(result.current.cycle.state).toBe('loading');
    expect(result.current.features.isEnabled('cycle')).toBe(false);

    act(() => result.current.cycle.setOn(true));
    expect(putMock).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve(cycleRow());
    });
    await waitFor(() => expect(result.current.cycle.on).toBe(true));
  });

  it('cannot be changed after a failed load, only retried', async () => {
    getMock.mockRejectedValueOnce(new Error('offline'));
    const { result } = setup();
    await waitFor(() => expect(result.current.cycle.state).toBe('loadFailed'));
    act(() => result.current.cycle.setOn(true));
    expect(putMock).not.toHaveBeenCalled();

    getMock.mockResolvedValueOnce(cycleRow({ enabled: false }));
    act(() => result.current.cycle.reload());
    await waitFor(() => expect(result.current.cycle.state).toBe('ready'));
  });

  it('cannot be changed while acting for someone else', async () => {
    mockActingOnBehalf = true;
    getMock.mockResolvedValue(null);
    const { result } = setup();
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(result.current.cycle.state).toBe('actingOnBehalf');
    act(() => result.current.cycle.setOn(true));
    expect(putMock).not.toHaveBeenCalled();
  });
});

describe('useCycleSwitch', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockActingOnBehalf = false;
    mockSignedIn = true;
  });

  it('turns cycle on without marking it set up, and opens the setup the first time', async () => {
    getMock.mockResolvedValue(null);
    putMock.mockResolvedValue(cycleRow({ onboarded_at: null }));
    const { result } = setup();
    await waitFor(() => expect(result.current.cycle.state).toBe('ready'));

    act(() => result.current.cycle.setOn(true));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/cycle'));
    expect(putMock).toHaveBeenCalledTimes(1);
    expect(putMock).toHaveBeenCalledWith({ enabled: true });
  });

  it('brings cycle back without the setup once it was set up', async () => {
    getMock
      .mockResolvedValueOnce(cycleRow({ enabled: false }))
      .mockResolvedValue(cycleRow());
    putMock.mockResolvedValue(cycleRow());
    const { result } = setup();
    await waitFor(() => expect(result.current.cycle.state).toBe('ready'));
    expect(result.current.cycle.on).toBe(false);

    act(() => result.current.cycle.setOn(true));

    await waitFor(() => expect(result.current.cycle.on).toBe(true));
    expect(putMock).toHaveBeenCalledWith({ enabled: true });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('turns cycle off with only `enabled`', async () => {
    getMock.mockResolvedValue(cycleRow());
    putMock.mockResolvedValue(cycleRow({ enabled: false }));
    const { result } = setup();
    await waitFor(() => expect(result.current.cycle.on).toBe(true));

    act(() => result.current.cycle.setOn(false));

    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith({ enabled: false })
    );
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('offers the setup while cycle is on but was never set up', async () => {
    getMock.mockResolvedValue(cycleRow({ onboarded_at: null }));
    const { result } = setup();
    await waitFor(() => expect(result.current.cycle.state).toBe('ready'));
    expect(result.current.cycle.needsSetup).toBe(true);
    act(() => result.current.cycle.openSetup());
    expect(mockNavigate).toHaveBeenCalledWith('/cycle');
  });

  it('ignores an answer that arrives after another account took over', async () => {
    getMock.mockResolvedValue(null);
    const answer = deferred<SharedCycleSettings>();
    putMock.mockReturnValueOnce(answer.promise);
    const { result, client } = setup();
    await waitFor(() => expect(result.current.cycle.state).toBe('ready'));

    act(() => result.current.cycle.setOn(true));
    await waitFor(() => expect(putMock).toHaveBeenCalled());
    // useAuth clears the cache when another account takes over.
    act(() => client.clear());
    await act(async () => {
      answer.resolve(cycleRow({ onboarded_at: null }));
    });

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(
      client.getQueryData<SharedCycleSettings | null>(cycleKeys.settings())
        ?.enabled
    ).toBeUndefined();
  });
});

describe('useUpsertCycleSettingsMutation', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockActingOnBehalf = false;
    mockSignedIn = true;
    getMock.mockResolvedValue(null);
  });

  function setupSave() {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    client.setQueryData(cycleKeys.settings(), cycleRow({ mode: 'standard' }));
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const rendered = renderHook(() => useUpsertCycleSettingsMutation(), {
      wrapper,
    });
    return { ...rendered, client };
  }

  it('shows a save for the account still on screen', async () => {
    putMock.mockResolvedValue(cycleRow({ mode: 'ttc' }));
    const { result, client } = setupSave();

    act(() => result.current.mutate({ mode: 'ttc' }));

    await waitFor(() =>
      expect(
        client.getQueryData<SharedCycleSettings>(cycleKeys.settings())?.mode
      ).toBe('ttc')
    );
  });

  it("doesn't show a save that answers after another account took over", async () => {
    const answer = deferred<SharedCycleSettings>();
    putMock.mockReturnValueOnce(answer.promise);
    const { result, client } = setupSave();

    act(() => result.current.mutate({ mode: 'ttc' }));
    await waitFor(() => expect(putMock).toHaveBeenCalled());
    // useAuth clears the cache when another account takes over.
    act(() => client.clear());
    await act(async () => {
      answer.resolve(cycleRow({ mode: 'ttc' }));
    });

    expect(client.getQueryData(cycleKeys.settings())).toBeUndefined();
  });
});
