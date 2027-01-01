import React from 'react';
import { Linking } from 'react-native';
import { render, fireEvent } from '@testing-library/react-native';
import MarkdownMessage from '../../../src/components/chat/MarkdownMessage';

// react-native-enriched-markdown is mocked in jest.setup.js to render its
// `markdown` prop as Text (testID "enriched-markdown") and forward onLinkPress,
// so these tests assert what MarkdownMessage actually hands the native renderer.

describe('MarkdownMessage', () => {
  it('passes complete markdown through unchanged', () => {
    const { getByTestId } = render(
      <MarkdownMessage text="**done** and more" />
    );
    expect(getByTestId('enriched-markdown').props.children).toBe(
      '**done** and more'
    );
  });

  it('repairs partial markdown from streaming via remend', () => {
    // An unclosed bold token mid-stream is completed so it renders as bold
    // rather than literal asterisks.
    const { getByTestId } = render(<MarkdownMessage text="**bol" />);
    expect(getByTestId('enriched-markdown').props.children).toBe('**bol**');
  });

  it('drops a half-streamed link to plain text (linkMode text-only)', () => {
    const { getByTestId } = render(<MarkdownMessage text="see [docs](htt" />);
    expect(getByTestId('enriched-markdown').props.children).toBe('see docs');
  });

  it('renders the native text non-selectable (avoids the Android setText NPE crash)', () => {
    const { getByTestId } = render(<MarkdownMessage text="hi" />);
    expect(getByTestId('enriched-markdown').props.selectable).toBe(false);
  });

  it('forwards the streaming flag to the native fade animation', () => {
    const { getByTestId, rerender } = render(
      <MarkdownMessage text="hi" streaming={false} />
    );
    expect(getByTestId('enriched-markdown').props.streamingAnimation).toBe(
      false
    );
    rerender(<MarkdownMessage text="hi" streaming />);
    expect(getByTestId('enriched-markdown').props.streamingAnimation).toBe(
      true
    );
  });

  it('opens tapped links via Linking', () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const { getByTestId } = render(<MarkdownMessage text="hi" />);
    fireEvent(getByTestId('enriched-markdown'), 'linkPress', {
      url: 'https://example.com',
    });
    expect(openURL).toHaveBeenCalledWith('https://example.com');
    openURL.mockRestore();
  });
});

it.each([
  '![](https://evil.example/?d=x)',
  '![alt][image]\n\n[image]: https://evil.example/?d=x',
  '![](https://evil.example/(x))',
])('never hands image syntax to the native renderer: %s', (text) => {
  const originalFetch = global.fetch;
  const request = jest.fn();
  Object.defineProperty(global, 'fetch', {
    value: request,
    configurable: true,
    writable: true,
  });
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toContain('\\![');
  expect(request).not.toHaveBeenCalled();
  Object.defineProperty(global, 'fetch', {
    value: originalFetch,
    configurable: true,
    writable: true,
  });
});
it.each([
  'javascript:alert(1)',
  'file:///etc/passwd',
  'data:text/html,test',
  'intent://evil',
])('refuses unsafe link schemes: %s', (url) => {
  const open = jest.spyOn(Linking, 'openURL');
  const { getByTestId } = render(
    <MarkdownMessage text="[normal](https://example.com)" />
  );
  expect(getByTestId('enriched-markdown').props.children).toContain(
    '[normal](https://example.com)'
  );
  fireEvent(getByTestId('enriched-markdown'), 'linkPress', { url });
  expect(open).not.toHaveBeenCalled();
  open.mockRestore();
});

it.each([
  '| Food | kcal |\n|---|---:|\n| Oats | 380 |',
  'Food | kcal\n:--- | :---:\nOats | 380',
  'Today:\n\n> | Food |\n> | --- |\n> | Oats |',
])('draws a table with the github flavor (#4686): %s', (text) => {
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.flavor).toBe('github');
});

it.each([
  'plain text',
  'one | two',
  'above\n\n---\n\nbelow',
  'Heading\n---',
  '- a\n- b',
  '| Food | kcal |',
  '    | a |\n    |---|\n    | b |',
  '```\n| a |\n|---|\n```',
])('keeps the default flavor without a table: %s', (text) => {
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.flavor).toBe('commonmark');
});

