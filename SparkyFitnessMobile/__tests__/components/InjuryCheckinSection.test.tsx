import React from 'react';
import { render, screen } from '@testing-library/react-native';
import InjuryCheckinSection from '../../src/components/InjuryCheckinSection';
import { useInjuries } from '../../src/hooks/useInjuries';

let mockFeatureOn = true;
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => mockFeatureOn }),
}));
jest.mock('../../src/hooks/useInjuries', () => ({
  useInjuries: jest.fn(),
  useAddInjuryCheckin: () => ({ mutate: jest.fn(), isPending: false }),
}));

const injury = {
  id: '1',
  area: 'calf',
  side: 'left',
  started_on: '2026-12-01',
  recovered_on: null as string | null,
  feeling: null,
  note: null,
  advice: null,
  latest_checkin: null,
};

const give = (data: (typeof injury)[]) =>
  jest.mocked(useInjuries).mockReturnValue({ data } as never);

describe('InjuryCheckinSection', () => {
  beforeEach(() => {
    mockFeatureOn = true;
  });

  it('asks about an open injury', () => {
    give([injury]);
    render(<InjuryCheckinSection date="2026-12-02" />);
    expect(screen.getByText(/How was your/)).toBeTruthy();
  });

  it('asks nothing once every injury is recovered', () => {
    give([{ ...injury, recovered_on: '2026-12-02' }]);
    render(<InjuryCheckinSection date="2026-12-02" />);
    expect(screen.queryByText(/How was your/)).toBeNull();
  });

  it('asks nothing while the feature is off', () => {
    mockFeatureOn = false;
    give([injury]);
    render(<InjuryCheckinSection date="2026-12-02" />);
    expect(screen.queryByText(/How was your/)).toBeNull();
  });
});
