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

const prepared = async (text: string) => {
  await render(<SocialMarkdown text={text} />);
  return screen.getByTestId('text').props.children as string;
};

it('leaves no HTML tag for the renderer to act on', async () => {
  const out = await prepared(
    '<video src="https://x.test/a">\n\\`\n<img src=a>'
  );
  expect(out).not.toMatch(/<[A-Za-z!?/]/);
});

it('keeps a typed line break after a trailing space', async () => {
  expect(await prepared('first \nsecond')).toBe('first  \nsecond');
});

it('leaves code as written', async () => {
  const code = '```\necho a \\\n- [ ] b\n```';
  expect(await prepared(code)).toBe(code);
});

it('keeps an address in angle brackets a link', async () => {
  expect(await prepared('<https://x.test/a>')).toBe('<https://x.test/a>');
});
