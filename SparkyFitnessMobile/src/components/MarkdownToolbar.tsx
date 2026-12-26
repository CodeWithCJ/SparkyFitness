import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Pressable, ScrollView, Text } from 'react-native';
import {
  NOTE_TOOLBAR_ACTIONS,
  type NoteToolbarActionId,
  type ToolbarAction,
} from '@workspace/shared';

/**
 * Toolbar buttons, in display order.
 *
 * Labelled with text glyphs rather than icons: the shared `Icon` map has no
 * bold/italic/heading entries, and inventing SF Symbol names without verifying
 * them on-device risks silent blanks. `B`/`I`/`H2` read unambiguously in a
 * markdown toolbar anyway.
 */
const BUTTONS: {
  id: NoteToolbarActionId;
  glyph: string;
  /**
   * Takes `t` and calls it with a literal key: the i18n audit requires every
   * key to be statically analyzable, so `t(button.labelKey)` is rejected.
   */
  label: (t: TFunction) => string;
  style?: 'bold' | 'italic' | 'strike';
}[] = [
  {
    id: 'bold',
    glyph: 'B',
    label: (t) =>
      t('notes.toolbar.bold', {
        defaultValue: 'Bold',
      }),
    style: 'bold',
  },
  {
    id: 'italic',
    glyph: 'I',
    label: (t) =>
      t('notes.toolbar.italic', {
        defaultValue: 'Italic',
      }),
    style: 'italic',
  },
  {
    id: 'strikethrough',
    glyph: 'S',
    label: (t) =>
      t('notes.toolbar.strikethrough', {
        defaultValue: 'Strikethrough',
      }),
    style: 'strike',
  },
  {
    id: 'heading',
    glyph: 'H',
    label: (t) =>
      t('notes.toolbar.heading', {
        defaultValue: 'Heading',
      }),
  },
  {
    id: 'bulletList',
    glyph: '•',
    label: (t) =>
      t('notes.toolbar.bulletList', {
        defaultValue: 'Bulleted list',
      }),
  },
  {
    id: 'numberedList',
    glyph: '1.',
    label: (t) =>
      t('notes.toolbar.numberedList', {
        defaultValue: 'Numbered list',
      }),
  },
  {
    id: 'taskList',
    glyph: '☐',
    label: (t) =>
      t('notes.toolbar.taskList', {
        defaultValue: 'Checklist (display only)',
      }),
  },
  {
    id: 'quote',
    glyph: '❝',
    label: (t) =>
      t('notes.toolbar.quote', {
        defaultValue: 'Quote',
      }),
  },
  {
    id: 'code',
    glyph: '</>',
    label: (t) =>
      t('notes.toolbar.code', {
        defaultValue: 'Code',
      }),
  },
  {
    id: 'link',
    glyph: '🔗',
    label: (t) =>
      t('notes.toolbar.link', {
        defaultValue: 'Link',
      }),
  },
  {
    id: 'table',
    glyph: '▦',
    label: (t) =>
      t('notes.toolbar.table', {
        defaultValue: 'Table',
      }),
  },
];

/** The scrolling row of formatting buttons above a Markdown text field. */
function MarkdownToolbar({
  onAction,
  without = [],
  children,
}: {
  onAction: (action: ToolbarAction) => void;
  /** Buttons this field does not offer. */
  without?: readonly NoteToolbarActionId[];
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      className="mb-1.5"
      contentContainerStyle={{ gap: 4, paddingVertical: 2 }}
    >
      {BUTTONS.filter((button) => !without.includes(button.id)).map(
        (button) => (
          <Pressable
            key={button.id}
            onPress={() => onAction(NOTE_TOOLBAR_ACTIONS[button.id])}
            accessibilityRole="button"
            accessibilityLabel={button.label(t)}
            className="min-w-[36px] h-9 px-2 rounded-lg bg-raised border border-border-subtle items-center justify-center"
          >
            <Text
              className="text-sm text-text-primary"
              style={{
                fontWeight: button.style === 'bold' ? '700' : '500',
                fontStyle: button.style === 'italic' ? 'italic' : 'normal',
                textDecorationLine:
                  button.style === 'strike' ? 'line-through' : 'none',
              }}
            >
              {button.glyph}
            </Text>
          </Pressable>
        )
      )}
      {children}
    </ScrollView>
  );
}

export default MarkdownToolbar;
