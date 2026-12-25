import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bold,
  Italic,
  ImagePlus,
  List,
  MapPin,
  NotebookPen,
  Smile,
  Strikethrough,
  X,
} from 'lucide-react';
import {
  applyToolbarAction,
  NOTE_TOOLBAR_ACTIONS,
  SOCIAL_AUDIENCES,
  SOCIAL_MAX_ATTACHMENTS,
  SOCIAL_MAX_PHOTOS,
  SOCIAL_POST_MAX_LENGTH,
  type SocialAttachmentRequest,
  type SocialAudience,
  type SocialOwnProfile,
  type SocialPost,
  type ToolbarAction,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useSocialMutation } from '@/hooks/Social/useSocial';
import { socialActions } from '@/hooks/Social/useSocialData';
import { DiaryPicker } from './DiaryPicker';
import type { SharedEntry } from './shareDraft';
import { SocialAvatar } from './SocialAvatar';
import { AUDIENCE_ICONS, audienceHint, audienceLabel } from './socialCopy';

const EMOJI = [
  '😀',
  '😄',
  '😊',
  '😍',
  '😎',
  '🤩',
  '😅',
  '😂',
  '🥲',
  '😴',
  '🤤',
  '🥵',
  '💪',
  '👏',
  '🙌',
  '👍',
  '🔥',
  '✨',
  '🎉',
  '🏆',
  '🥇',
  '❤️',
  '💯',
  '🏃',
  '🚴',
  '🏊',
  '🏋️',
  '🧘',
  '🥾',
  '⚽',
  '🥗',
  '🍎',
  '🍌',
  '🥑',
  '🍳',
  '🍚',
  '🍗',
  '🍕',
  '☕',
  '💧',
];

/** The "what people see" switches of each kind of card, with its default. */
function choicesFor(
  t: ReturnType<typeof useTranslation>['t'],
  kind: SocialAttachmentRequest['kind']
): { key: string; label: string; on: boolean }[] {
  const nutrition = t('social.share.nutrition', 'Calories and macros');
  const photo = t('social.share.photo', 'Photo');
  switch (kind) {
    case 'food':
      return [
        { key: 'show_nutrition', label: nutrition, on: true },
        { key: 'show_photo', label: photo, on: true },
      ];
    case 'meal':
      return [
        { key: 'show_nutrition', label: nutrition, on: true },
        {
          key: 'show_items',
          label: t('social.share.items', 'What was in it'),
          on: true,
        },
        { key: 'show_photo', label: photo, on: true },
      ];
    case 'workout':
      return [
        {
          key: 'show_sets',
          label: t('social.share.sets', 'Exercises and top sets'),
          on: true,
        },
        {
          key: 'show_route',
          label: t('social.share.route', 'Route (ends trimmed)'),
          on: false,
        },
        {
          key: 'show_calories',
          label: t('social.share.calories', 'Calories'),
          on: false,
        },
        {
          key: 'show_heart_rate',
          label: t('social.share.heartRate', 'Heart rate'),
          on: false,
        },
        {
          key: 'show_notes',
          label: t('social.share.notes', 'Workout notes'),
          on: false,
        },
      ];
    case 'day':
      return [
        {
          key: 'show_calories',
          label: t('social.share.calories', 'Calories'),
          on: false,
        },
        {
          key: 'show_macros',
          label: t('social.share.macros', 'Macros'),
          on: false,
        },
        {
          key: 'show_exercise',
          label: t('social.share.exercise', 'Exercise time'),
          on: true,
        },
        {
          key: 'show_body_weight',
          label: t('social.share.bodyWeight', 'Body weight'),
          on: false,
        },
      ];
  }
}

type Entry = SharedEntry & { choices: Record<string, boolean> };

export interface ComposerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: SocialOwnProfile;
  isChild: boolean;
  /** A diary entry to start with ("Share to Social"). */
  initialEntry?: SharedEntry | null;
  repost?: SocialPost | null;
  editing?: SocialPost | null;
}

