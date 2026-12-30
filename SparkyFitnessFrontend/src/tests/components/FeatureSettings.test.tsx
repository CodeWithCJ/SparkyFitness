import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import {
  FEATURE_KEYS,
  featureStorage,
  isFeatureOffered,
  type FeatureKey,
  type SharedCycleSettings,
} from '@workspace/shared';
import type { FeatureChoiceState } from '@/hooks/Settings/useFeatureChoices';
import type { CycleSwitchState } from '@/hooks/Settings/useWebFeatures';
import { Accordion, AccordionItem } from '@/components/ui/accordion';
import { FeatureSettings } from '@/pages/Settings/FeatureSettings';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: mockActingOnBehalf }),
}));

type CycleTabFields = Pick<SharedCycleSettings, 'mode' | 'discreet_mode'>;
let mockCycle: {
  on: boolean;
  state: CycleSwitchState;
  isPending: boolean;
  needsSetup: boolean;
  settings: CycleTabFields | null | undefined;
};
const mockSetOn = jest.fn();
const mockOpenSetup = jest.fn();
const mockReload = jest.fn();
let mockFeaturesOff = new Set<FeatureKey>();
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useCycleSwitch: () => ({
    ...mockCycle,
    setOn: mockSetOn,
    openSetup: mockOpenSetup,
    reload: mockReload,
  }),
  useWebFeatures: () => ({
    isEnabled: (key: FeatureKey) => !mockFeaturesOff.has(key),
  }),
}));

let mockChoice: { state: FeatureChoiceState; isPending: boolean };
const mockSetFeatureOn = jest.fn();
const mockReloadChoices = jest.fn();
jest.mock('@/hooks/Settings/useFeatureChoices', () => ({
  useSetWebFeatureChoice: () => ({
    ...mockChoice,
    setFeatureOn: mockSetFeatureOn,
    reload: mockReloadChoices,
  }),
}));

let mockAchievementsJoined = false;
const mockLeaveLeaderboard = jest.fn();
jest.mock('@/hooks/Achievements/useAchievements', () => ({
  useAchievementsStatus: () => ({ data: { enabled: true } }),
  useAchievementsOverview: (enabled: boolean) => ({
    data: enabled
      ? { leaderboard: { joined: mockAchievementsJoined } }
      : undefined,
  }),
  useLeaveAchievementLeaderboard: () => ({
    mutate: mockLeaveLeaderboard,
    isPending: false,
  }),
}));

// One row each for the features switched per platform (`feature_choices`)
// that this website offers.
const CHOICE_FEATURE_COUNT = FEATURE_KEYS.filter(
  (key) => featureStorage(key) === 'choices' && isFeatureOffered(key, 'web')
).length;

function renderSettings() {
  return render(
    <Accordion type="multiple" defaultValue={['features']}>
      <AccordionItem value="features">
        <FeatureSettings />
      </AccordionItem>
    </Accordion>,
    { wrapper: MemoryRouter }
  );
}

