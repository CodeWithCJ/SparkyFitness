import React from 'react';
import { render, screen } from '@testing-library/react-native';
import Button from '../../../src/components/ui/Button';

describe('Button', () => {
  it('draws the primary variant as a white label on the accent fill', () => {
    render(
      <Button variant="primary" testID="primary">
        Save
      </Button>
    );

    expect(screen.getByTestId('primary').props.className).toContain(
      'bg-accent-fill'
    );
    expect(screen.getByText('Save').props.className).toContain('text-white');
  });
});
