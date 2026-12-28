import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { CompareSinceMedicationResponse } from '@workspace/shared';

import CompareSinceMedication from '../../../src/components/compare/CompareSinceMedication';
import { initializeI18n } from '../../../src/localization/i18n';

const mockAsk = jest.fn();
jest.mock('../../../src/hooks/useCompare', () => ({
  useCompareSinceMedication: (params: unknown) => mockAsk(params),
}));
jest.mock('../../../src/hooks/useMedications', () => ({
  useMedications: () => ({
    data: [{ id: 'm1', name: 'Lisinopril', display_name: null }],
    isLoading: false,
  }),
}));
jest.mock('../../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => true }),
}));
jest.mock('../../../src/hooks/useEnergyUnit', () => ({
  useEnergyUnit: () => 'kcal',
}));
jest.mock('../../../src/components/compare/CompareSinceChart', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../../src/components/CalendarSheet', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../../src/components/BottomSheetPicker', () => {
  const React = require('react');
  const { Pressable, View } = require('react-native');
  return {
    __esModule: true,
    default: (p: {
      title: string;
      options?: { label: string; value: string }[];
      onSelect: (value: string) => void;
      renderTrigger: (a: { onPress: () => void }) => React.ReactNode;
    }) => (
      <View>
        {p.renderTrigger({ onPress: () => undefined })}
        {(p.options ?? []).map((o) => (
          <Pressable
            key={o.value}
            testID={`${p.title}-${o.value}`}
            onPress={() => p.onSelect(o.value)}
          />
        ))}
      </View>
    ),
  };
});

const ANSWER: CompareSinceMedicationResponse = {
  mode: 'sinceMedication',
  medication: {
    id: 'm1',
    name: 'Lisinopril',
    marks: [
      { date: '2026-06-01', kind: 'start', dose: '10 mg' },
      { date: '2026-08-01', kind: 'change', dose: '20 mg' },
    ],
  },
  outcome: { key: 'systolic', values: {} },
  result: {
    status: 'ok',
    start: '2026-06-01',
    suggestedStart: '2026-06-01',
    line: 140,
    before: {
      from: '2026-03-01',
      to: '2026-05-31',
      days: 92,
      valueDays: 60,
      mean: 148,
    },
    since: {
      from: '2026-06-01',
      to: '2026-08-31',
      days: 92,
      valueDays: 62,
      mean: 131,
    },
    diff: -17,
    low: -20,
    high: -13,
    p: 0.0001,
    changed: true,
    alreadyChanging: false,
  },
};

const idle = {
  data: undefined,
  isLoading: false,
  isError: false,
  serverTooOld: false,
  refetch: jest.fn(),
};

beforeAll(() => initializeI18n());
beforeEach(() => {
  mockAsk.mockReset();
  mockAsk.mockImplementation((params: unknown) =>
    params ? { ...idle, data: ANSWER } : idle
  );
});

const show = () =>
  render(
    <CompareSinceMedication
      initialOutcome="systolic"
      today="2026-09-01"
      onChangeTiming={jest.fn()}
      renderState={() => null}
    />
  );

it('asks nothing until a medication is picked, then around its first dose', () => {
  show();
  expect(mockAsk).toHaveBeenLastCalledWith(null);
  fireEvent.press(screen.getByTestId('Medication-m1'));
  expect(mockAsk).toHaveBeenLastCalledWith({
    medicationId: 'm1',
    b: 'systolic',
    habitStart: null,
    line: null,
  });
  expect(screen.getByText('Yes, it changed')).toBeTruthy();
  expect(screen.getByText(/also include: Changed to 20 mg/)).toBeTruthy();
  expect(screen.getByText(/not that Lisinopril caused it/)).toBeTruthy();
});

it('compares around another change when it is tapped', () => {
  show();
  fireEvent.press(screen.getByTestId('Medication-m1'));
  fireEvent.press(screen.getByText(/^Changed to 20 mg/));
  expect(mockAsk).toHaveBeenLastCalledWith(
    expect.objectContaining({ habitStart: '2026-08-01' })
  );
});
