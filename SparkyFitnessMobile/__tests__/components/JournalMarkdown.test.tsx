import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { JournalMarkdown } from '../../src/components/journal/JournalMarkdown';
import { JournalYourDay } from '../../src/components/journal/JournalYourDay';
import { useAuthedImageSource } from '../../src/hooks/useAuthedImageSource';
import { useDailySummary } from '../../src/hooks/useDailySummary';
import { useEnergyUnit } from '../../src/hooks/useEnergyUnit';
import type { JournalPhotoResponse } from '@workspace/shared';

jest.mock('../../src/hooks/useAuthedImageSource', () => ({
  useAuthedImageSource: jest.fn(),
}));

jest.mock('../../src/hooks/useDailySummary', () => ({
  useDailySummary: jest.fn(),
}));

jest.mock('../../src/hooks/useEnergyUnit', () => ({
  useEnergyUnit: jest.fn(),
}));

jest.mock('../../src/components/chat/MarkdownMessage', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ text }: { text: string }) =>
      React.createElement(Text, { testID: 'markdown-segment' }, text),
  };
});

jest.mock('../../src/components/SafeImage', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ source }: { source: { uri: string } }) =>
      React.createElement(View, { testID: `photo-${source.uri}` }),
  };
});

const PHOTO_ID = '11111111-1111-4111-8111-111111111111';
const MISSING_ID = '22222222-2222-4222-8222-222222222222';

const photo: JournalPhotoResponse = {
  id: PHOTO_ID,
  journal_entry_id: 'entry-1',
  file_path: `journal/user/${PHOTO_ID}.jpg`,
  mime_type: 'image/jpeg',
  width: 800,
  height: 600,
  caption: null,
  created_at: '2026-12-17T08:00:00.000Z',
  updated_at: '2026-12-17T08:00:00.000Z',
};

describe('JournalMarkdown', () => {
  beforeEach(() => {
    (useAuthedImageSource as jest.Mock).mockReturnValue({
      getPhotoSource: (id: string) =>
        id === PHOTO_ID ? { uri: `https://example.test/${id}` } : null,
    });
  });

  it('renders text through MarkdownMessage and entry photos as authenticated images', () => {
    render(
      <JournalMarkdown
        text={`Before\n\n![Picture](/api/v2/journal/photos/file/${PHOTO_ID})\n\nAfter`}
        photos={[photo]}
      />
    );

    const segments = screen.getAllByTestId('markdown-segment');
    expect(segments.map((node) => node.props.children.trim())).toEqual([
      'Before',
      'After',
    ]);
    expect(
      screen.getByTestId(`photo-https://example.test/${PHOTO_ID}`)
    ).toBeTruthy();
  });

  it('keeps markdown image syntax that points at another entry as text', () => {
    render(
      <JournalMarkdown
        text={`Hello\n\n![Picture](/api/v2/journal/photos/file/${MISSING_ID})`}
        photos={[photo]}
      />
    );

    expect(
      screen.queryByTestId(`photo-https://example.test/${MISSING_ID}`)
    ).toBeNull();
    expect(screen.getAllByTestId('markdown-segment')).toHaveLength(1);
    expect(screen.getByTestId('markdown-segment').props.children).toContain(
      MISSING_ID
    );
  });
});

describe('JournalYourDay', () => {
  beforeEach(() => {
    (useEnergyUnit as jest.Mock).mockReturnValue('kcal');
    (useDailySummary as jest.Mock).mockReturnValue({
      summary: {
        caloriesConsumed: 1500,
        calorieGoal: 2000,
        exerciseEntries: [{ id: 'e1' }, { id: 'e2' }],
        waterConsumed: 1500,
      },
      isError: false,
    });
  });

  it('shows the logged day summary', () => {
    render(<JournalYourDay entry={{ entry_date: '2026-12-17' }} />);

    expect(screen.getByText(/1500 \/ 2000 kcal/)).toBeTruthy();
    expect(screen.getByText('2 exercise sessions')).toBeTruthy();
    expect(screen.getByText(/1\.5 L/)).toBeTruthy();
  });
});
