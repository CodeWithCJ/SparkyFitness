import React from 'react';
import { render, screen } from '@testing-library/react-native';
import SocialMarkdown from '../../src/components/social/SocialMarkdown';

jest.mock('../../src/components/chat/MarkdownMessage', () => {
  const { createElement } = require('react');
  const { Text } = require('react-native');
  return ({ text }: { text: string }) =>
    createElement(Text, { testID: 'text' }, text);
});

it('shows a checklist as boxes and leaves an ordinary list alone', async () => {
  await render(<SocialMarkdown text={'- [ ] water\n- [x] run\n\n- toast'} />);
  expect(screen.getByTestId('text').props.children).toBe(
    '☐ water  \n☑ run\n\n- toast'
  );
});
