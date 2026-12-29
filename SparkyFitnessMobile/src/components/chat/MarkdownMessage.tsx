import { useMemo } from 'react';
import { Linking } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  EnrichedMarkdownText,
  type MarkdownStyle,
  type LinkPressEvent,
} from 'react-native-enriched-markdown';
import remend from 'remend';
import { addLog } from '../../services/LogService';

/**
 * Renders an assistant chat message as themed markdown.
 *
 * `react-native-enriched-markdown` is a native md4c renderer. Its built-in
 * `markdownStyle` defaults are light-mode colors that would be invisible on the
 * dark/AMOLED themes, so we override every text-bearing element's color from
 * theme CSS vars (the native side merges per-element, keeping its default sizes
 * and margins). LaTeX math parsing is disabled at runtime via `md4cFlags`; the
 * optional native math libs are excluded from the build separately by the
 * `withEnrichedMarkdownNoMath` config plugin.
 *
 * While the model streams, it emits partial markdown (an unclosed `**`, a
 * half-typed link). We repair the tail on the JS thread with `remend` before
 * rendering — cheap for chat-sized text — and let the native `streamingAnimation`
 * fade in newly appended characters.
 */

const MD4C_FLAGS = { latexMath: false } as const;
// Math is off, so don't let remend complete `$$…$$` (it would only render as
// literal dollar signs). `text-only` shows a half-streamed link as plain text
// instead of a tappable placeholder URL.
const REMEND_OPTIONS = { katex: false, linkMode: 'text-only' } as const;
/** The row of dashes under a table's header: `|---|:--:|`, `--- | ---`. */
function isDelimiterRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) {
    return false;
  }
  const cells = trimmed.split('|');
  if (cells[0].trim() === '') {
    cells.shift();
  }
  if (cells.length > 0 && cells[cells.length - 1].trim() === '') {
    cells.pop();
  }
  return (
    cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.trim()))
  );
}

function escapeText(text: string): string {
  return text.replace(/\\*<(?=video)/gi, '\\<');
}

// Escapes `<video>` tags like the image opener, except inside inline code. The
// span state carries over lines, as a code span can cross a line break.
function escapeVideoTags(line: string, span: { ticks: number }): string {
  const runs = /`+/g;
  let out = '';
  let last = 0;
  let match = runs.exec(line);
  while (match) {
    const text = line.slice(last, match.index);
    out += span.ticks === 0 ? escapeText(text) : text;
    out += match[0];
    if (span.ticks === 0) {
      span.ticks = match[0].length;
    } else if (span.ticks === match[0].length) {
      span.ticks = 0;
    }
    last = match.index + match[0].length;
    match = runs.exec(line);
  }
  const tail = line.slice(last);
  return out + (span.ticks === 0 ? escapeText(tail) : tail);
}

const QUOTE_PREFIX = /^(?: {0,3}> ?)*/;
const ONE_QUOTE = /^ {0,3}> ?/;
const LIST_MARKER = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/;
const FENCE = /^(`{3,}|~{3,})/;
const VIDEO_BLOCK = /^<video(?=[\s/>]|$)/i;

type PreparedMarkdown = { markdown: string; hasTable: boolean };
type OpenFence = {
  char: string;
  length: number;
  quote: number;
  indent: number;
};

/** Takes off at most `count` quote markers, the ones the fence sits in. */
function stripQuotes(line: string, count: number): string {
  let text = line;
  for (let i = 0; i < count; i++) {
    const match = ONE_QUOTE.exec(text);
    if (!match) {
      break;
    }
    text = text.slice(match[0].length);
  }
  return text;
}

/**
 * Width of the leading whitespace in columns, a tab going to the next four.
 * start is the column the text begins at, as a tab stop depends on it.
 */
function indentOf(text: string, start = 0): number {
  let column = start;
  for (const char of text) {
    if (char === ' ') {
      column += 1;
    } else if (char === '\t') {
      column += 4 - (column % 4);
    } else {
      break;
    }
  }
  return column - start;
}

