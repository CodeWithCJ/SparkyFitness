import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePlus, MapPin, NotebookPen, X } from 'lucide-react';
import {
  SOCIAL_AUDIENCES,
  SOCIAL_MAX_ATTACHMENTS,
  SOCIAL_MAX_PHOTOS,
  SOCIAL_PHOTO_TYPES,
  SOCIAL_POST_MAX_LENGTH,
  type SavedSocialPost,
  type SocialAttachmentRequest,
  type SocialAudience,
  type SocialOwnProfile,
  type SocialPost,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useSocialMutation } from '@/hooks/Social/useSocial';
import { socialActions } from '@/hooks/Social/useSocialData';
import { AttachmentCard } from './AttachmentCard';
import { DiaryPicker } from './DiaryPicker';
import { checkPictures, picturesIn, type PictureProblem } from './postPictures';
import type { SharedEntry } from './shareDraft';
import { SocialAvatar } from './SocialAvatar';
import { SocialEditor } from './SocialEditor';
import { SocialText } from './SocialText';
import { AUDIENCE_ICONS, audienceHint, audienceLabel } from './socialCopy';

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
    case 'award':
      return [];
  }
}

type Entry = SharedEntry & { choices: Record<string, boolean> };

/** One picture of the post, with its description under it. */
const PhotoTile = ({
  src,
  alt,
  onAlt,
  onRemove,
}: {
  src: string;
  alt: string;
  onAlt: (alt: string) => void;
  onRemove: () => void;
}) => {
  const { t } = useTranslation();
  const description = t('social.composer.altText', 'Photo description');
  return (
    <div className="space-y-1">
      <div className="relative">
        <img
          src={src}
          alt=""
          className="aspect-square w-full rounded-lg object-cover"
        />
        <Button
          variant="secondary"
          size="icon"
          className="absolute right-1 top-1 h-7 w-7"
          aria-label={t('social.composer.removePhoto', 'Remove photo')}
          onClick={onRemove}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      <Input
        value={alt}
        maxLength={300}
        className="h-8 text-xs"
        aria-label={description}
        placeholder={description}
        onChange={(event) => onAlt(event.target.value)}
      />
    </div>
  );
};

export interface ComposerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: SocialOwnProfile;
  isChild: boolean;
  /** A diary entry to start with ("Share to Social"). */
  initialEntry?: SharedEntry | null;
  repost?: SocialPost | null;
  editing?: SocialPost | null;
  /** Opens with pictures already chosen, or at the place. */
  start?: ComposerStart;
}

export type ComposerStart = { pictures: File[] } | 'place';

