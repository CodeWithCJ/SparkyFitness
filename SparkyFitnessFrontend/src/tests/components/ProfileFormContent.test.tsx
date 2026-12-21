import { createContext, useContext } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ProfileFormContent } from '@/pages/Settings/ProfileFormContent';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

// Each select becomes a group of buttons, one per option.
jest.mock('@/components/ui/select', () => {
  const PickContext = createContext<(v: string) => void>(() => {});
  return {
    Select: ({
      onValueChange,
      children,
    }: {
      onValueChange: (v: string) => void;
      children: React.ReactNode;
    }) => (
      <PickContext.Provider value={onValueChange}>
        {children}
      </PickContext.Provider>
    ),
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    SelectItem: ({
      value,
      children,
    }: {
      value: string;
      children: React.ReactNode;
    }) => {
      const pick = useContext(PickContext);
      return (
        <button type="button" onClick={() => pick(value)}>
          {children}
        </button>
      );
    },
  };
});

jest.mock('@/components/ui/calendar', () => ({ Calendar: () => null }));
jest.mock('@/components/ui/UnitInput', () => ({ UnitInput: () => null }));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDate: (d: string) => d,
    formatDateInUserTimezone: () => '2026-12-05',
    measurementUnit: 'cm',
  }),
}));

jest.mock('@/hooks/Diary/useDailyProgress', () => ({
  useMostRecentHeightQuery: () => ({ data: undefined }),
}));

jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useSaveCheckInMeasurementsMutation: () => ({ mutateAsync: jest.fn() }),
}));

const updateProfile = jest.fn().mockResolvedValue(undefined);
jest.mock('@/hooks/Settings/useProfile', () => ({
  useUpdateProfileMutation: () => ({
    mutateAsync: updateProfile,
    isPending: false,
  }),
}));

const baseProfile = {
  id: 'user-1',
  full_name: 'Test',
  phone_number: '',
  date_of_birth: '1970-06-15',
  bio: '',
  avatar_url: null,
};

const save = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Save Profile/ }));
  });
};

beforeEach(() => jest.clearAllMocks());

describe('ProfileFormContent menstruation status', () => {
  it('does not bring back a cleared status after switching to male and back', async () => {
    render(
      <ProfileFormContent
        profile={
          {
            ...baseProfile,
            gender: 'female',
            menstruation_status: 'postmenopausal',
          } as never
        }
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Male' }));
    await save();
    expect(updateProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({ gender: 'male', menstruation_status: null })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Female' }));
    await save();
    expect(updateProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({ gender: 'female', menstruation_status: null })
    );
  });

  it('keeps the status when the stored gender is not lower case', async () => {
    render(
      <ProfileFormContent
        profile={
          {
            ...baseProfile,
            gender: 'Female',
            menstruation_status: 'menstruating',
          } as never
        }
      />
    );

    expect(
      screen.getByRole('button', { name: 'Postmenopausal' })
    ).toBeInTheDocument();
    await save();
    expect(updateProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({ menstruation_status: 'menstruating' })
    );
  });
});
