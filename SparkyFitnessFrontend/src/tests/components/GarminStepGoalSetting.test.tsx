import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { GarminStepGoalSetting } from '@/pages/Goals/GarminStepGoalSetting';

let mockLinked = true;
let mockOn = false;
let mockOnBehalf = false;
const mockSave = jest.fn().mockResolvedValue(undefined);

jest.mock('@/hooks/Settings/useHeartRateZones', () => ({
  useGarminLinkedForZones: () => mockLinked,
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: mockOnBehalf }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    useGarminStepGoal: mockOn,
    saveAllPreferences: mockSave,
  }),
}));

describe('GarminStepGoalSetting', () => {
  beforeEach(() => {
    mockLinked = true;
    mockOn = false;
    mockOnBehalf = false;
    mockSave.mockClear();
  });

  it('saves the choice', () => {
    render(<GarminStepGoalSetting />);
    fireEvent.click(screen.getByRole('switch'));
    expect(mockSave).toHaveBeenCalledWith({ useGarminStepGoal: true });
  });

  it('is hidden without Garmin, unless it is on', () => {
    mockLinked = false;
    const { rerender } = render(<GarminStepGoalSetting />);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    mockOn = true;
    rerender(<GarminStepGoalSetting />);
    expect(screen.getByRole('switch')).toBeChecked();
  });

  it('is hidden while acting for someone else', () => {
    mockOnBehalf = true;
    render(<GarminStepGoalSetting />);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});
