import React from 'react';
import { linkMentions, mentionedHandle } from '@workspace/shared';
import MarkdownMessage from '../chat/MarkdownMessage';

const HEADING = { fontSize: 18, lineHeight: 24 };
const STYLE = { h1: HEADING, h2: HEADING, h3: { ...HEADING, fontSize: 16 } };

// Code, then a checklist box, then a typed line break. A run of spaces is taken
// whole, so a long one is read once.
const CODE_BOX_OR_BREAK =
  /(```[\s\S]*?(?:```|$(?![\s\S]))|~~~[\s\S]*?(?:~~~|$(?![\s\S]))|`[^`\n]*`)|^[ \t]*[-*+] \[([ xX])\](?=\s)|([ \t]+)(\n(?=[^\n]))?|\n(?=[^\n])/gm;

/**
 * Prepares typed text for the native renderer. It has no checklists, so each
 * box becomes a character; Markdown alone would join two lines; and code is
 * left as typed. HTML is broken everywhere, since the renderer would act on a
 * tag, such as loading a video from any address.
 */
const prepare = (text: string) =>
  text
    .replace(
      CODE_BOX_OR_BREAK,
      (
        whole: string,
        code: string | undefined,
        mark: string | undefined,
        spaces: string | undefined,
        newline: string | undefined,
        offset: number,
        all: string
      ) => {
        if (code) return code;
        if (mark) return mark === ' ' ? '☐' : '☑';
        if (spaces && !newline) return whole;
        return offset > 0 && all[offset - 1] !== '\n' ? '  \n' : whole;
      }
    )
    // A zero-width space after `<` leaves it looking the same, but not a tag.
    // A web or mail address in angle brackets is a link, and stays one.
    .replace(/<(?!(?:https?|mailto):[^\s<>]*>)(?=[A-Za-z!?/])/g, '<\u200B');

/** A post's or comment's text, with each `@handle` opening that profile. */
const SocialMarkdown: React.FC<{
  text: string;
  fontSize?: number;
  onMention?: (handle: string) => void;
}> = ({ text, fontSize = 15, onMention }) => (
  <MarkdownMessage
    text={prepare(linkMentions(text))}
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
