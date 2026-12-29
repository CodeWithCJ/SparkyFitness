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

// A `<video>` tag outside inline code, escaped like the image opener.
function escapeVideoTags(line: string): string {
  return line
    .split(/(`[^`]*`)/)
    .map((part, index) =>
      index % 2 === 1 ? part : part.replace(/\\*<(?=video)/gi, '\\<')
    )
    .join('');
}

const QUOTE_PREFIX = /^(?: {0,3}> ?)*/;
const LIST_MARKER = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/;
const FENCE = /^(`{3,}|~{3,})/;

type PreparedMarkdown = { markdown: string; hasTable: boolean };

/**
 * One pass over the lines, skipping code: escapes video tags and finds out
 * whether the text holds a table, meaning a delimiter row right under a line
 * with a pipe. Fences are found inside quotes and list items too, and a line
 * indented in a list continues the item rather than starting code. Linear in
 * the length of the text.
 */
function scanMarkdown(source: string): PreparedMarkdown {
  let fence: string | null = null;
  let hasTable = false;
  let prevBlank = true;
  let prevCode = false;
  let inList = false;
  let header: string | null = null;
  const lines = source.split('\n').map((line) => {
    let rest = line.slice(QUOTE_PREFIX.exec(line)?.[0].length ?? 0);
    const marker = LIST_MARKER.exec(rest);
    if (marker) {
      rest = rest.slice(marker[0].length);
    }
    const inner = rest.trimStart();
    const blank = inner.trim() === '';

    if (fence !== null) {
      const close = FENCE.exec(inner);
      const closes =
        close !== null &&
        close[1][0] === fence[0] &&
        close[1].length >= fence.length &&
        inner.slice(close[1].length).trim() === '';
      if (closes) {
        fence = null;
      }
      return line;
    }
    const open = FENCE.exec(inner);
    if (open) {
      fence = open[1];
      prevBlank = false;
      prevCode = true;
      header = null;
      return line;
    }
    const indented = /^( {4}|\t)/.test(rest);
    if (!blank && !marker && !inList && indented && (prevBlank || prevCode)) {
      prevBlank = false;
      prevCode = true;
      header = null;
      return line;
    }
    if (marker) {
      inList = true;
    } else if (!blank && !indented) {
      inList = false;
    }
    if (header !== null && header.includes('|') && isDelimiterRow(inner)) {
      hasTable = true;
    }
    header = blank ? null : inner;
    prevBlank = blank;
    prevCode = false;
    return escapeVideoTags(line);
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