describe('FeatureSettings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    mockFeaturesOff = new Set();
    mockAchievementsJoined = false;
    mockChoice = { state: 'ready', isPending: false };
    mockCycle = {
      on: false,
      state: 'ready',
      isPending: false,
      needsSetup: false,
      settings: null,
    };
  });

  it('lists cycle under Health, with a switch that applies to both apps', () => {
    renderSettings();
    expect(screen.getByText('Health')).toBeInTheDocument();
    const toggle = screen.getByRole('switch', { name: 'Cycle' });
    expect(toggle).not.toBeChecked();
    expect(
      screen.getByText('One switch for the website and the mobile app.')
    ).toBeInTheDocument();
  });

  it('links the routines row to the editor while the feature is on', () => {
    renderSettings();

    expect(screen.getByRole('link', { name: 'Add a routine' })).toHaveAttribute(
      'href',
      '/settings?section=custom-categories&add=routine'
    );
  });

  it('drops the routines setup link while the feature is off', () => {
    mockFeaturesOff = new Set(['routines']);
    renderSettings();

    expect(
      screen.queryByRole('link', { name: 'Add a routine' })
    ).not.toBeInTheDocument();
  });

  it('turns cycle on', () => {
    renderSettings();
    fireEvent.click(screen.getByRole('switch', { name: 'Cycle' }));
    expect(mockSetOn).toHaveBeenCalledWith(true);
  });

  it('turns cycle off', () => {
    mockCycle = {
      ...mockCycle,
      on: true,
      settings: { mode: 'standard', discreet_mode: false },
    };
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Cycle' });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(mockSetOn).toHaveBeenCalledWith(false);
  });

  it.each(['loading', 'loadFailed'] as const)(
    'names nothing while cycle settings are %s, as discreet mode is not known yet',
    (state) => {
      mockCycle = { ...mockCycle, state, settings: undefined };
      const { container } = renderSettings();
      expect(
        screen.queryByRole('switch', { name: /cycle|wellness|pregnan/i })
      ).not.toBeInTheDocument();
      expect(container.textContent).not.toMatch(/cycle|period|fertil|pregnan/i);
    }
  );

  it('lists lab results under Health, on by default, for this website only', () => {
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Lab results' });
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    // One line per feature switched on this website only.
    expect(
      screen.getAllByText(
        'Only this website. The mobile app has its own switch.'
      )
    ).toHaveLength(CHOICE_FEATURE_COUNT);
    expect(
      screen.getByRole('switch', { name: 'Blood pressure' })
    ).toBeChecked();
  });

  it('lists medications under Health, on by default, for this website only', () => {
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Medications' });
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    expect(
      screen.getByText(
        'Medications, supplements and GLP-1 tracking. Supplement nutrients still count in your totals.'
      )
    ).toBeInTheDocument();
  });

  it('turns medications off on this website, and back on', () => {
    const { unmount } = renderSettings();
    fireEvent.click(screen.getByRole('switch', { name: 'Medications' }));
    expect(mockSetFeatureOn).toHaveBeenCalledWith('medications', false);
    unmount();

    mockFeaturesOff = new Set<FeatureKey>(['medications']);
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Medications' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(mockSetFeatureOn).toHaveBeenLastCalledWith('medications', true);
  });

  it('lists oral care under Health, on by default, for this website only', () => {
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Oral care' });
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    expect(
      screen.getByText(
        'Log brushing, flossing and the rest, with a daily goal and a streak.'
      )
    ).toBeInTheDocument();
  });

  it('turns oral care off on this website, and back on', () => {
    const { unmount } = renderSettings();
    fireEvent.click(screen.getByRole('switch', { name: 'Oral care' }));
    expect(mockSetFeatureOn).toHaveBeenCalledWith('oralCare', false);
    unmount();

    mockFeaturesOff = new Set<FeatureKey>(['oralCare']);
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Oral care' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(mockSetFeatureOn).toHaveBeenLastCalledWith('oralCare', true);
  });

  it('lists symptoms under Health, on by default, for this website only', () => {
    renderSettings();
    const health = screen
      .getByRole('heading', { name: 'Health' })
      .closest('section');
    expect(health).not.toBeNull();
    const toggle = within(health as HTMLElement).getByRole('switch', {
      name: 'Symptoms',
    });
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    expect(
      screen.getByText(
        'Log symptoms and episodes with their severity, triggers and what helped, and see patterns in Reports.'
      )
    ).toBeInTheDocument();
  });

  it('turns symptoms off on this website, and back on', () => {
    const { unmount } = renderSettings();
    fireEvent.click(screen.getByRole('switch', { name: 'Symptoms' }));
    expect(mockSetFeatureOn).toHaveBeenCalledWith('symptoms', false);
    unmount();

    mockFeaturesOff = new Set<FeatureKey>(['symptoms']);
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Symptoms' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(mockSetFeatureOn).toHaveBeenLastCalledWith('symptoms', true);
  });

  it('lists fasting under Nutrition, on by default, for this website only', () => {
    renderSettings();
    const nutrition = screen.getByRole('heading', { name: 'Nutrition' });
    const toggle = screen.getByRole('switch', { name: 'Fasting' });
    expect(nutrition.closest('section')).toContainElement(toggle);
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    expect(
      screen.getByText(
        'Time your fasts, with a goal, a history and a report. Mood check-ins stay in Check-In, and a fast already running keeps running.'
      )
    ).toBeInTheDocument();
  });

  it('offers the recipe book under Nutrition without the mobile tab setting', () => {
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Recipe book' });
    expect(screen.getByText('Nutrition').closest('section')).toContainElement(
      toggle
    );
    expect(toggle).toBeChecked();
    expect(screen.queryByText('Recipes tab')).toBeNull();
    fireEvent.click(toggle);
    expect(mockSetFeatureOn).toHaveBeenCalledWith('recipeBook', false);
  });

  it('turns fasting off on this website, and back on', () => {
    const { unmount } = renderSettings();
    fireEvent.click(screen.getByRole('switch', { name: 'Fasting' }));
    expect(mockSetFeatureOn).toHaveBeenCalledWith('fasting', false);
    unmount();

    mockFeaturesOff = new Set<FeatureKey>(['fasting']);
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Fasting' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(mockSetFeatureOn).toHaveBeenLastCalledWith('fasting', true);
  });

  it('lists mindfulness under Wellbeing, on by default, for this website only', () => {
    renderSettings();
    const wellbeing = screen.getByText('Wellbeing').closest('section');
    expect(wellbeing).not.toBeNull();
    const toggle = within(wellbeing as HTMLElement).getByRole('switch', {
      name: 'Mindfulness',
    });
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    expect(
      screen.getByText(
        'Log breathing and meditation sessions, with a breathing pacer and a meditation timer.'
      )
    ).toBeInTheDocument();
  });

  it('turns mindfulness off on this website, and back on', () => {
    const { unmount } = renderSettings();
    fireEvent.click(screen.getByRole('switch', { name: 'Mindfulness' }));
    expect(mockSetFeatureOn).toHaveBeenCalledWith('mindfulness', false);
    unmount();

    mockFeaturesOff = new Set<FeatureKey>(['mindfulness']);
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Mindfulness' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(mockSetFeatureOn).toHaveBeenLastCalledWith('mindfulness', true);
  });

  it('lists AI coaches under Wellbeing, for this website only, and turns them on', () => {
    mockFeaturesOff = new Set<FeatureKey>(['aiCoaches']);
    renderSettings();
    expect(screen.getByText('Wellbeing')).toBeInTheDocument();
    const toggle = screen.getByRole('switch', { name: 'Coaches' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(mockSetFeatureOn).toHaveBeenCalledWith('aiCoaches', true);
  });

  it('offers to leave the leaderboard once Achievements is off', () => {
    mockAchievementsJoined = true;
    const { unmount } = renderSettings();
    expect(screen.getByRole('switch', { name: 'Achievements' })).toBeChecked();
    expect(
      screen.queryByRole('button', { name: 'Leave leaderboard' })
    ).not.toBeInTheDocument();
    unmount();

    mockFeaturesOff = new Set<FeatureKey>(['achievements']);
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Leave leaderboard' }));
    expect(mockLeaveLeaderboard).toHaveBeenCalledTimes(1);
  });

  it('turns lab results off on this website', () => {
    renderSettings();
    fireEvent.click(screen.getByRole('switch', { name: 'Lab results' }));
    expect(mockSetFeatureOn).toHaveBeenCalledWith('labResults', false);
  });

  it('turns lab results back on', () => {
    mockFeaturesOff = new Set<FeatureKey>(['labResults']);
    renderSettings();
    const toggle = screen.getByRole('switch', { name: 'Lab results' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(mockSetFeatureOn).toHaveBeenCalledWith('labResults', true);
  });

  it.each([
    ['the choices load', { state: 'loading', isPending: false }],
    ['a change is saving', { state: 'ready', isPending: true }],
  ] as const)('cannot switch lab results while %s', (_label, choice) => {
    mockChoice = choice;
    renderSettings();
    expect(screen.getByRole('switch', { name: 'Lab results' })).toBeDisabled();
  });

  it('asks to update the server when it is older than Features, without a retry', () => {
    mockChoice = { state: 'serverTooOld', isPending: false };
    renderSettings();
    // The defaults on an older server are covered in useWebFeatures.test.
    expect(screen.getByRole('switch', { name: 'Lab results' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Medications' })).toBeDisabled();
    expect(
      screen.getAllByText('Update your SparkyFitness server to change this.')
    ).toHaveLength(CHOICE_FEATURE_COUNT);
    expect(
      screen.queryByRole('button', { name: 'Retry' })
    ).not.toBeInTheDocument();
  });

  it('offers a retry when the lab results choice could not load', () => {
    mockChoice = { state: 'loadFailed', isPending: false };
    renderSettings();
    expect(screen.getByRole('switch', { name: 'Lab results' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Medications' })).toBeDisabled();
    const retries = screen.getAllByRole('button', { name: 'Retry' });
    expect(retries).toHaveLength(CHOICE_FEATURE_COUNT);
    fireEvent.click(retries[0]!);
    expect(mockReloadChoices).toHaveBeenCalledTimes(1);
  });

  it('cannot be switched while a change is saving', () => {
    mockCycle = { ...mockCycle, isPending: true };
    renderSettings();
    expect(screen.getByRole('switch', { name: 'Cycle' })).toBeDisabled();
  });

  it('offers a retry when the setting could not load', () => {
    mockCycle = { ...mockCycle, state: 'loadFailed' };
    renderSettings();
    expect(
      screen.getByText('Could not load this setting.')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mockReload).toHaveBeenCalledTimes(1);
  });

  it('offers to finish the setup while cycle is on but not set up', () => {
    mockCycle = { ...mockCycle, on: true, needsSetup: true };
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
    expect(mockOpenSetup).toHaveBeenCalledTimes(1);
  });

  it('never says Cycle in discreet mode', () => {
    mockCycle = {
      ...mockCycle,
      on: true,
      settings: { mode: 'standard', discreet_mode: true },
    };
    const { container } = renderSettings();
    expect(screen.getByRole('switch', { name: 'Wellness' })).toBeChecked();
    expect(container.textContent).not.toMatch(/cycle|period|fertil|pregnan/i);
  });

  it('shows a note instead of the switches while acting for someone else', () => {
    mockActingOnBehalf = true;
    renderSettings();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(
      screen.getByText('Only the account owner can turn features on or off.')
    ).toBeInTheDocument();
  });
});
