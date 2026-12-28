import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bold,
  Code,
  Heading2,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Smile,
  Strikethrough,
} from 'lucide-react';
import { Extension, InputRule } from '@tiptap/core';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Markdown } from '@tiptap/markdown';
import { matchTypedEmoji, openTrigger, searchEmoji } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSocialPeople } from '@/hooks/Social/useSocialData';
import { useDebounce } from '@/hooks/useDebounce';
import { cn } from '@/lib/utils';
import { EmojiPanel } from './EmojiPanel';
import { SocialAvatar } from './SocialAvatar';
import { SOCIAL_TEXT_CLASS } from './SocialText';

/** `:)` and `:fire:` become emoji as they are typed; Backspace undoes it. */
const TypedEmoji = Extension.create({
  name: 'typedEmoji',
  addInputRules() {
    return [
      new InputRule({
        find: (text) => {
          const found = matchTypedEmoji(text);
          return found && { index: found.start, text: text.slice(found.start) };
        },
        handler: ({ state, range, match }) => {
          const found = matchTypedEmoji(match[0]);
          if (!found) return;
          state.tr.insertText(found.emoji + found.suffix, range.from, range.to);
        },
      }),
    ];
  },
});

interface Trigger {
  kind: 'mention' | 'emoji';
  query: string;
  from: number;
  to: number;
  top: number;
  left: number;
}

const LIST_WIDTH = 256;

export interface SocialEditorProps {
  /** Read once; give the editor a new `key` to start over. */
  initialValue: string;
  onChange: (markdown: string) => void;
  label: string;
  placeholder: string;
  /** A comment is one rounded field: Enter sends it. */
  compact?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  onSubmit?: () => void;
  children?: ReactNode;
}

/**
 * The text field of posts and comments: formatting shown as you type, with
 * lists of people after `@` and of emoji after `:`. Stores Markdown.
 */
