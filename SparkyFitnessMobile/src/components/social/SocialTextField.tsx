import React, { useRef, useState } from 'react';
import {
  Pressable,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import {
  applyToolbarAction,
  matchTypedEmoji,
  openTrigger,
  searchEmoji,
  type ToolbarAction,
} from '@workspace/shared';
import MarkdownToolbar from '../MarkdownToolbar';
import { useDebounce } from '../../hooks/useDebounce';
import { useSocialPeople } from '../../hooks/useSocial';
import SocialAvatar from './SocialAvatar';
import SocialMarkdown from './SocialMarkdown';

interface SocialTextFieldProps {
  value: string;
  onChange: (text: string) => void;
  maxLength: number;
  placeholder: string;
  /** Shows the formatting buttons and Preview. */
  toolbar?: boolean;
  editable?: boolean;
  className: string;
  testID?: string;
}

/**
 * Where typing ended. What followed the selection still follows the caret;
 * when that doesn't hold, it is right before the common ending.
 */
function caretAfterChange(
  previous: string,
  next: string,
  selection: { start: number; end: number }
): number {
  const caret = next.length - (previous.length - selection.end);
  if (
    selection.end <= previous.length &&
    caret >= 0 &&
    next.slice(caret) === previous.slice(selection.end) &&
    next.slice(0, selection.start) === previous.slice(0, selection.start)
  ) {
    return caret;
  }
  let same = 0;
  while (
    same < Math.min(previous.length, next.length) &&
    previous[previous.length - 1 - same] === next[next.length - 1 - same]
  ) {
    same += 1;
  }
  return next.length - same;
}

/**
 * The text field of posts and comments. `@` lists people, `:name` lists emoji,
 * and a typed smiley becomes its emoji.
 */
const SocialTextField: React.FC<SocialTextFieldProps> = ({
  value,
  onChange,
  maxLength,
  placeholder,
  toolbar = false,
  editable = true,
  className,
  testID,
}) => {
  const { t } = useTranslation();
  const [muted] = useCSSVariable(['--color-text-muted']) as [string];
  const inputRef = useRef<TextInputInstance>(null);
  const [selection, setSelection] = useState({
    start: value.length,
    end: value.length,
  });
  // Set for one render to move the caret, then released: a selection held on
  // to makes the caret jump while typing on Android.
  const [forced, setForced] = useState<typeof selection>();
  const [preview, setPreview] = useState(false);

  const moveTo = (start: number, end = start) => {
    setSelection({ start, end });
    setForced({ start, end });
  };

  const change = (next: string) => {
    const caret = caretAfterChange(value, next, selection);
    const typed =
      next.length > value.length ? matchTypedEmoji(next.slice(0, caret)) : null;
    if (typed) {
      const head = next.slice(0, typed.start) + typed.emoji + typed.suffix;
      onChange(head + next.slice(caret));
      moveTo(head.length);
      return;
    }
    onChange(next);
    setSelection({ start: caret, end: caret });
  };

  const format = (action: ToolbarAction) => {
    const result = applyToolbarAction(
      action,
      value,
      selection.start,
      selection.end
    );
    if (result.text.length > maxLength) return;
    onChange(result.text);
    moveTo(result.selectionStart, result.selectionEnd);
    inputRef.current?.focus();
  };

  const trigger =
    editable && !preview && selection.start === selection.end
      ? openTrigger(value.slice(0, selection.start))
      : null;
  const query = useDebounce(trigger?.query ?? '', 200);
  const people = useSocialPeople('search', query, trigger?.kind === 'mention');
  const insert = (text: string) => {
    if (!trigger) return;
    const head = `${value.slice(0, trigger.start)}${text} `;
    const next = head + value.slice(selection.start);
    if (next.length > maxLength) return;
    onChange(next);
    moveTo(head.length);
  };

  const onSelectionChange: TextInputProps['onSelectionChange'] = (event) => {
    setSelection(event.nativeEvent.selection);
    if (forced) setForced(undefined);
  };

  const row =
    'min-h-11 flex-row items-center gap-3 px-3 py-1.5 active:opacity-70';
  return (
    <View className="flex-1">
      {toolbar ? (
        <>
          <Pressable
            className="mb-1 self-end active:opacity-70"
            hitSlop={10}
            accessibilityRole="button"
            onPress={() => setPreview(!preview)}
          >
            <Text className="text-xs font-semibold text-accent-primary">
              {preview
                ? t('notes.write', { defaultValue: 'Write' })
                : t('notes.preview', { defaultValue: 'Preview' })}
            </Text>
          </Pressable>
          {preview ? null : (
            <MarkdownToolbar onAction={format} without={['table']} />
          )}
        </>
      ) : null}
      {preview ? (
        <View className={className}>
          <SocialMarkdown text={value} />
        </View>
      ) : (
        <TextInput
          ref={inputRef}
          className={className}
          style={{ textAlignVertical: 'top' }}
          value={value}
          onChangeText={change}
          onSelectionChange={onSelectionChange}
          selection={forced}
          editable={editable}
          multiline
          maxLength={maxLength}
          placeholder={placeholder}
          placeholderTextColor={muted}
          testID={testID}
        />
      )}
      {trigger?.kind === 'mention' && people.data?.length ? (
        <View className="mt-1 rounded-xl border border-border-subtle bg-surface">
          {people.data.slice(0, 5).map((person) => (
            <Pressable
              key={person.user_id}
              className={row}
              accessibilityRole="button"
              onPress={() => insert(`@${person.handle}`)}
            >
              <SocialAvatar person={person} />
              <View className="flex-1">
                <Text className="text-sm font-semibold text-text-primary">
                  {person.display_name}
                </Text>
                <Text className="text-xs text-text-muted">
                  @{person.handle}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}
      {trigger?.kind === 'emoji' ? (
        <View className="mt-1 flex-row flex-wrap">
          {searchEmoji(trigger.query, 8).map(({ emoji, names }) => (
            <Pressable
              key={emoji}
              className="h-11 w-11 items-center justify-center active:opacity-70"
              accessibilityRole="button"
              accessibilityLabel={names[0]}
              onPress={() => insert(emoji)}
            >
              <Text className="text-2xl">{emoji}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
};

export default SocialTextField;
