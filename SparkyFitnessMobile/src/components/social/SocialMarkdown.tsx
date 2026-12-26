import React from 'react';
import { linkMentions, mentionedHandle } from '@workspace/shared';
import MarkdownMessage from '../chat/MarkdownMessage';

const HEADING = { fontSize: 18, lineHeight: 24 };
const STYLE = { h1: HEADING, h2: HEADING, h3: { ...HEADING, fontSize: 16 } };

/** The renderer has no checklists, so each line gets its box as a character. */
const withCheckboxes = (text: string) =>
  text.replace(
    // Code is matched first, so a box inside it is left as typed.
    /(```[\s\S]*?(?:```|$(?![\s\S]))|`[^`\n]*`)|^[ \t]*[-*+] \[([ xX])\](?=\s)/gm,
    (_, code: string | undefined, mark: string) =>
      code ?? (mark === ' ' ? '☐' : '☑')
  );

/**
 * A post's or comment's text, with each `@handle` opening that profile. A line
 * break is shown as typed; Markdown alone would join the two lines.
 */
const SocialMarkdown: React.FC<{
  text: string;
  fontSize?: number;
  onMention?: (handle: string) => void;
}> = ({ text, fontSize = 15, onMention }) => (
  <MarkdownMessage
    text={withCheckboxes(linkMentions(text)).replace(
      /([^\s])\n(?=[^\n])/g,
      '$1  \n'
    )}
    streaming={false}
    fontSize={fontSize}
    styleOverrides={STYLE}
    onLink={(url) => {
      const handle = mentionedHandle(url);
      if (handle) onMention?.(handle);
      return handle !== null;
    }}
  />
);

export default SocialMarkdown;