/** Writes a new post, re-shares one, or edits the text and audience of one. */
export const Composer = ({
  open,
  onOpenChange,
  profile,
  isChild,
  initialEntry,
  repost,
  editing,
}: ComposerProps) => {
  const { t } = useTranslation();
  const withChoices = (entry: SharedEntry): Entry => ({
    ...entry,
    choices: {},
  });
  const [body, setBody] = useState(editing?.body ?? '');
  const [audience, setAudience] = useState<SocialAudience>(
    editing?.audience ?? profile.default_audience
  );
  const [place, setPlace] = useState(editing?.place?.name ?? '');
  const [showPlace, setShowPlace] = useState(Boolean(editing?.place));
  const [photos, setPhotos] = useState<File[]>([]);
  const [alts, setAlts] = useState<string[]>([]);
  const [entries, setEntries] = useState<Entry[]>(
    initialEntry ? [withChoices(initialEntry)] : []
  );
  const [picking, setPicking] = useState(false);
  // One id per opening, so pressing Post again after a lost answer is safe.
  const [clientId] = useState(() => crypto.randomUUID());
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const previews = useMemo(
    () => photos.map((photo) => URL.createObjectURL(photo)),
    [photos]
  );
  useEffect(
    () => () => previews.forEach((url) => URL.revokeObjectURL(url)),
    [previews]
  );

  const save = useSocialMutation<void, SocialPost>(
    () =>
      editing
        ? socialActions.updatePost(editing.id, {
            body,
            audience,
            place: place.trim() ? { name: place.trim() } : null,
          })
        : socialActions.createPost(
            {
              client_id: clientId,
              audience,
              body,
              place: place.trim() ? { name: place.trim() } : null,
              attachments: entries.map(
                (entry) =>
                  ({
                    ...entry.request,
                    ...entry.choices,
                  }) as SocialAttachmentRequest
              ),
              photo_alt_texts: photos.map((_, i) => alts[i]?.trim() || null),
              repost_of: repost?.id,
            },
            photos
          ),
    () => onOpenChange(false)
  );

  const format = (action: ToolbarAction) => {
    const field = textRef.current;
    if (!field) return;
    const next = applyToolbarAction(
      action,
      body,
      field.selectionStart,
      field.selectionEnd
    );
    setBody(next.text);
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(next.selectionStart, next.selectionEnd);
    });
  };

  const addEmoji = (emoji: string) => {
    const at = textRef.current?.selectionStart ?? body.length;
    setBody(body.slice(0, at) + emoji + body.slice(at));
  };

  const audiences = isChild
    ? (['family', 'private'] as const)
    : SOCIAL_AUDIENCES;
  const empty =
    !body.trim() && !repost && photos.length === 0 && entries.length === 0;

  const tools = [
    {
      label: t('markdownEditor.bold', 'Bold'),
      icon: Bold,
      action: NOTE_TOOLBAR_ACTIONS.bold,
    },
    {
      label: t('markdownEditor.italic', 'Italic'),
      icon: Italic,
      action: NOTE_TOOLBAR_ACTIONS.italic,
    },
    {
      label: t('social.composer.strikethrough', 'Strikethrough'),
      icon: Strikethrough,
      action: NOTE_TOOLBAR_ACTIONS.strikethrough,
    },
    {
      label: t('social.composer.list', 'List'),
      icon: List,
      action: NOTE_TOOLBAR_ACTIONS.bulletList,
    },
  ];

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[92vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing
                ? t('social.composer.editTitle', 'Edit post')
                : repost
                  ? t('social.composer.repostTitle', 'Re-share')
                  : t('social.composer.title', 'New post')}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {t(
                'social.composer.description',
                'Write a post and choose who sees it.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-3">
            <SocialAvatar person={profile} />
            <div>
              <div className="font-medium leading-tight">
                {profile.display_name}
              </div>
              <Select
                value={audience}
                onValueChange={(value) => setAudience(value as SocialAudience)}
              >
                <SelectTrigger
                  className="mt-1 h-7 w-auto gap-1.5 text-xs"
                  aria-label={t('social.composer.audience', 'Who can see this')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {audiences.map((value) => {
                    const Icon = AUDIENCE_ICONS[value];
                    return (
                      <SelectItem
                        key={value}
                        value={value}
                        title={audienceHint(t, value)}
                      >
                        <span className="flex items-center gap-2">
                          <Icon className="h-3.5 w-3.5" />
                          {audienceLabel(t, value)}
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
          </div>

          <Textarea
            ref={textRef}
            value={body}
            maxLength={SOCIAL_POST_MAX_LENGTH}
            rows={5}
            aria-label={t('social.composer.text', 'Post text')}
            placeholder={t(
              'social.composer.placeholder',
              'How did it go? Use @handle to mention someone.'
            )}
            className="resize-y border-0 px-0 text-base shadow-none focus-visible:ring-0"
            onChange={(event) => setBody(event.target.value)}
          />

          {showPlace && (
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
              <Input
                value={place}
                maxLength={120}
                aria-label={t('social.composer.place', 'Place')}
                placeholder={t('social.composer.placeHint', 'Where were you?')}
                onChange={(event) => setPlace(event.target.value)}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('social.composer.removePlace', 'Remove place')}
                onClick={() => {
                  setPlace('');
                  setShowPlace(false);
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          )}

          {photos.length > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {previews.map((url, index) => (
                <div key={url} className="space-y-1">
                  <div className="relative">
                    <img
                      // A blob: URL, which encoding leaves as it is.
                      src={encodeURI(url)}
                      alt=""
                      className="aspect-square w-full rounded-lg object-cover"
                    />
                    <Button
                      variant="secondary"
                      size="icon"
                      className="absolute right-1 top-1 h-7 w-7"
                      aria-label={t(
                        'social.composer.removePhoto',
                        'Remove photo'
                      )}
                      onClick={() => {
                        setPhotos(photos.filter((_, i) => i !== index));
                        setAlts(alts.filter((_, i) => i !== index));
                      }}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                  <Input
                    value={alts[index] ?? ''}
                    maxLength={300}
                    className="h-8 text-xs"
                    aria-label={t(
                      'social.composer.altText',
                      'Photo description'
                    )}
                    placeholder={t(
                      'social.composer.altText',
                      'Photo description'
                    )}
                    onChange={(event) => {
                      const next = [...alts];
                      next[index] = event.target.value;
                      setAlts(next);
                    }}
                  />
                </div>
              ))}
            </div>
          )}

          {entries.map((entry, index) => (
            <div key={index} className="rounded-xl border bg-muted/30 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{entry.label}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  aria-label={t('social.composer.removeCard', 'Remove')}
                  onClick={() =>
                    setEntries(entries.filter((_, i) => i !== index))
                  }
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <p className="mb-2 text-xs text-muted-foreground">
                {t('social.share.title', 'What people see')}
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {choicesFor(t, entry.request.kind).map((choice) => (
                  <label
                    key={choice.key}
                    className="flex items-center gap-2 text-sm"
                  >
                    <Checkbox
                      checked={entry.choices[choice.key] ?? choice.on}
                      onCheckedChange={(checked) =>
                        setEntries(
                          entries.map((other, i) =>
                            i === index
                              ? {
                                  ...other,
                                  choices: {
                                    ...other.choices,
                                    [choice.key]: checked === true,
                                  },
                                }
                              : other
                          )
                        )
                      }
                    />
                    {choice.label}
                  </label>
                ))}
              </div>
            </div>
          ))}

          {repost && (
            <div className="rounded-xl border p-3 text-sm">
              <div className="font-medium">{repost.author.display_name}</div>
              <p className="line-clamp-3 text-muted-foreground">
                {repost.body}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1 border-t pt-2">
            {tools.map(({ label, icon: Icon, action }) => (
              <Button
                key={label}
                variant="ghost"
                size="icon"
                aria-label={label}
                title={label}
                onClick={() => format(action)}
              >
                <Icon className="h-4 w-4" />
              </Button>
            ))}
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('social.composer.emoji', 'Emoji')}
                >
                  <Smile className="h-4 w-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="grid w-72 grid-cols-8 gap-1 p-2">
                {EMOJI.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="rounded p-1 text-xl hover:bg-muted"
                    onClick={() => addEmoji(emoji)}
                  >
                    {emoji}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
            <span className="mx-1 h-5 w-px bg-border" />
            {!editing && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  multiple
                  hidden
                  data-testid="social-photo-input"
                  onChange={(event) => {
                    const added = Array.from(event.target.files ?? []);
                    setPhotos(
                      [...photos, ...added].slice(0, SOCIAL_MAX_PHOTOS)
                    );
                    event.target.value = '';
                  }}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => fileRef.current?.click()}
                >
                  <ImagePlus className="mr-1.5 h-4 w-4" />
                  {t('social.composer.photo', 'Photo')}
                </Button>
                {!repost && entries.length < SOCIAL_MAX_ATTACHMENTS && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setPicking(true)}
                  >
                    <NotebookPen className="mr-1.5 h-4 w-4" />
                    {t('social.composer.diary', 'From diary')}
                  </Button>
                )}
              </>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowPlace(true)}
            >
              <MapPin className="mr-1.5 h-4 w-4" />
              {t('social.composer.checkIn', 'Check in')}
            </Button>
          </div>

          <DialogFooter>
            <Button
              disabled={save.isPending || (!editing && empty)}
              onClick={() => save.mutate()}
              className="w-full sm:w-auto"
            >
              {editing
                ? t('common.save', 'Save')
                : t('social.composer.post', 'Post')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <DiaryPicker
        open={picking}
        onOpenChange={setPicking}
        onPick={(entry) =>
          setEntries((current) => [...current, withChoices(entry)])
        }
      />
    </>
  );
};
