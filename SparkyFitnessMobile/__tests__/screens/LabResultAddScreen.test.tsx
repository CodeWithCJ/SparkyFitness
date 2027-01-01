import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import LabResultAddScreen from '../../src/screens/LabResultAddScreen';
import {
  useLabMarkers,
  useLabMarkerAliases,
  useSaveLabResult,
} from '../../src/hooks/useLabResults';
import { useProfile } from '../../src/hooks/useProfile';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/components/CalendarSheet', () => 'CalendarSheet');
jest.mock('../../src/components/FormScreenChrome', () => {
  const { Pressable } = jest.requireActual('react-native');
  return {
    FooterSaveBar: ({
      disabled,
      onPress,
    }: {
      disabled?: boolean;
      onPress: () => void;
    }) => (
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        accessibilityLabel="save-bar"
        accessibilityState={{ disabled: !!disabled }}
      />
    ),
  };
});
jest.mock('../../src/hooks/useLabResults', () => ({
  useLabMarkers: jest.fn(),
  useLabMarkerAliases: jest.fn(),
  useSaveLabResult: jest.fn(),
}));
jest.mock('../../src/hooks/useProfile', () => ({ useProfile: jest.fn() }));
const mockFeatures = { on: true };
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => mockFeatures.on }),
}));

const navigation = {
  goBack: jest.fn(),
  navigate: jest.fn(),
  isFocused: () => true,
} as never;
const route = { params: { marker: 'builtin:hba1c' } } as never;

// An HbA1c result saved earlier in mmol/mol with its own range.
const hba1c = {
  id: 'builtin:hba1c',
  markerKey: 'hba1c',
  markerId: null,
  name: 'HbA1c',
  unit: 'mmol/mol',
  ref_range_low: 4,
  ref_range_high: 5.6,
  ref_range_unit: '%',
  latest: {
    id: 'r1',
    user_id: 'u1',
    marker_key: 'hba1c',
    custom_marker_id: null,
    entry_date: '2026-03-01',
    value_numeric: 38,
    value_text: null,
    unit: 'mmol/mol',
    ref_range_low: 20,
    ref_range_high: 38,
    lab_name: null,
    notes: null,
    source: 'manual',
    created_at: '2026-03-01T10:00:00.000Z',
    updated_at: '2026-03-01T10:00:00.000Z',
  },
};

const refetchMarkers = jest.fn();
const markersState = (
  markers: unknown[],
  isLoading: boolean,
  isError = false
) =>
  jest.mocked(useLabMarkers).mockReturnValue({
    markers,
    isLoading,
    isError,
    refetch: refetchMarkers,
  } as never);

