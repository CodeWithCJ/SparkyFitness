import { act, renderHook } from '@testing-library/react';
import { useSettingsJump } from '@/hooks/Settings/useSettingsJump';
import { settingsSectionElementId } from '@/hooks/Settings/useOpenSettingsSections';

describe('useSettingsJump', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    document.body.innerHTML = '';
  });

  const jumpTo = (anchor: string | null) => {
    const state = { settingsJump: { anchor } };
    renderHook(() => useSettingsJump('user-preferences', state, 'k'));
  };

  it('highlights the row of a setting that appears late, then clears it', () => {
    jumpTo('timezone');
    act(() => jest.advanceTimersByTime(400));
    document.body.innerHTML =
      '<div id="row"><label for="timezone">Timezone</label></div>';
    const row = document.getElementById('row') as HTMLElement;
    row.scrollIntoView = jest.fn();

    act(() => jest.advanceTimersByTime(150));
    expect(row.scrollIntoView).toHaveBeenCalled();
    expect(row.classList.contains('ring-2')).toBe(true);

    act(() => jest.advanceTimersByTime(2000));
    expect(row.classList.contains('ring-2')).toBe(false);
  });

  it('settles for the section when the setting is not there', () => {
    const section = document.createElement('div');
    section.id = settingsSectionElementId('user-preferences');
    section.scrollIntoView = jest.fn();
    document.body.appendChild(section);

    jumpTo('gone');
    act(() => {
      jest.runAllTimers();
    });
    expect(section.scrollIntoView).toHaveBeenCalled();
  });
});
