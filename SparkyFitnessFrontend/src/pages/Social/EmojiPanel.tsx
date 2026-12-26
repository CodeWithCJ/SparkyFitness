import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EMOJI_GROUPS,
  searchEmoji,
  type EmojiGroupId,
} from '@workspace/shared';
import { Input } from '@/components/ui/input';

/**
 * The emoji list under a text field. Not a popover: one opened from a dialog
 * cannot be scrolled with the wheel.
 */
export const EmojiPanel = ({ onPick }: { onPick: (emoji: string) => void }) => {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const labels: Record<EmojiGroupId, string> = {
    smileys: t('social.emoji.smileys', 'Smileys'),
    gestures: t('social.emoji.gestures', 'Hands and hearts'),
    activity: t('social.emoji.activity', 'Sport'),
    food: t('social.emoji.food', 'Food and drink'),
    nature: t('social.emoji.nature', 'Nature'),
    objects: t('social.emoji.objects', 'Objects'),
  };
  const found = searchEmoji(search);
  const groups = search.trim()
    ? [{ id: 'found', label: '', items: found }]
    : EMOJI_GROUPS.map((group) => ({ ...group, label: labels[group.id] }));
  return (
    <div className="rounded-xl border bg-popover p-2">
      <Input
        value={search}
        className="h-8 text-sm"
        aria-label={t('social.emoji.search', 'Search emoji')}
        placeholder={t('social.emoji.search', 'Search emoji')}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="mt-2 max-h-48 overflow-y-auto">
        {search.trim() && found.length === 0 && (
          <p className="p-2 text-sm text-muted-foreground">
            {t('social.emoji.none', 'No emoji found.')}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.id}>
            {group.label && (
              <p className="px-1 pb-1 pt-2 text-xs font-medium text-muted-foreground">
                {group.label}
              </p>
            )}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))]">
              {group.items.map(({ emoji, names }) => (
                <button
                  key={emoji}
                  type="button"
                  title={`:${names[0]}:`}
                  className="flex h-9 items-center justify-center rounded text-xl hover:bg-muted"
                  // Keeps the caret where it is in the text.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onPick(emoji)}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