describe('LabResultAddScreen prefill', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFeatures.on = true;
    jest
      .mocked(useLabMarkerAliases)
      .mockReturnValue({ data: [], isSuccess: true } as never);
    jest.mocked(useSaveLabResult).mockReturnValue({
      mutateAsync: jest.fn(),
      isPending: false,
    } as never);
    jest.mocked(useProfile).mockReturnValue({
      profile: { gender: 'male' },
      isLoading: false,
    } as never);
  });

  it.each(['pending', 'failed', 'custom', 'calcium', 'unmerged', 'potassium'])(
    'uses both source and destination before saving preset bounds (%s)',
    async (state) => {
      markersState([], false);
      const resolved = state !== 'pending' && state !== 'failed';
      const custom = state === 'custom';
      jest.mocked(useLabMarkerAliases).mockReturnValue({
        isSuccess: resolved,
        isError: state === 'failed',
        data: !resolved
          ? undefined
          : state === 'unmerged'
            ? []
            : [
                {
                  alias_marker_key: 'sodium',
                  alias_name: null,
                  marker_key: custom ? null : state,
                  custom_marker_id: custom ? 'other' : null,
                },
              ],
      } as never);
      const mutateAsync = jest.fn();
      jest
        .mocked(useSaveLabResult)
        .mockReturnValue({ mutateAsync, isPending: false } as never);
      const { getByLabelText } = render(
        <LabResultAddScreen
          navigation={navigation}
          route={{ params: { marker: 'builtin:sodium' } } as never}
        />
      );
      expect(getByLabelText('Low').props.value).toBe('135');
      fireEvent.changeText(getByLabelText('Result'), '140');
      fireEvent.changeText(getByLabelText('Unit'), 'mEq/L');
      fireEvent(getByLabelText('Unit'), 'endEditing');
      const keep = state === 'unmerged' || state === 'potassium';
      expect(getByLabelText('Low').props.value).toBe(keep ? '135' : '');
      expect(getByLabelText('High').props.value).toBe(keep ? '145' : '');
      await fireEvent.press(getByLabelText('save-bar'));
      expect(mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          unit: 'mEq/L',
          value: 140,
          ref_range_low: keep ? 135 : null,
          ref_range_high: keep ? 145 : null,
        })
      );
    }
  );

  it('rechecks the original prefill when aliases arrive and when the destination changes', async () => {
    markersState([], false);
    const mutateAsync = jest.fn();
    jest
      .mocked(useSaveLabResult)
      .mockReturnValue({ mutateAsync, isPending: false } as never);
    const lookup = jest.mocked(useLabMarkerAliases);
    lookup.mockReturnValue({ isSuccess: false } as never);
    const form = () => (
      <LabResultAddScreen
        navigation={navigation}
        route={{ params: { marker: 'builtin:sodium' } } as never}
      />
    );
    const { getByLabelText, rerender } = render(form());
    fireEvent.changeText(getByLabelText('Unit'), 'mEq/L');
    expect(getByLabelText('High').props.value).toBe('');
    lookup.mockReturnValue({ isSuccess: true, data: [] } as never);
    rerender(form());
    expect(getByLabelText('High').props.value).toBe('145');
    fireEvent(getByLabelText('Unit'), 'endEditing');
    // Undo in an equivalent unit still leaves the original prefill tracked.
    fireEvent.changeText(getByLabelText('Low'), '136');
    fireEvent.changeText(getByLabelText('Low'), '135');
    expect(getByLabelText('Low').props.value).toBe('135');
    lookup.mockReturnValue({
      isSuccess: true,
      data: [
        {
          alias_marker_key: 'sodium',
          alias_name: null,
          marker_key: null,
          custom_marker_id: 'other',
        },
      ],
    } as never);
    rerender(form());
    expect(getByLabelText('Low').props.value).toBe('');
    expect(getByLabelText('High').props.value).toBe('');
    fireEvent.changeText(getByLabelText('Low'), '130');
    expect(getByLabelText('High').props.value).toBe('');
    fireEvent.changeText(getByLabelText('Result'), '140');
    await fireEvent.press(getByLabelText('save-bar'));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        unit: 'mEq/L',
        ref_range_low: 130,
        ref_range_high: null,
      })
    );
  });

  it('waits for the markers, then fills in from the latest result', () => {
    markersState([], true);
    const { getByLabelText, rerender } = render(
      <LabResultAddScreen navigation={navigation} route={route} />
    );
    // Nothing is filled in from the bare preset while the markers load.
    expect(getByLabelText('Unit').props.value).toBe('');

    markersState([hba1c], false);
    rerender(<LabResultAddScreen navigation={navigation} route={route} />);

    expect(getByLabelText('Unit').props.value).toBe('mmol/mol');
    expect(getByLabelText('Low').props.value).toBe('20');
    expect(getByLabelText('High').props.value).toBe('38');
  });

  it.each(['builtin', 'custom'])(
    'does not reuse a unitless %s result’s bounds',
    (kind) => {
      const saved =
        kind === 'builtin'
          ? hba1c
          : { ...hba1c, markerKey: null, markerId: 'm1', id: 'custom:m1' };
      markersState(
        [{ ...saved, latest: { ...saved.latest, unit: '' } }],
        false
      );
      const { getByLabelText } = render(
        <LabResultAddScreen
          navigation={navigation}
          route={{ params: { marker: saved.id } } as never}
        />
      );
      for (const field of ['Unit', 'Low', 'High']) {
        expect(getByLabelText(field).props.value).toBe('');
      }
    }
  );

  it('waits for the profile, so the sex-specific range is the right one', () => {
    markersState([], false);
    jest
      .mocked(useProfile)
      .mockReturnValue({ profile: undefined, isLoading: true } as never);
    const { getByLabelText, rerender } = render(
      <LabResultAddScreen navigation={navigation} route={route} />
    );
    expect(getByLabelText('Unit').props.value).toBe('');

    jest.mocked(useProfile).mockReturnValue({
      profile: { gender: 'male' },
      isLoading: false,
    } as never);
    rerender(<LabResultAddScreen navigation={navigation} route={route} />);
    expect(getByLabelText('Unit').props.value).toBe('%');
  });

  it('keeps a range the person edited through later unit changes', () => {
    markersState([hba1c], false);
    const { getByLabelText } = render(
      <LabResultAddScreen navigation={navigation} route={route} />
    );
    const unit = getByLabelText('Unit');

    fireEvent.changeText(getByLabelText('Low'), '25');
    fireEvent.changeText(unit, 'mmol');
    fireEvent(unit, 'endEditing');
    fireEvent.changeText(unit, 'mmol/L');
    fireEvent(unit, 'endEditing');

    expect(getByLabelText('Low').props.value).toBe('25');
    expect(getByLabelText('High').props.value).toBe('38');
  });

  const renderPrefilledResult = () => {
    markersState([hba1c], false);
    const mutateAsync = jest.fn();
    jest
      .mocked(useSaveLabResult)
      .mockReturnValue({ mutateAsync, isPending: false } as never);
    const { getByLabelText } = render(
      <LabResultAddScreen navigation={navigation} route={route} />
    );
    fireEvent.changeText(getByLabelText('Result'), '5.2');
    return { getByLabelText, mutateAsync };
  };

  describe.each([
    ['Low', '21', '20'],
    ['High', '39', '38'],
  ])('%s bound', (field, edit, original) => {
    it('drops both bounds when the edit is undone before changing units', async () => {
      const { getByLabelText, mutateAsync } = renderPrefilledResult();
      expect(getByLabelText(field).props.value).toBe(original);
      fireEvent.changeText(getByLabelText(field), edit);
      fireEvent.changeText(getByLabelText(field), original);
      fireEvent.changeText(getByLabelText('Unit'), '%');

      expect(getByLabelText('Low').props.value).toBe('');
      expect(getByLabelText('High').props.value).toBe('');
      await fireEvent.press(getByLabelText('save-bar'));
      expect(mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          unit: '%',
          ref_range_low: null,
          ref_range_high: null,
        })
      );
    });

    it('keeps both bounds when the original number is typed after changing units', async () => {
      const { getByLabelText, mutateAsync } = renderPrefilledResult();
      fireEvent.changeText(getByLabelText(field), edit);
      fireEvent.changeText(getByLabelText('Unit'), '%');
      expect(getByLabelText(field).props.value).toBe(edit);
      fireEvent.changeText(getByLabelText(field), original);

      expect(getByLabelText('Low').props.value).toBe('20');
      expect(getByLabelText('High').props.value).toBe('38');
      await fireEvent.press(getByLabelText('save-bar'));
      expect(mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          unit: '%',
          ref_range_low: 20,
          ref_range_high: 38,
        })
      );
    });
  });

  it('keeps matching numbers typed after the original range was hidden', async () => {
    const { getByLabelText, mutateAsync } = renderPrefilledResult();
    fireEvent.changeText(getByLabelText('Unit'), '%');
    expect(getByLabelText('Low').props.value).toBe('');
    expect(getByLabelText('High').props.value).toBe('');
    fireEvent.changeText(getByLabelText('Low'), '20');
    fireEvent.changeText(getByLabelText('High'), '38');

    await fireEvent.press(getByLabelText('save-bar'));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        unit: '%',
        ref_range_low: 20,
        ref_range_high: 38,
      })
    );
  });

  it('drops the range it filled in when the unit is changed', () => {
    markersState([hba1c], false);
    const { getByLabelText } = render(
      <LabResultAddScreen navigation={navigation} route={route} />
    );
    const unit = getByLabelText('Unit');

    fireEvent.changeText(unit, 'mg/dL');
    fireEvent(unit, 'endEditing');

    expect(getByLabelText('Low').props.value).toBe('');
    expect(getByLabelText('High').props.value).toBe('');
  });

  it('fills in a marker picked while data loads once the data arrives', () => {
    const noMarkerRoute = { params: undefined } as never;
    markersState([], true);
    const { getByLabelText, getByText, rerender } = render(
      <LabResultAddScreen navigation={navigation} route={noMarkerRoute} />
    );

    fireEvent.changeText(
      getByLabelText('Search markers (HbA1c, LDL, ...)'),
      'HbA1c'
    );
    fireEvent.press(getByText('HbA1c'));
    // Not filled in from the bare preset while the markers load.
    expect(getByLabelText('Unit').props.value).toBe('');

    markersState([hba1c], false);
    rerender(
      <LabResultAddScreen navigation={navigation} route={noMarkerRoute} />
    );

    expect(getByLabelText('Unit').props.value).toBe('mmol/mol');
    expect(getByLabelText('Low').props.value).toBe('20');
    expect(getByLabelText('High').props.value).toBe('38');
  });

  it('fills in a marker picked after the data has loaded straight away', () => {
    const noMarkerRoute = { params: undefined } as never;
    markersState([hba1c], false);
    const { getByLabelText, getByText } = render(
      <LabResultAddScreen navigation={navigation} route={noMarkerRoute} />
    );

    fireEvent.changeText(
      getByLabelText('Search markers (HbA1c, LDL, ...)'),
      'HbA1c'
    );
    fireEvent.press(getByText('HbA1c'));

    expect(getByLabelText('Unit').props.value).toBe('mmol/mol');
  });

  it('keeps Save off until a marker picked during loading has been filled in', () => {
    const noMarkerRoute = { params: undefined } as never;
    markersState([], true);
    const { getByLabelText, getByText, rerender } = render(
      <LabResultAddScreen navigation={navigation} route={noMarkerRoute} />
    );
    fireEvent.changeText(
      getByLabelText('Search markers (HbA1c, LDL, ...)'),
      'HbA1c'
    );
    fireEvent.press(getByText('HbA1c'));
    fireEvent.changeText(getByLabelText('Result'), '5.1');

    expect(getByLabelText('save-bar').props.accessibilityState.disabled).toBe(
      true
    );

    markersState([hba1c], false);
    rerender(
      <LabResultAddScreen navigation={navigation} route={noMarkerRoute} />
    );
    expect(getByLabelText('save-bar').props.accessibilityState.disabled).toBe(
      false
    );
  });

  it('does not fill a new marker with a pick that was changed before loading ended', () => {
    const noMarkerRoute = { params: undefined } as never;
    markersState([], true);
    const { getByLabelText, getByText, rerender } = render(
      <LabResultAddScreen navigation={navigation} route={noMarkerRoute} />
    );
    const search = () => getByLabelText('Search markers (HbA1c, LDL, ...)');

    fireEvent.changeText(search(), 'HbA1c');
    fireEvent.press(getByText('HbA1c'));
    fireEvent.press(getByText('Change'));
    fireEvent.changeText(search(), 'My own marker');
    fireEvent.press(getByText('Add "My own marker" as a new marker'));

    markersState([hba1c], false);
    rerender(
      <LabResultAddScreen navigation={navigation} route={noMarkerRoute} />
    );

    expect(getByLabelText('Unit').props.value).toBe('');
    expect(getByLabelText('Low').props.value).toBe('');
  });

  it('does not fill from the preset, and blocks Save, when the saved results fail to load', () => {
    markersState([], false, true);
    const { getByLabelText, getByText } = render(
      <LabResultAddScreen navigation={navigation} route={route} />
    );

    expect(getByLabelText('Unit').props.value).toBe('');
    expect(getByText(/Could not load your saved results/)).toBeTruthy();
    fireEvent.changeText(getByLabelText('Result'), '5.1');
    expect(getByLabelText('save-bar').props.accessibilityState.disabled).toBe(
      true
    );
  });

  it('fills the form from the saved result once a retry succeeds', () => {
    markersState([], false, true);
    const { getByLabelText, getByText, queryByText, rerender } = render(
      <LabResultAddScreen navigation={navigation} route={route} />
    );

    fireEvent.press(getByText('Retry'));
    expect(refetchMarkers).toHaveBeenCalled();

    markersState([hba1c], false, false);
    rerender(<LabResultAddScreen navigation={navigation} route={route} />);

    expect(getByLabelText('Unit').props.value).toBe('mmol/mol');
    expect(getByLabelText('Low').props.value).toBe('20');
    expect(queryByText(/Could not load your saved results/)).toBeNull();
  });

  it('closes itself when the feature has been turned off', () => {
    markersState([hba1c], false);
    mockFeatures.on = false;
    render(<LabResultAddScreen navigation={navigation} route={route} />);
    expect(navigation.goBack).toHaveBeenCalled();
  });
});
