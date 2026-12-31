import React from 'react';
import { render } from '@testing-library/react-native';

import { BowelWeekRow } from '../../../src/components/bowel/BowelWeekRow';
import { useBowelHistory } from '../../../src/hooks/useBowelTracking';

jest.mock('../../../src/hooks/useBowelTracking', () => ({
  useBowelHistory: jest.fn(() => ({ data: undefined })),
}));

const week = Array.from({ length: 7 }, (_, index) => ({
  date: `2026-10-0${index + 1}`,
  count: 0,
  no_movement: false,
  typical: 0,
  hard: 0,
  loose: 0,
}));

const enabledArgument = () => jest.mocked(useBowelHistory).mock.calls[0]?.[2];

describe('BowelWeekRow', () => {
  beforeEach(() => jest.clearAllMocks());

  it("reads the account's history for the real card", () => {
    render(<BowelWeekRow week={week} entries={[]} />);
    expect(enabledArgument()).toBe(true);
  });

  it('leaves it unread for an example card', () => {
    render(<BowelWeekRow week={week} entries={[]} sampleHistory={[]} />);
    expect(enabledArgument()).toBe(false);
  });
});