export const SocialEditor = ({
  initialValue,
  onChange,
  label,
  placeholder,
  compact = false,
  disabled = false,
  autoFocus = false,
  onSubmit,
  children,
}: SocialEditorProps) => {
  const { t } = useTranslation();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [active, setActive] = useState(0);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  // Where a list was closed with Escape, so typing on does not reopen it.
  const dismissed = useRef<number | null>(null);

  const readTrigger = (editor: Editor) => {
    const { selection } = editor.state;
    const { $from, empty, from } = selection;
    const found =
      empty && editor.isFocused && !editor.isActive('code')
        ? openTrigger(
            $from.parent.textBetween(0, $from.parentOffset, '\n', '\ufffc')
          )
        : null;
    if (!found) {
      dismissed.current = null;
      setTrigger(null);
      return;
    }
    const start = $from.start() + found.start;
    if (dismissed.current === start) return;
    const box = wrapRef.current?.getBoundingClientRect();
    const caret = editor.view.coordsAtPos(start);
    setActive(0);
    setTrigger({
      kind: found.kind,
      query: found.query,
      from: start,
      to: from,
      top: caret.bottom - (box?.top ?? 0) + 4,
      left: Math.max(
        0,
        Math.min(
          caret.left - (box?.left ?? 0),
          (box?.width ?? LIST_WIDTH) - LIST_WIDTH
        )
      ),
    });
  };

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    autofocus: autoFocus ? 'end' : false,
    editable: !disabled,
    extensions: [
      // Markdown has no underline, so it could not be saved.
      StarterKit.configure({ underline: false, link: { openOnClick: false } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Markdown,
      TypedEmoji,
    ],
    content: initialValue,
    contentType: 'markdown',
    editorProps: {
      attributes: {
        class: cn(
          SOCIAL_TEXT_CLASS,
          'focus:outline-none',
          compact ? 'max-h-40 overflow-y-auto' : 'min-h-28 text-base'
        ),
        role: 'textbox',
        'aria-label': label,
        'aria-multiline': 'true',
      },
    },
    onUpdate: ({ editor: current }) => {
      onChange(current.getText().trim() ? current.getMarkdown().trim() : '');
      readTrigger(current);
    },
    onSelectionUpdate: ({ editor: current }) => readTrigger(current),
    onBlur: () => setTrigger(null),
  });

  const query = useDebounce(trigger?.query ?? '', 200);
  const people = useSocialPeople('search', query, trigger?.kind === 'mention');
  const suggestions: { id: string; insert: string; row: ReactNode }[] =
    trigger?.kind === 'mention'
      ? (people.data ?? []).slice(0, 6).map((person) => ({
          id: person.user_id,
          insert: `@${person.handle}`,
          row: (
            <>
              <SocialAvatar person={person} className="h-7 w-7" />
              <span className="min-w-0 text-left leading-tight">
                <span className="block truncate font-medium">
                  {person.display_name}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  @{person.handle}
                </span>
              </span>
            </>
          ),
        }))
      : trigger?.kind === 'emoji'
        ? searchEmoji(trigger.query, 6).map(({ emoji, names }) => ({
            id: emoji,
            insert: emoji,
            row: (
              <>
                <span className="text-lg">{emoji}</span>
                <span className="truncate">:{names[0]}:</span>
              </>
            ),
          }))
        : [];
  const listOpen = suggestions.length > 0;
  const highlighted = Math.min(active, suggestions.length - 1);

  const accept = (index: number) => {
    const chosen = suggestions[index];
    if (disabled || !chosen || !trigger) return;
    editor
      ?.chain()
      .focus()
      .insertContentAt(
        { from: trigger.from, to: trigger.to },
        { type: 'text', text: `${chosen.insert} ` }
      )
      .run();
    setTrigger(null);
  };

  // Runs before the editor sees the key, which it then leaves alone.
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const inText = editor?.view.dom.contains(event.target as Node);
    if (!inText) return;
    const take = (action: () => void) => {
      event.preventDefault();
      event.stopPropagation();
      action();
    };
    if (listOpen) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) {
        return take(() =>
          setActive(
            (highlighted + step + suggestions.length) % suggestions.length
          )
        );
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        return take(() => accept(highlighted));
      }
      if (event.key === 'Escape') {
        return take(() => {
          dismissed.current = trigger?.from ?? null;
          setTrigger(null);
        });
      }
    }
    if (compact && event.key === 'Enter' && !event.shiftKey) {
      take(() => onSubmit?.());
    }
  };

  const saveLink = () => {
    const raw = link?.trim();
    if (!raw || !editor) return setLink(null);
    const href = /^https?:\/\//i.test(raw)
      ? raw
      : `https://${raw.replace(/^[a-z][a-z0-9+.-]*:\/*/i, '')}`;
    const chain = editor.chain().focus();
    if (editor.state.selection.empty && !editor.isActive('link')) {
      chain
        .insertContent({
          type: 'text',
          text: href,
          marks: [{ type: 'link', attrs: { href } }],
        })
        .run();
    } else {
      chain.extendMarkRange('link').setLink({ href }).run();
    }
    setLink(null);
  };

  const run = (command: (chain: ReturnType<Editor['chain']>) => unknown) => {
    if (editor) command(editor.chain().focus());
  };
  const tools: {
    label: string;
    icon: typeof Bold;
    active?: string;
    onClick: () => void;
  }[] = [
    {
      label: t('journal.toolbar.bold', 'Bold'),
      icon: Bold,
      active: 'bold',
      onClick: () => run((chain) => chain.toggleBold().run()),
    },
    {
      label: t('journal.toolbar.italic', 'Italic'),
      icon: Italic,
      active: 'italic',
      onClick: () => run((chain) => chain.toggleItalic().run()),
    },
    {
      label: t('journal.toolbar.strike', 'Strikethrough'),
      icon: Strikethrough,
      active: 'strike',
      onClick: () => run((chain) => chain.toggleStrike().run()),
    },
    {
      label: t('journal.toolbar.heading', 'Heading'),
      icon: Heading2,
      active: 'heading',
      onClick: () => run((chain) => chain.toggleHeading({ level: 2 }).run()),
    },
    {
      label: t('journal.toolbar.quote', 'Quote'),
      icon: Quote,
      active: 'blockquote',
      onClick: () => run((chain) => chain.toggleBlockquote().run()),
    },
    {
      label: t('journal.toolbar.bullets', 'Bulleted list'),
      icon: List,
      active: 'bulletList',
      onClick: () => run((chain) => chain.toggleBulletList().run()),
    },
    {
      label: t('journal.toolbar.numbers', 'Numbered list'),
      icon: ListOrdered,
      active: 'orderedList',
      onClick: () => run((chain) => chain.toggleOrderedList().run()),
    },
    {
      label: t('journal.toolbar.checklist', 'Checklist'),
      icon: ListChecks,
      active: 'taskList',
      onClick: () => run((chain) => chain.toggleTaskList().run()),
    },
    {
      label: t('social.composer.code', 'Code'),
      icon: Code,
      active: 'code',
      onClick: () => run((chain) => chain.toggleCode().run()),
    },
    {
      label: t('social.composer.link', 'Link'),
      icon: Link2,
      active: 'link',
      onClick: () =>
        editor?.isActive('link')
          ? run((chain) => chain.extendMarkRange('link').unsetLink().run())
          : setLink(link === null ? '' : null),
    },
    {
      label: t('journal.toolbar.divider', 'Divider line'),
      icon: Minus,
      onClick: () => run((chain) => chain.setHorizontalRule().run()),
    },
  ];

  const emojiButton = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-8 w-8 shrink-0"
      aria-label={t('social.composer.emoji', 'Emoji')}
      aria-expanded={emojiOpen}
      title={t('social.composer.emoji', 'Emoji')}
      onMouseDown={(event) => event.preventDefault()}
      disabled={disabled}
      onClick={() => setEmojiOpen(!emojiOpen)}
    >
      <Smile className="h-4 w-4" />
    </Button>
  );

  return (
    <div className="min-w-0 flex-1 space-y-2">
      <div
        ref={wrapRef}
        className={cn(
          'relative',
          compact &&
            'flex items-end gap-1 rounded-3xl border bg-background py-1 pl-4 pr-1 focus-within:ring-2 focus-within:ring-ring'
        )}
        onKeyDownCapture={onKeyDownCapture}
      >
        <div className={cn('relative min-w-0 flex-1', compact && 'py-1')}>
          {/* An empty list or quote shows its own marker instead. */}
          {editor?.isEmpty && editor.isActive('paragraph') && (
            <span
              aria-hidden
              className={cn(
                'pointer-events-none absolute left-0 truncate text-muted-foreground',
                compact ? 'text-[15px]' : 'text-base'
              )}
            >
              {editor.isActive('listItem') ||
              editor.isActive('taskItem') ||
              editor.isActive('blockquote')
                ? ''
                : placeholder}
            </span>
          )}
          <EditorContent editor={editor} />
        </div>
        {compact && emojiButton}
        {listOpen && trigger && (
          <ul
            role="listbox"
            data-social-suggestions
            className="absolute z-50 overflow-hidden rounded-lg border bg-popover py-1 text-sm shadow-lg"
            style={{ top: trigger.top, left: trigger.left, width: LIST_WIDTH }}
          >
            {suggestions.map(({ id, row }, index) => (
              <li key={id} role="option" aria-selected={index === highlighted}>
                <button
                  type="button"
                  tabIndex={-1}
                  className={cn(
                    'flex w-full items-center gap-2 px-3 py-1.5',
                    index === highlighted && 'bg-muted'
                  )}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => accept(index)}
                >
                  {row}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {!compact && (
        <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-muted/40 p-1">
          {tools.map(({ label: name, icon: Icon, active: mark, onClick }) => {
            const on = Boolean(mark && editor?.isActive(mark));
            return (
              <Button
                key={name}
                type="button"
                variant="ghost"
                size="icon"
                className={cn('h-8 w-8', on && 'bg-muted text-primary')}
                aria-label={name}
                aria-pressed={mark ? on : undefined}
                title={name}
                onMouseDown={(event) => event.preventDefault()}
                onClick={onClick}
              >
                <Icon className="h-4 w-4" />
              </Button>
            );
          })}
          {emojiButton}
          {children}
        </div>
      )}
      {link !== null && (
        <div className="flex gap-2">
          <Input
            autoFocus
            value={link}
            className="h-9"
            aria-label={t('social.composer.linkAddress', 'Web address')}
            placeholder="https://"
            onChange={(event) => setLink(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              saveLink();
            }}
          />
          <Button type="button" size="sm" className="h-9" onClick={saveLink}>
            {t('social.composer.addLink', 'Add link')}
          </Button>
        </div>
      )}
      {emojiOpen && !disabled && (
        <EmojiPanel
          onPick={(emoji) =>
            editor
              ?.chain()
              .focus()
              .insertContent({ type: 'text', text: emoji })
              .run()
          }
        />
      )}
    </div>
  );
};
