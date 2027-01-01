import React from 'react';
import { Dimensions } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import ReportHighlights from '../../src/components/reports/ReportHighlights';

describe('ReportHighlights', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows each figure with its label and a change when there is one', () => {
    const { getByText, queryByText } = render(
      <ReportHighlights
        items={[
          {
            label: 'Time asleep',
            value: '7.4 h',
            change: '+0.3 h',
            changeTone: 'positive',
          },
          { label: 'Efficiency', value: '91%' },
        ]}
      />
    );

    expect(getByText('Time asleep')).toBeTruthy();
    expect(getByText('7.4 h')).toBeTruthy();
    expect(getByText('+0.3 h')).toBeTruthy();
    expect(getByText('91%')).toBeTruthy();
    expect(queryByText('+0.3 h')?.props.className).toContain(
      'text-text-success'
    );
  });

  it('colors a worse change as a warning and a neutral one in the secondary text color', () => {
    const { getByText } = render(
      <ReportHighlights
        items={[
          { label: 'A', value: '1', change: '-2', changeTone: 'negative' },
          { label: 'B', value: '2', change: '+1%' },
        ]}
      />
    );

    expect(getByText('-2').props.className).toContain(
      'text-text-danger-subtle'
    );
    expect(getByText('+1%').props.className).toContain('text-text-secondary');
  });

  it.each([
    [320, 296, 1, 'w-1/2'],
    [320, 296, 1.15, 'w-1/2'],
    [360, 336, 1.12, 'w-1/2'],
    [360, 336, 3.2, 'w-full'],
    [320, 296, 3.571, 'w-full'],
    [1024, 696, 3.571, 'w-full'],
    [1024, 296, 1.5, 'w-full'],
    [1024, 696, 1.5, 'w-1/2'],
  ] as const)(
    'fits highlights in a %i dp window and %i dp grid at %f text scale',
    (width, gridWidth, fontScale, tileWidth) => {
      jest
        .spyOn(Dimensions, 'get')
        .mockReturnValue({ width, height: 800, scale: 3, fontScale });
      const item = {
        label: 'Average daily energy consumption',
        value: '12,345 kJ',
        change: '−1,234 kJ',
      };
      const { getByTestId, getByText } = render(
        <ReportHighlights
          items={[item, { label: 'Protein', value: '123 g' }]}
        />
      );
      for (const text of [item.label, item.value, item.change]) {
        const { props } = getByText(text);
        expect(props.numberOfLines).toBeUndefined();
        expect(props.adjustsFontSizeToFit).not.toBe(true);
        expect(props.allowFontScaling).not.toBe(false);
        expect(props.maxFontSizeMultiplier).toBeUndefined();
      }

      const grid = getByTestId('report-highlights-grid');
      fireEvent(grid, 'layout', {
        nativeEvent: { layout: { width: gridWidth } },
      });
      const tile = { props: { className: expect.stringContaining(tileWidth) } };
      expect(grid.children).toMatchObject([tile, tile]);
    }
  );
});
