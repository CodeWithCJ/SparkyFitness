import React from 'react';
import { Linking, TouchableOpacity } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import LinkifiedText from '../../src/components/LinkifiedText';

describe('LinkifiedText (#3511)', () => {
  beforeEach(() => {
    jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('opens an http(s) link in the browser and not the pressable parent', () => {
    const onParentPress = jest.fn();
    render(
      <TouchableOpacity onPress={onParentPress}>
        <LinkifiedText>{'Form video: https://youtu.be/abc.'}</LinkifiedText>
      </TouchableOpacity>
    );

    fireEvent.press(screen.getByText('https://youtu.be/abc'));

    expect(Linking.openURL).toHaveBeenCalledWith('https://youtu.be/abc');
    expect(onParentPress).not.toHaveBeenCalled();
  });

  it('keeps text without links as plain text', () => {
    render(<LinkifiedText>{'Brace and breathe.'}</LinkifiedText>);
    expect(screen.getByText('Brace and breathe.')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
