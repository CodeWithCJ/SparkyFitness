import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { Accordion, AccordionItem } from '@/components/ui/accordion';
import { GuidedWorkoutSettings } from '@/pages/Settings/GuidedWorkoutSettings';
import {
  __resetGuidedWorkoutPreferencesForTests,
  getGuidedWorkoutPreferences,
} from '@/utils/guidedWorkoutPreferences';
import {
  installSpeechSynthesisMock,
  removeSpeechSynthesisMock,
  type SpeechSynthesisMock,
} from '@/tests/mocks/speechSynthesisMock';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const mockUpdateCoaching = jest.fn();
let mockCoaching = { adaptive_suggestions: true, session_adjustments: true };

jest.mock('@/hooks/Exercises/useWorkoutCoaching', () => ({
  useWorkoutCoachingSettings: () => ({
    data: mockCoaching,
    isLoading: false,
  }),
  useUpdateWorkoutCoachingSettings: () => ({
    mutate: mockUpdateCoaching,
    isPending: false,
  }),
}));

function renderSettings() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <Accordion type="multiple" defaultValue={['guided-workouts']}>
        <AccordionItem value="guided-workouts">
          <GuidedWorkoutSettings />
        </AccordionItem>
      </Accordion>
    </QueryClientProvider>
  );
}

describe('GuidedWorkoutSettings', () => {
  let synth: SpeechSynthesisMock;

  beforeEach(() => {
    window.localStorage.clear();
    mockUpdateCoaching.mockClear();
    mockCoaching = { adaptive_suggestions: true, session_adjustments: true };
    __resetGuidedWorkoutPreferencesForTests();
    synth = installSpeechSynthesisMock([
      { voiceURI: 'en-1', name: 'Amy', lang: 'en-GB' },
      { voiceURI: 'de-1', name: 'Anna', lang: 'de-DE' },
    ]);
  });

  afterEach(() => removeSpeechSynthesisMock());

  it("turns off only the changes suggested to today's workout", () => {
    renderSettings();
    const toggle = screen.getByLabelText("Suggest changes to today's workout");
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(mockUpdateCoaching).toHaveBeenCalledWith({
      session_adjustments: false,
    });
  });

  it('shows them off, and not changeable, without adaptive suggestions', () => {
    mockCoaching = { adaptive_suggestions: false, session_adjustments: true };
    renderSettings();
    const toggle = screen.getByLabelText("Suggest changes to today's workout");
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
  });

  it('starts off, with the options hidden', () => {
    renderSettings();
    expect(screen.getByLabelText('Guided mode')).not.toBeChecked();
    expect(screen.queryByText('Speech rate')).not.toBeInTheDocument();
  });

  it('turns guided mode on and reveals voice, rate, countdown and a test', () => {
    renderSettings();
    fireEvent.click(screen.getByLabelText('Guided mode'));
    expect(getGuidedWorkoutPreferences().enabled).toBe(true);

    expect(screen.getByText('Voice')).toBeInTheDocument();
    expect(screen.getByText('Speech rate')).toBeInTheDocument();
    expect(screen.getByText('Get-ready countdown')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Test voice' }));
    expect(synth.spoken.at(-1)?.text).toBe(
      'This is how your guided workouts will sound.'
    );
  });

  it('warns when the browser cannot speak', () => {
    removeSpeechSynthesisMock();
    renderSettings();
    fireEvent.click(screen.getByLabelText('Guided mode'));
    expect(
      screen.getByText(
        'This browser cannot speak. The guided view still works, without narration.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Test voice' })
    ).not.toBeInTheDocument();
  });
});
