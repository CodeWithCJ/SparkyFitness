import React from 'react';
import { render, screen } from '@testing-library/react-native';
import type { BowelMovementResponse } from '@workspace/shared';

import { BowelEntryRow } from '../../../src/components/bowel/BowelEntryRow';

const rowFor = (id: string) => (
  <BowelEntryRow
    entry={
      {
        id,
        occurred_at: '2026-10-01T08:00:00.000Z',
        bristol_type: null,
        straining: 0,
      } as BowelMovementResponse
    }
    timezone="UTC"
    timeFormat={undefined}
    onEdit={jest.fn()}
    onDelete={jest.fn()}
    expanded={false}
    context={undefined}
    onToggleContext={jest.fn()}
  />
);

describe('BowelEntryRow', () => {
  it('offers what was around a movement the server has', () => {
    render(rowFor('6f1c0d2e-0000-4000-8000-000000000000'));
    expect(screen.queryByText('Around this time')).not.toBeNull();
  });

  it('does not offer it while the movement is waiting to upload', () => {
    render(rowFor('pending-abc'));
    expect(screen.queryByText('Around this time')).toBeNull();
  });
});
