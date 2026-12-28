import '@testing-library/jest-dom';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  FEATURE_KEYS,
  OPTIONAL_FEATURES,
  type FeatureChoices,
} from '@workspace/shared';
import { featureChoicesKeys } from '@/api/keys/settings';
import {
  getFeatureChoices,
  updateFeatureChoices,
} from '@/api/Settings/featureChoices';
import { TrackingStep } from '@/components/Onboarding/TrackingStep';

jest.mock('@/api/Settings/featureChoices', () => ({
  getFeatureChoices: jest.fn(),
  updateFeatureChoices: jest.fn(),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
    i18n: { language: 'en', resolvedLanguage: 'en' },
  }),
}));

const updateMock = updateFeatureChoices as jest.Mock;

function renderStep(feature_choices: FeatureChoices = {}) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  client.setQueryData(featureChoicesKeys.all, { feature_choices });
  const onContinue = jest.fn();
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <TrackingStep onContinue={onContinue} />
    </QueryClientProvider>
  );
  return { onContinue, unmount };
}

const box = (name: string) => screen.getByRole('checkbox', { name });
const press = (name: string) => screen.getByRole('button', { name });

describe('Onboarding step: What do you want to track?', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    (getFeatureChoices as jest.Mock).mockResolvedValue({ feature_choices: {} });
    updateMock.mockResolvedValue({ feature_choices: {} });
  });

  it('offers every feature that is on by default and has a choice, all ticked', () => {
    renderStep();

    const offered = FEATURE_KEYS.filter(
      (key) =>
        OPTIONAL_FEATURES[key].storage === 'choices' &&
        OPTIONAL_FEATURES[key].defaultEnabled &&
        // Decoration, not something a person tracks.
        key !== 'seasonal'
    );
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.map((item) => item.id).sort()).toEqual(
      offered.map((key) => `onboarding-tracking-${key}`).sort()
    );
    boxes.forEach((item) => expect(item).toBeChecked());
  });

  it('saves nothing when nothing was changed', () => {
    const { onContinue } = renderStep();

    fireEvent.click(press('Continue'));

    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('saves nothing for a box ticked again before continuing', () => {
    const { onContinue } = renderStep();

    fireEvent.click(box('Fasting'));
    fireEvent.click(box('Fasting'));
    fireEvent.click(press('Continue'));

    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('turns only the unticked features off, on the website and in the app', async () => {
    const { onContinue } = renderStep();

    fireEvent.click(box('Medications'));
    fireEvent.click(box('Recipe book'));
    fireEvent.click(box('Fasting'));
    fireEvent.click(press('Continue'));

    await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][0]).toEqual({
      web: { medications: false, fasting: false, recipeBook: false },
      mobile: { medications: false, fasting: false, recipeBook: false },
    });
  });

  it('leaves the answers behind on Skip this step', () => {
    const { onContinue } = renderStep();

    fireEvent.click(box('Medications'));
    fireEvent.click(press('Skip this step'));

    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('starts from the current choices and keeps the untouched ones', async () => {
    const { onContinue } = renderStep({
      web: { oralCare: false },
      mobile: { oralCare: false },
    });
    expect(box('Oral care')).not.toBeChecked();

    fireEvent.click(box('Symptoms'));
    fireEvent.click(press('Continue'));

    await waitFor(() => expect(onContinue).toHaveBeenCalled());
    expect(updateMock.mock.calls[0][0]).toEqual({
      web: { symptoms: false },
      mobile: { symptoms: false },
    });
  });

  it.each<[string, FeatureChoices, string, FeatureChoices]>([
    [
      'the website',
      { mobile: { mindfulness: false } },
      'Currently off in the mobile app',
      { mobile: { mindfulness: true } },
    ],
    [
      'the mobile app',
      { web: { mindfulness: false } },
      'Currently off on the website',
      { web: { mindfulness: true } },
    ],
  ])(
    'shows a feature that is on only on %s as mixed until it is answered',
    async (_where, choices, hint, patch) => {
      const { onContinue } = renderStep(choices);
      expect(box('Mindfulness')).toBePartiallyChecked();
      expect(screen.getByText(hint)).toBeInTheDocument();

      fireEvent.click(press('Continue'));
      expect(onContinue).toHaveBeenCalledTimes(1);
      expect(updateMock).not.toHaveBeenCalled();

      fireEvent.click(box('Mindfulness'));
      expect(box('Mindfulness')).toBeChecked();
      expect(screen.queryByText(hint)).not.toBeInTheDocument();
      fireEvent.click(press('Continue'));

      await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(2));
      expect(updateMock.mock.calls[0][0]).toEqual(patch);
    }
  );

  it('stays on the step with the answers when saving fails', async () => {
    updateMock.mockRejectedValue(new Error('offline'));
    const { onContinue } = renderStep();

    fireEvent.click(box('Routines'));
    fireEvent.click(press('Continue'));

    await waitFor(() => expect(press('Continue')).toBeEnabled());
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
    expect(box('Routines')).not.toBeChecked();
  });

  it('cannot be changed or sent twice while it saves', async () => {
    let finish!: (value: { feature_choices: FeatureChoices }) => void;
    updateMock.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const { onContinue } = renderStep();

    fireEvent.click(box('Routines'));
    fireEvent.click(press('Continue'));

    expect(await screen.findByText('Saving...')).toBeDisabled();
    fireEvent.click(press('Saving...'));
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(press('Skip this step')).toBeDisabled();
    expect(box('Fasting')).toBeDisabled();

    await act(async () => finish({ feature_choices: {} }));
    await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
  });

  it('does not move on when the save ends after the step was left', async () => {
    let finish!: (value: { feature_choices: FeatureChoices }) => void;
    updateMock.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const { onContinue, unmount } = renderStep();

    fireEvent.click(box('Routines'));
    fireEvent.click(press('Continue'));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    unmount();

    await act(async () => {
      finish({ feature_choices: {} });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(onContinue).not.toHaveBeenCalled();
  });
});