it.each([
  '<video src="https://evil.example/?d=x"></video>',
  '<VIDEO src="https://evil.example/?d=x">',
  '\\\\<video src="https://evil.example/?d=x">',
])('never hands a video tag to the native renderer: %s', (tag) => {
  const { getByTestId } = render(
    <MarkdownMessage text={`| a |\n|---|\n| b |\n\n${tag}`} />
  );
  expect(getByTestId('enriched-markdown').props.children).toMatch(
    /(^|[^\\])\\<video/i
  );
  expect(getByTestId('enriched-markdown').props.children).not.toMatch(
    /(^|[^\\])(\\\\)*<video/i
  );
});

it('leaves video tags in code as they are', () => {
  const text =
    '```html\n<video src="https://example.com/a"></video>\n```\n\n`<video>`';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toBe(text);
});

it('checks a long delimiter-like line quickly', () => {
  const start = Date.now();
  render(<MarkdownMessage text={'| a |\n|---' + ' '.repeat(16000) + 'x'} />);
  expect(Date.now() - start).toBeLessThan(500);
});

it.each([
  '> ```html\n> <video src="https://example.com/a"></video>\n> ```',
  '- ```html\n  <video src="https://example.com/a"></video>\n  ```',
])('leaves a video tag in a fence inside a container: %s', (text) => {
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toBe(text);
});

it('still escapes a video tag that continues a list item', () => {
  const text = '- item\n\n    <video src="https://example.com/a">';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toMatch(/\\<video/);
});

it('draws a table inside a list item', () => {
  const text = '- Today:\n\n    | a |\n    |---|\n    | b |';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.flavor).toBe('github');
});

it.each([
  '> ```\n> code\n\nafter\n<video src="https://e.test/a">',
  '- ```\n  code\nnext\n<video src="https://e.test/a">',
  '    ```\n<video src="https://e.test/a">',
])('escapes a video tag after its fence ended: %s', (text) => {
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toMatch(/\\<video/);
});

it.each([
  '> ```\n> code\n\nafter\n\n| a |\n|---|',
  '- ```\n  code\nnext\n\n| a |\n|---|',
  '    ```\n| a |\n|---|',
])('finds a table after its fence ended: %s', (text) => {
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.flavor).toBe('github');
});

it('keeps a code span that crosses a line break', () => {
  const text = 'a `x\ny <video src="a"> z` b <video src="b">';
  const expected = 'a `x\ny <video src="a"> z` b \\<video src="b">';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toBe(expected);
});

it('escapes a video block that starts a line inside an open code span', () => {
  const text = 'a `x\n<video src="a"> y`';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toMatch(/\\<video/);
});

it('keeps quote markers and fence lines in a fence as code', () => {
  const text = '```\n> ```\n<video src="a">\n```\n\n| a |\n|---|';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toBe(text);
  expect(getByTestId('enriched-markdown').props.flavor).toBe('github');
});

it('does not open a backtick fence with a backtick in its info string', () => {
  const text = '``` a`b\n<video src="a">';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toMatch(/\\<video/);
});

it('keeps a code span that holds a tag only starting like video', () => {
  const text = 'a `x\n<videogame> y`';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toBe(text);
});

it('escapes a video tag after a tab-indented fence marker', () => {
  const text = '\t```\n<video src="a">';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toMatch(/\\<video/);
});

it('finds a table after a tab-indented fence marker', () => {
  const text = '\t```\n| a |\n|---|';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.flavor).toBe('github');
});
it('escapes a video block in nested containers inside a code span', () => {
  const text = 'a `x\n- > <video src="a"> y`';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.children).toMatch(/\\<video/);
});

it.each(['>\t<video src="a">', '> >\t<video src="a">'])(
  'escapes a video tag after a quote marker and a tab: %s',
  (text) => {
    const { getByTestId } = render(<MarkdownMessage text={text} />);
    expect(getByTestId('enriched-markdown').props.children).toMatch(/\\<video/);
  }
);

it('finds a table after a quote marker and a tab', () => {
  const text = '>\t| a |\n>\t|---|';
  const { getByTestId } = render(<MarkdownMessage text={text} />);
  expect(getByTestId('enriched-markdown').props.flavor).toBe('github');
});
