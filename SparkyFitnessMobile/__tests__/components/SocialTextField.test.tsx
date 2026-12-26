import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import SocialTextField from '../../src/components/social/SocialTextField';

const mockPeople = jest.fn();
jest.mock('../../src/hooks/useSocial', () => ({
  useSocialPeople: (...args: unknown[]) => mockPeople(...args),
}));
jest.mock('../../src/hooks/useDebounce', () => ({
  useDebounce: (value: unknown) => value,
}));
jest.mock('../../src/components/social/SocialAvatar', () => () => null);

const Field = () => {
  const [value, setValue] = useState('');
  return (
    <SocialTextField
      toolbar
      value={value}
      onChange={setValue}
      maxLength={100}
      placeholder="Write"
      className=""
      testID="field"
    />
  );
};
const text = () => screen.getByTestId('field').props.value;
const type = (value: string) =>
  act(() => fireEvent.changeText(screen.getByTestId('field'), value));

describe('SocialTextField', () => {
  beforeEach(() => mockPeople.mockReturnValue({ data: undefined }));

  it('turns a typed smiley into its emoji, also in the middle', async () => {
    await render(<Field />);
    await type('good run');
    await type('good :) run');
    expect(text()).toBe('good 🙂 run');
  });

  it('looks for a smiley where it was typed, not before a matching ending', async () => {
    await render(<Field />);
    await type('run :D');
    await act(() =>
      fireEvent(screen.getByTestId('field'), 'selectionChange', {
        nativeEvent: { selection: { start: 6, end: 6 } },
      })
    );
    const before = text();
    await type(`${before}D`);
    expect(text()).toBe(`${before}D`);
  });

  it('lists people after @ and writes the chosen handle', async () => {
    mockPeople.mockImplementation((_list, _query, enabled) => ({
      data: enabled
        ? [{ user_id: '1', handle: 'sam_lee', display_name: 'Sam' }]
        : undefined,
    }));
    await render(<Field />);
    await type('with @sa');
    expect(mockPeople).toHaveBeenLastCalledWith('search', 'sa', true);
    await act(() => fireEvent.press(screen.getByText('@sam_lee')));
    expect(text()).toBe('with @sam_lee ');
    expect(screen.queryByText('Sam')).toBeNull();
  });

  it('formats the selection and leaves out tables', async () => {
    await render(<Field />);
    await type('hello');
    await act(() =>
      fireEvent(screen.getByTestId('field'), 'selectionChange', {
        nativeEvent: { selection: { start: 0, end: 5 } },
      })
    );
    await act(() => fireEvent.press(screen.getByLabelText('Bold')));
    expect(text()).toBe('**hello**');
    expect(screen.queryByLabelText('Table')).toBeNull();
  });
});
