import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import MuscleGroupRecoveryTracker from '@/pages/Reports/MuscleGroupRecoveryTracker';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      options?: string | { defaultValue?: string; count?: number }
    ) => (typeof options === 'string' ? options : options?.defaultValue) ?? key,
  }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ timezone: 'America/New_York' }),
}));

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'user-1' }),
}));

jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({ data: { gender: null } }),
}));

jest.mock('@/hooks/Exercises/useExercises', () => ({
  useBodyMapSvgQuery: () => ({
    data: '<svg><path class="quads"/><path class="chest"/></svg>',
  }),
}));

jest.mock('@workspace/shared', () => {
  const actual = jest.requireActual('@workspace/shared');
  return {
    ...actual,
    todayInZone: () => '2026-09-22',
  };
});

describe('MuscleGroupRecoveryTracker', () => {
  it('says Today for a workout on the user calendar day', () => {
    render(
      <MuscleGroupRecoveryTracker
        recoveryData={{
          Biceps: '2026-09-22',
          Chest: '2026-09-21',
          Glutes: '2026-09-16',
        }}
      />
    );

    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(screen.getByText('Yesterday')).toBeInTheDocument();
    expect(screen.getByText('6 days ago')).toBeInTheDocument();
    expect(screen.queryByText(/hours ago/)).not.toBeInTheDocument();
  });

  it('lists the last trained days alone when there are no labels', () => {
    render(
      <MuscleGroupRecoveryTracker recoveryData={{ Chest: '2026-09-21' }} />
    );
    expect(screen.queryByText('Fresh')).not.toBeInTheDocument();
    expect(screen.queryByText('Unknown')).not.toBeInTheDocument();
  });

  it('shows labels in words on the list and the figure', () => {
    const { container } = render(
      <MuscleGroupRecoveryTracker
        recoveryData={{ Chest: '2026-09-01', Everything: '2026-09-02' }}
        recovery={{
          muscles: [
            {
              muscle: 'quadriceps',
              label: 'tired',
              last_trained_date: '2026-09-22',
              cause: 'running',
            },
            {
              muscle: 'chest',
              label: 'fresh',
              last_trained_date: null,
              cause: null,
            },
          ],
          unknown_exercises: ['Sled thing'],
        }}
      />
    );
    const row = (name: string) =>
      within(
        screen
          .getAllByRole('listitem')
          .find((item) => item.textContent?.startsWith(name))!
      );
    expect(row('Quadriceps').getByText('Tired')).toBeInTheDocument();
    expect(row('Quadriceps').getByText('From running')).toBeInTheDocument();
    expect(row('Quadriceps').getByText('Today')).toBeInTheDocument();
    expect(row('Chest').getByText('Fresh')).toBeInTheDocument();
    expect(row('Everything').getByText('Unknown')).toBeInTheDocument();
    expect(row('Sled thing').getByText('Unknown')).toBeInTheDocument();

    expect(container.querySelector('path.recovery-fresh')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Quadriceps · Tired' }));
    expect(screen.getByRole('status')).toHaveTextContent(/Quadriceps\s*Tired/);
  });

  it('lets the person set a label, and only them', async () => {
    const onCorrect = jest.fn();
    const props = {
      recoveryData: { Chest: '2026-09-22' },
      recovery: {
        muscles: [
          {
            muscle: 'chest' as const,
            label: 'tired' as const,
            last_trained_date: '2026-09-22',
            cause: null,
          },
        ],
        unknown_exercises: [],
      },
      corrections: { chest: 'tired' as const },
    };
    const { rerender } = render(
      <MuscleGroupRecoveryTracker {...props} onCorrect={onCorrect} />
    );
    expect(screen.getByText('Set by you for today')).toBeInTheDocument();
    const open = () =>
      fireEvent.keyDown(
        within(screen.getByRole('listitem')).getByRole('button'),
        { key: 'Enter' }
      );
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fresh' }));
    expect(onCorrect).toHaveBeenCalledWith('chest', 'fresh');
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Use the estimate' }));
    expect(onCorrect).toHaveBeenCalledWith('chest', null);

    rerender(<MuscleGroupRecoveryTracker {...props} corrections={{}} />);
    expect(
      within(screen.getByRole('listitem')).queryByRole('button')
    ).not.toBeInTheDocument();
  });
});
