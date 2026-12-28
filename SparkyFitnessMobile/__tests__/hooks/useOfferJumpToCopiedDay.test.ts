import { Alert, type AlertButton } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import { useOfferJumpToCopiedDay } from '../../src/hooks/useOfferJumpToCopiedDay';
import { useDiaryDateStore } from '../../src/stores/diaryDateStore';

const mockPopTo = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ popTo: mockPopTo }),
}));

describe('useOfferJumpToCopiedDay (#4192)', () => {
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    mockPopTo.mockClear();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    useDiaryDateStore.getState().setSelectedDate('2026-05-10');
  });

  afterEach(() => alertSpy.mockRestore());

  it('asks nothing when the copy stayed on the same day', () => {
    const { result } = renderHook(() => useOfferJumpToCopiedDay());
    result.current('2026-05-10', '2026-05-10');
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('stays on the source day when Stay is chosen', () => {
    const { result } = renderHook(() => useOfferJumpToCopiedDay());
    result.current('2026-05-10', '2026-05-15');

    expect(alertSpy).toHaveBeenCalledTimes(1);
    const buttons = alertSpy.mock.calls[0][2] as AlertButton[];
    expect(buttons[0].style).toBe('cancel');
    buttons[0].onPress?.();

    expect(mockPopTo).not.toHaveBeenCalled();
    expect(useDiaryDateStore.getState().selectedDate).toBe('2026-05-10');
  });

  it('opens the target day in the Diary when Go is chosen', () => {
    const { result } = renderHook(() => useOfferJumpToCopiedDay());
    result.current('2026-05-10', '2026-05-15');

    const buttons = alertSpy.mock.calls[0][2] as AlertButton[];
    buttons[1].onPress?.();

    expect(useDiaryDateStore.getState().selectedDate).toBe('2026-05-15');
    expect(mockPopTo).toHaveBeenCalledWith('Tabs', {
      screen: 'Diary',
      params: { selectedDate: '2026-05-15' },
    });
  });
});
