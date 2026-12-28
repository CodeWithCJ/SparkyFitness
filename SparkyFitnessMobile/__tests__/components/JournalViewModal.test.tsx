import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { JournalEntryResponse } from '@workspace/shared';
import { JournalViewModal } from '../../src/components/journal/JournalViewModal';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/hooks/useAuthedImageSource', () => ({
  useAuthedImageSource: () => ({ getPhotoSource: () => null }),
}));

jest.mock('../../src/hooks/useDailySummary', () => ({
  useDailySummary: () => ({ summary: undefined, isError: true }),
}));

jest.mock('../../src/hooks/useEnergyUnit', () => ({
  useEnergyUnit: () => 'kcal',
}));

jest.mock('../../src/components/chat/MarkdownMessage', () => {
  const ReactModule = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ text }: { text: string }) =>
      ReactModule.createElement(Text, { testID: 'markdown-segment' }, text),
  };
});

const entry: JournalEntryResponse = {
  id: 'entry-1',
  entry_date: '2026-12-18',
  entry_time: '08:30',
  category: 'reflection',
  title: 'Morning pages',
  entry_text: 'Today I felt strong.',
  tags: [],
  is_draft: false,
  photos: [],
  created_at: '2026-12-18T08:30:00.000Z',
  updated_at: '2026-12-18T08:30:00.000Z',
};

const insets = { top: 24, bottom: 48, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

function renderModal() {
  return render(
    <SafeAreaProvider initialMetrics={{ insets, frame }}>
      <JournalViewModal
        entry={entry}
        onClose={jest.fn()}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        onTag={jest.fn()}
      />
    </SafeAreaProvider>
  );
}

describe('JournalViewModal', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  it('shows the entry title, date and text', () => {
    renderModal();

    expect(screen.getByText('Morning pages')).toBeTruthy();
    expect(screen.getByText(/December 18, 2026/)).toBeTruthy();
    expect(screen.getByTestId('markdown-segment').props.children).toBe(
      'Today I felt strong.'
    );
    expect(screen.getByText('Edit entry')).toBeTruthy();
    expect(screen.getByText('Delete')).toBeTruthy();
  });
});