/** Writes a new post, re-shares one, or edits one. */
export const Composer = ({
  open,
  onOpenChange,
  profile,
  isChild,
  initialEntry,
  repost,
  editing: opened,
  start,
}: ComposerProps) => {
  const { t } = useTranslation();
  // The post as it was when the window opened: a refresh behind it must not
  // hide that someone else, or a lost answer, changed the post since.
  const [editing] = useState(opened);
  const withChoices = (entry: SharedEntry): Entry => ({
    ...entry,
    choices: {},
  });
  const [body, setBody] = useState(editing?.body ?? '');
  const [audience, setAudience] = useState<SocialAudience>(
    editing?.audience ?? profile.default_audience
  );
  const [place, setPlace] = useState(editing?.place?.name ?? '');
  const [showPlace, setShowPlace] = useState(
    start === 'place' || Boolean(editing?.place)
  );
  const [first] = useState(() =>
    checkPictures(typeof start === 'object' ? start.pictures : [], 0)
  );
  const [photos, setPhotos] = useState<File[]>(first.accepted);
  const [alts, setAlts] = useState<string[]>([]);
  const [entries, setEntries] = useState<Entry[]>(
    initialEntry ? [withChoices(initialEntry)] : []
  );
  const [picking, setPicking] = useState(false);
  // Pressing Post again after a lost answer is safe: the same draft keeps its
  // id. A changed draft gets a new one, or the first version would be returned.
  const sent = useRef<{ draft: string; id: string } | null>(null);
  // What an edited post already has, less what was taken out of it.
  const [removed, setRemoved] = useState<string[]>([]);
  const [newAlts, setNewAlts] = useState<Record<string, string>>({});
  const remove = (id: string) => {
    setProblem(null);
    setRemoved([...removed, id]);
  };
  const keptCards = (editing?.attachments ?? []).filter(
    (card) => !removed.includes(card.id)
  );
  // A card's own picture goes with the card.
  const keptPhotos = (editing?.photos ?? []).filter(
    ({ id, attachment_id: card }) =>
      !removed.includes(id) && !(card && removed.includes(card))
  );
  const keptUploads = keptPhotos.filter((photo) => !photo.attachment_id).length;
  const [problem, setProblem] = useState<PictureProblem | null>(first.problem);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const previews = useMemo(
    () => photos.map((photo) => URL.createObjectURL(photo)),
    [photos]
  );
  useEffect(
    () => () => previews.forEach((url) => URL.revokeObjectURL(url)),
    [previews]
  );

  const common = {
    audience,
    body,
    place: place.trim() ? { name: place.trim() } : null,
    attachments: entries.map(
      (entry) =>
        ({ ...entry.request, ...entry.choices }) as SocialAttachmentRequest
    ),
    photo_alt_texts: photos.map((_, i) => alts[i]?.trim() || null),
  };
  const clientIdFor = () => {
    const draft = JSON.stringify([
      common,
      repost?.id,
      photos.map((photo) => [photo.name, photo.size, photo.lastModified]),
    ]);
    if (sent.current?.draft !== draft) {
      sent.current = { draft, id: crypto.randomUUID() };
    }
    return sent.current.id;
  };
  const save = useSocialMutation<void, SavedSocialPost>(
    () =>
      editing
        ? socialActions.updatePost(
            editing.id,
            {
              ...common,
              expected_edited_at: editing.edited_at,
              remove_attachment_ids: editing.attachments
                .map((card) => card.id)
                .filter((id) => removed.includes(id)),
              remove_photo_ids: editing.photos
                .map((photo) => photo.id)
                .filter((id) => removed.includes(id)),
              photo_alt_changes: keptPhotos.flatMap(({ id }) =>
                newAlts[id] === undefined
                  ? []
                  : [{ id, alt_text: newAlts[id].trim() || null }]
              ),
            },
            photos
          )
        : socialActions.createPost(
            { ...common, client_id: clientIdFor(), repost_of: repost?.id },
            photos
          ),
    (saved) => {
      if (saved.picture_missing) {
        toast({
          title: t(
            'social.composer.pictureMissing',
            "Posted without the diary photo, which couldn't be copied."
          ),
        });
      }
      // A window already closed must not move the reader again.
      if (shown.current) onOpenChange(false);
    }
  );

  const addPictures = (added: File[]) => {
    // The draft being sent is the one that is kept.
    if (save.isPending) return;
    const checked = checkPictures(added, keptUploads + photos.length);
    setPhotos([...photos, ...checked.accepted]);
    setProblem(checked.problem);
  };
  // Before the editor sees it, so a picture is never pasted into the text.
  const onPasteCapture = (event: ClipboardEvent) => {
    const pasted = picturesIn(event.clipboardData);
    if (pasted.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    addPictures(pasted);
  };
  const holdsFiles = (event: DragEvent) =>
    event.dataTransfer.types.includes('Files');
  // Taken even when nothing fits: the browser would open the file instead.
  const onDropCapture = (event: DragEvent) => {
    setDragging(false);
    if (!holdsFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    addPictures([...event.dataTransfer.files]);
  };
  const problemText = () => {
    switch (problem) {
      case 'type':
        return t(
          'social.composer.pictureType',
          'Pictures need to be JPEG, PNG, GIF or WebP.'
        );
      case 'size':
        return t(
          'social.composer.pictureSize',
          'Pictures can be up to 10 MB each.'
        );
      case 'count':
        return t(
          'social.composer.pictureCount',
          'A post can have up to {{max}} pictures.',
          { max: SOCIAL_MAX_PHOTOS }
        );
      default:
        return null;
    }
  };

  const audiences = isChild
    ? (['family', 'private'] as const)
    : SOCIAL_AUDIENCES;
  const tooLong = body.length > SOCIAL_POST_MAX_LENGTH;
  const empty =
    !body.trim() &&
    !repost &&
    !editing?.is_repost &&
    photos.length + entries.length + keptPhotos.length + keptCards.length === 0;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className={cn(
            'max-h-[92vh] max-w-xl overflow-y-auto',
            dragging && 'ring-2 ring-primary'
          )}
          onPasteCapture={onPasteCapture}
          onDragOver={(event) => {
            if (!holdsFiles(event)) return;
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            const to = event.relatedTarget as Node | null;
            if (!event.currentTarget.contains(to)) setDragging(false);
          }}
          onDropCapture={onDropCapture}
          onEscapeKeyDown={(event) => {
            // Escape closes the list of people or emoji first.
            if (document.querySelector('[data-social-suggestions]')) {
              event.preventDefault();
            }
          }}
        >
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

          {/* What is being sent is what is kept: no changes while saving. */}
          <div className="contents" inert={save.isPending}>
            <div className="flex items-center gap-3">
              <SocialAvatar person={profile} />
              <div>
                <div className="font-medium leading-tight">
                  {profile.display_name}
                </div>
                <Select
                  value={audience}
                  onValueChange={(value) =>
                    setAudience(value as SocialAudience)
                  }
                >
                  <SelectTrigger
                    className="mt-1 h-7 w-auto gap-1.5 text-xs"
                    aria-label={t(
                      'social.composer.audience',
                      'Who can see this'
                    )}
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

            <SocialEditor
              initialValue={body}
              onChange={setBody}
              autoFocus={start !== 'place'}
              label={t('social.composer.text', 'Post text')}
              placeholder={t(
                'social.composer.placeholder',
                'How did it go? Type @ to mention someone.'
              )}
            />
            {body.length > SOCIAL_POST_MAX_LENGTH * 0.9 && (
              <p
                className={cn(
                  'text-right text-xs text-muted-foreground',
                  tooLong && 'text-destructive'
                )}
              >
                {body.length} / {SOCIAL_POST_MAX_LENGTH}
              </p>
            )}
            {problem && (
              <p role="alert" className="text-sm text-destructive">
                {problemText()}
              </p>
            )}

            {showPlace && (
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
                <Input
                  autoFocus={!editing?.place}
                  value={place}
                  maxLength={120}
                  aria-label={t('social.composer.place', 'Place')}
                  placeholder={t(
                    'social.composer.placeHint',
                    'Where were you?'
                  )}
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

            {keptPhotos.length + photos.length > 0 && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {keptPhotos.map((photo) => (
                  <PhotoTile
                    key={photo.id}
                    src={photo.thumbnail_url}
                    alt={newAlts[photo.id] ?? photo.alt_text ?? ''}
                    onAlt={(alt) => setNewAlts({ ...newAlts, [photo.id]: alt })}
                    onRemove={() => remove(photo.id)}
                  />
                ))}
                {previews.map((url, index) => (
                  <PhotoTile
                    key={url}
                    // A blob: URL, which encoding leaves as it is.
                    src={encodeURI(url)}
                    alt={alts[index] ?? ''}
                    onAlt={(alt) => {
                      const next = [...alts];
                      next[index] = alt;
                      setAlts(next);
                    }}
                    onRemove={() => {
                      setProblem(null);
                      setPhotos(photos.filter((_, i) => i !== index));
                      // Filled in first: a picture with no description
                      // would otherwise let the next one move up.
                      setAlts(
                        Array.from(photos, (_, i) => alts[i] ?? '').filter(
                          (_, i) => i !== index
                        )
                      );
                    }}
                  />
                ))}
              </div>
            )}

            {keptCards.map((card) => (
              <div key={card.id} className="relative">
                <AttachmentCard snapshot={card.snapshot} />
                <Button
                  variant="secondary"
                  size="icon"
                  className="absolute right-2 top-2 h-7 w-7"
                  aria-label={t('social.composer.removeCard', 'Remove')}
                  onClick={() => remove(card.id)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ))}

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
                <div className="line-clamp-3 text-muted-foreground">
                  <SocialText>{repost.body}</SocialText>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1 border-t pt-2">
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept={SOCIAL_PHOTO_TYPES.join(',')}
                  multiple
                  hidden
                  data-testid="social-photo-input"
                  onChange={(event) => {
                    addPictures(Array.from(event.target.files ?? []));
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
                {!repost &&
                  !editing?.is_repost &&
                  keptCards.length + entries.length <
                    SOCIAL_MAX_ATTACHMENTS && (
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
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowPlace(true)}
              >
                <MapPin className="mr-1.5 h-4 w-4" />
                {t('social.composer.checkIn', 'Check in')}
              </Button>
            </div>

            <p className="text-xs text-muted-foreground">
              {t(
                'social.composer.pictureHint',
                'You can also paste pictures or drop them here.'
              )}
            </p>
          </div>

          <DialogFooter className="sticky -bottom-6 -mx-6 -mb-6 border-t bg-background px-6 py-3">
            <Button
              disabled={save.isPending || tooLong || empty}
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