/** The text of a line once all its quote and list markers are off. */
function stripContainers(line: string): string {
  let text = line;
  for (let i = 0; i < 32; i++) {
    const match = ONE_QUOTE.exec(text) ?? LIST_MARKER.exec(text);
    if (!match) {
      break;
    }
    text = text.slice(match[0].length);
  }
  return text.trimStart();
}

/**
 * One pass over the lines, skipping code: escapes video tags and finds out
 * whether the text holds a table, meaning a delimiter row right under a line
 * with a pipe. Fences are found inside quotes and list items too and end with
 * their container, and a line indented in a list continues the item rather
 * than starting code. Linear in the length of the text.
 */
function scanMarkdown(source: string): PreparedMarkdown {
  let fence: OpenFence | null = null;
  let hasTable = false;
  let prevBlank = true;
  let prevCode = false;
  let inList = false;
  let listIndent = 0;
  let header: string | null = null;
  const span = { ticks: 0 };
  const lines = source.split('\n').map((line) => {
    const quoteText = QUOTE_PREFIX.exec(line)?.[0] ?? '';
    const quote = quoteText.split('>').length - 1;

    // Inside a fence only its own quote markers come off, so a `>` or a fence
    // line in the code stays code. It ends with the quote or list item that
    // holds it.
    if (fence !== null) {
      const text = stripQuotes(line, fence.quote);
      const body = text.trimStart();
      const left =
        body.trim() !== '' &&
        (quote < fence.quote ||
          (fence.indent > 0 &&
            indentOf(text, line.length - text.length) < fence.indent));
      if (!left) {
        const found = FENCE.exec(body);
        const closes =
          found !== null &&
          indentOf(text, line.length - text.length) - fence.indent <= 3 &&
          found[1][0] === fence.char &&
          found[1].length >= fence.length &&
          body.slice(found[1].length).trim() === '';
        if (closes) {
          fence = null;
        }
        return line;
      }
      fence = null;
    }

    const afterQuote = line.slice(quoteText.length);
    const lead = indentOf(afterQuote, quoteText.length);
    let rest = afterQuote;
    const marker = LIST_MARKER.exec(rest);
    if (marker) {
      rest = rest.slice(marker[0].length);
    }
    const inner = rest.trimStart();
    const blank = inner.trim() === '';

    if (!marker && !blank && inList && lead < listIndent) {
      inList = false;
      listIndent = 0;
    }
    if (marker) {
      inList = true;
      listIndent = marker[0].length;
    }
    const restStart = quoteText.length + (marker ? marker[0].length : 0);
    const relative = marker ? indentOf(rest, restStart) : lead - listIndent;
    const found = relative <= 3 ? FENCE.exec(inner) : null;
    // A backtick fence cannot have a backtick in its info string.
    const opens =
      found !== null &&
      !(found[1][0] === '`' && inner.slice(found[1].length).includes('`'));
    if (found && opens) {
      fence = {
        char: found[1][0],
        length: found[1].length,
        quote,
        indent: inList ? listIndent : 0,
      };
      prevBlank = false;
      prevCode = true;
      header = null;
      return line;
    }
    const indented = indentOf(rest, restStart) >= 4;
    if (!blank && !marker && !inList && indented && (prevBlank || prevCode)) {
      prevBlank = false;
      prevCode = true;
      header = null;
      return line;
    }
    if (header !== null && header.includes('|') && isDelimiterRow(inner)) {
      hasTable = true;
    }
    // A `<video` at the start of a line is a block of its own to the native
    // parser, which interrupts any open code span.
    if (blank || VIDEO_BLOCK.test(stripContainers(line))) {
      span.ticks = 0;
    }
    header = blank ? null : inner;
    prevBlank = blank;
    prevCode = false;
    return escapeVideoTags(line, span);
  });
  return { markdown: lines.join('\n'), hasTable };
}
function prepareMarkdown(text: string): PreparedMarkdown {
  const repaired = remend(text, REMEND_OPTIONS);
  return scanMarkdown(repaired.replace(/\\*!\[/g, '\\!['));
}
function openLink({ url }: LinkPressEvent) {
  if (!/^https?:\/\//i.test(url)) return;
  Linking.openURL(url).catch((error) => {
    addLog('Failed to open chat link', 'WARNING', [url, String(error)]);
  });
}

export default function MarkdownMessage({
  text,
  color,
  fontSize,
  streaming = true,
  styleOverrides,
  onLink,
}: {
  text: string;
  /** Body text color. Defaults to the theme's primary text color. */
  color?: string;
  /** Paragraph font size. Defaults to the renderer's built-in 16px. */
  fontSize?: number;
  /** Fade in appended characters. Leave off for already-complete text. */
  streaming?: boolean;
  /** Per-element style overrides merged over the themed defaults. */
  styleOverrides?: MarkdownStyle;
  /** Handles a link inside the app; answer false to open it as usual. */
  onLink?: (url: string) => boolean;
}) {
  const [textPrimary, muted, accent, raised, background, border] =
    useCSSVariable([
      '--color-text-primary',
      '--color-text-muted',
      '--color-accent-primary',
      '--color-raised',
      '--color-background',
      '--color-border-subtle',
    ]) as [string, string, string, string, string, string];

  const body = color ?? textPrimary;

  const markdownStyle = useMemo<MarkdownStyle>(
    () => ({
      // Only set fontSize when overridden — passing `undefined` would clobber
      // the renderer's default 16px (its per-element merge is a plain spread).
      paragraph: fontSize
        ? { color: body, fontSize, lineHeight: Math.round(fontSize * 1.4) }
        : { color: body },
      h1: { color: body },
      h2: { color: body },
      h3: { color: body },
      h4: { color: body },
      h5: { color: body },
      h6: { color: body },
      strong: { color: body },
      em: { color: body },
      list: { color: body, markerColor: body, bulletColor: body },
      blockquote: { color: muted, borderColor: border },
      link: { color: accent, underline: true },
      code: { color: body, backgroundColor: raised },
      codeBlock: {
        color: body,
        backgroundColor: background,
        borderColor: border,
      },
      thematicBreak: { color: border },
      strikethrough: { color: muted },
      table: {
        ...(fontSize
          ? { fontSize, lineHeight: Math.round(fontSize * 1.4) }
          : undefined),
        color: body,
        headerTextColor: body,
        headerBackgroundColor: raised,
        rowEvenBackgroundColor: background,
        rowOddBackgroundColor: background,
        borderColor: border,
      },
      ...styleOverrides,
    }),
    [body, muted, accent, raised, background, border, fontSize, styleOverrides]
  );

  // The native API has no image filter. Escaping the image opener blocks
  // inline and reference images before native code can start a download. A
  // `<video>` tag is escaped too: the github flavor plays it natively on iOS.
  // Only the github flavor draws tables. Text without one keeps the default
  // renderer, whose streaming fade and single text view suit plain chat.
  const { markdown, hasTable } = useMemo(() => prepareMarkdown(text), [text]);

  return (
    <EnrichedMarkdownText
      markdown={markdown}
      markdownStyle={markdownStyle}
      flavor={hasTable ? 'github' : 'commonmark'}
      md4cFlags={MD4C_FLAGS}
      streamingAnimation={streaming}
      // A selectable native TextView uses ArrowKeyMovementMethod, whose
      // setText path adds a selection span that triggers checkForResize() —
      // which dereferences layoutParams and NPE-crashes (Android only) when a
      // recycled FlatList cell applies its async render after layoutParams has
      // gone null. Chat copies via the message action bar's Copy button, so we
      // don't need drag-to-select here.
      selectable={false}
      onLinkPress={(event) => {
        if (!onLink?.(event.url)) openLink(event);
      }}
    />
  );
}
