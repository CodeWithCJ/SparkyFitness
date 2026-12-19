import {
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bold,
  Check,
  Eye,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  LockKeyhole,
  Minus,
  PenLine,
  Plus,
  Quote,
  Settings2,
  Sparkles,
  Strikethrough,
  Trash2,
  X,
} from 'lucide-react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Markdown } from '@tiptap/markdown';
import {
  JOURNAL_CATEGORY_MAX_LENGTH,
  JOURNAL_ENTRY_TEXT_MAX_LENGTH,
  JOURNAL_MAX_PHOTOS,
  JOURNAL_MAX_TAGS,
  JOURNAL_TAG_MAX_LENGTH,
  JOURNAL_ENTRY_TITLE_MAX_LENGTH,
  journalEntryPhotoIds,
  journalPhotoIdFromSrc,
  journalPhotoPath,
  journalWordCount,
  type JournalCategory,
  type JournalEntryResponse,
  type JournalPhotoResponse,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  useCreateJournalEntryMutation,
  useDeleteJournalPhotoMutation,
  useJournalPrompts,
  useUpdateJournalEntryMutation,
  useUploadJournalPhotoMutation,
} from '@/hooks/useJournal';
import { cn } from '@/lib/utils';
import {
  JOURNAL_CATEGORIES_ORDER,
  defaultJournalPrompts,
  effectiveJournalPrompts,
  journalCategoryLabel,
  resolveJournalCategoryInput,
} from './journalConfig';
import { JournalEntryMarkdown } from './JournalEntryMarkdown';
import { JournalPromptsDialog } from './JournalPromptsDialog';
import { JournalYourDay } from './JournalYourDay';

export interface JournalEditorInitial {
  id?: string;
  entry_date: string;
  entry_time: string;
  category: JournalCategory;
  title: string;
  entry_text: string;
  tags: string[];
  is_draft: boolean;
  photos: JournalPhotoResponse[];
}

interface JournalEditorDialogProps {
  open: boolean;
  initial: JournalEditorInitial;
  onClose: () => void;
  onSaved: (entry: JournalEntryResponse) => void;
  onRequestDelete?: (entryId: string) => void;
  /** Custom prompts are stored on the owner's preferences row. */
  canCustomizePrompts?: boolean;
  /** Entry types already used on other entries, offered as suggestions. */
  typeSuggestions?: string[];
}

type TiptapEditor = NonNullable<ReturnType<typeof useEditor>>;

const EDITOR_CLASS =
  'min-h-[280px] text-base leading-7 focus:outline-none ' +
  '[&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mt-4 [&_h1]:mb-2 ' +
  '[&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mt-4 [&_h2]:mb-2 ' +
  '[&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1.5 ' +
  '[&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 ' +
  '[&_ul[data-type="taskList"]]:list-none [&_ul[data-type="taskList"]]:pl-0 ' +
  '[&_li]:leading-7 [&_li[data-type="taskItem"]]:flex [&_li[data-type="taskItem"]]:gap-2 ' +
  '[&_li[data-type="taskItem"]>label]:mt-1 [&_li[data-type="taskItem"]>div]:flex-1 ' +
  '[&_blockquote]:border-l-4 [&_blockquote]:border-primary/40 [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-muted-foreground ' +
  '[&_hr]:my-4 [&_hr]:border-border ' +
  '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-sm ' +
  '[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 ' +
  '[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 ' +
  '[&_img]:my-2 [&_img]:h-auto [&_img]:max-h-[480px] [&_img]:max-w-full [&_img]:rounded-lg [&_img]:border [&_img]:border-border';

async function readImageDimensions(
  file: File
): Promise<{ width: number; height: number } | null> {
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file);
      const dims = { width: bitmap.width, height: bitmap.height };
      bitmap.close?.();
      if (dims.width > 0 && dims.height > 0) return dims;
    }
  } catch {
    // Fall back to an <img> element below.
  }
  try {
    const url = URL.createObjectURL(file);
    const image = new window.Image();
    const dims = await new Promise<{ width: number; height: number } | null>(
      (resolve) => {
        image.onload = () =>
          resolve({
            width: image.naturalWidth,
            height: image.naturalHeight,
          });
        image.onerror = () => resolve(null);
        image.src = url;
      }
    );
    URL.revokeObjectURL(url);
    if (dims && dims.width > 0 && dims.height > 0) return dims;
    return null;
  } catch {
    return null;
  }
}

export function JournalEditorDialog({
  open,
  initial,
  onClose,
  onSaved,
  onRequestDelete,
  canCustomizePrompts = true,
  typeSuggestions = [],
}: JournalEditorDialogProps) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(initial.title);
  const [categoryInput, setCategoryInput] = useState(() =>
    journalCategoryLabel(t, initial.category)
  );
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [date, setDate] = useState(initial.entry_date);
  const [time, setTime] = useState(initial.entry_time);
  const [tags, setTags] = useState<string[]>(initial.tags);
  const [tagInput, setTagInput] = useState('');
  const [photos, setPhotos] = useState<JournalPhotoResponse[]>(initial.photos);
  const [markdown, setMarkdown] = useState(initial.entry_text);
  const [preview, setPreview] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [pictureWidth, setPictureWidth] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const photosRef = useRef<JournalPhotoResponse[]>(initial.photos);
  const allPhotosRef = useRef<Map<string, JournalPhotoResponse>>(
    new Map(initial.photos.map((photo) => [photo.id, photo]))
  );
  const uploadedPhotoIdsRef = useRef<Set<string>>(new Set());
  const markdownRef = useRef(initial.entry_text);
  const dirtyRef = useRef(false);
  const addingRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const createMutation = useCreateJournalEntryMutation();
  const updateMutation = useUpdateJournalEntryMutation();
  const uploadPhotoMutation = useUploadJournalPhotoMutation();
  const deletePhotoMutation = useDeleteJournalPhotoMutation();
  const promptsQuery = useJournalPrompts();
  const storedPrompts = promptsQuery.data?.prompts;
  const defaultPrompts = useMemo(() => defaultJournalPrompts(t), [t]);
  const promptList = effectiveJournalPrompts(t, storedPrompts);
  const deletingId = initial.id ?? null;

  const typeOptions = useMemo(() => {
    const options = new Set<string>(
      JOURNAL_CATEGORIES_ORDER.map((item) => journalCategoryLabel(t, item))
    );
    for (const value of [...typeSuggestions, categoryInput]) {
      const trimmed = value.trim();
      if (!trimmed) continue;
      const resolved = resolveJournalCategoryInput(trimmed, t);
      options.add(journalCategoryLabel(t, resolved));
    }
    return [...options];
  }, [t, typeSuggestions, categoryInput]);

  const syncPhotoState = (editor: TiptapEditor) => {
    const nextMarkdown = editor.getMarkdown();
    markdownRef.current = nextMarkdown;
    setMarkdown(nextMarkdown);
    const dimensions = new Map<string, { width: number; height: number }>();
    editor.state.doc.descendants((node) => {
      if (node.type.name !== 'image') return;
      const id = journalPhotoIdFromSrc(String(node.attrs['src'] ?? ''));
      const width = Number(node.attrs['width']);
      const height = Number(node.attrs['height']);
      if (id && width > 0 && height > 0) {
        dimensions.set(id, { width, height });
      }
    });
    const nextPhotos = journalEntryPhotoIds(nextMarkdown).flatMap((id) => {
      const stored = allPhotosRef.current.get(id);
      if (!stored) return [];
      const dims = dimensions.get(id);
      const updated = dims ? { ...stored, ...dims } : stored;
      allPhotosRef.current.set(id, updated);
      return [updated];
    });
    photosRef.current = nextPhotos;
    setPhotos(nextPhotos);
    if (editor.isActive('image')) {
      setPictureWidth(Number(editor.getAttributes('image')['width']) || 300);
    } else {
      setPictureWidth(null);
    }
  };

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    extensions: [
      StarterKit.configure({ link: { openOnClick: false } }),
      Image.configure({
        resize: {
          enabled: true,
          directions: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
          minWidth: 80,
          minHeight: 40,
          alwaysPreserveAspectRatio: true,
        },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Markdown,
    ],
    content: initial.entry_text,
    contentType: 'markdown',
    editorProps: {
      attributes: {
        class: EDITOR_CLASS,
        role: 'textbox',
        'aria-label': t('journal.editor.contentLabel', 'Journal content'),
        'aria-multiline': 'true',
      },
    },
    onCreate: ({ editor: current }) => {
      const transaction = current.state.tr;
      let changed = false;
      current.state.doc.descendants((node, position) => {
        if (node.type.name !== 'image') return;
        const id = journalPhotoIdFromSrc(String(node.attrs['src'] ?? ''));
        const photo = id ? allPhotosRef.current.get(id) : undefined;
        if (
          photo?.width &&
          photo.height &&
          (Number(node.attrs['width']) !== photo.width ||
            Number(node.attrs['height']) !== photo.height)
        ) {
          transaction.setNodeMarkup(position, undefined, {
            ...node.attrs,
            width: photo.width,
            height: photo.height,
          });
          changed = true;
        }
      });
      if (changed) current.view.dispatch(transaction);
      syncPhotoState(current);
    },
    onUpdate: ({ editor: current }) => {
      syncPhotoState(current);
      if (
        current.getMarkdown() !== initial.entry_text ||
        photosRef.current.length !== initial.photos.length
      ) {
        dirtyRef.current = true;
      }
      setError('');
    },
    onSelectionUpdate: ({ editor: current }) => {
      if (current.isActive('image')) {
        setPictureWidth(Number(current.getAttributes('image')['width']) || 300);
      } else {
        setPictureWidth(null);
      }
    },
  });

  const format = (kind: string) => {
    if (!editor) return;
    const chain = editor.chain().focus();
    switch (kind) {
      case 'bold':
        chain.toggleBold().run();
        break;
      case 'italic':
        chain.toggleItalic().run();
        break;
      case 'strike':
        chain.toggleStrike().run();
        break;
      case 'heading':
        chain.toggleHeading({ level: 2 }).run();
        break;
      case 'quote':
        chain.toggleBlockquote().run();
        break;
      case 'bullets':
        chain.toggleBulletList().run();
        break;
      case 'numbers':
        chain.toggleOrderedList().run();
        break;
      case 'checklist':
        chain.toggleTaskList().run();
        break;
      case 'divider':
        chain.setHorizontalRule().run();
        break;
    }
  };

  const discardUploadedPhotos = async () => {
    const ids = [...uploadedPhotoIdsRef.current];
    uploadedPhotoIdsRef.current.clear();
    await Promise.allSettled(
      ids.map((id) => deletePhotoMutation.mutateAsync(id))
    );
  };

  const requestClose = () => {
    if (
      dirtyRef.current &&
      !window.confirm(
        t(
          'journal.discardConfirm',
          'Close this entry? Your unsaved changes will be lost.'
        )
      )
    ) {
      return;
    }
    void discardUploadedPhotos();
    onClose();
  };

  const addTag = () => {
    const next = tagInput.trim();
    if (!next || tags.includes(next)) {
      setTagInput('');
      return;
    }
    if (next.length > JOURNAL_TAG_MAX_LENGTH) {
      setError(
        t('journal.tagTooLong', 'Tags can have up to {{max}} characters.', {
          max: JOURNAL_TAG_MAX_LENGTH,
        })
      );
      return;
    }
    if (tags.length >= JOURNAL_MAX_TAGS) {
      setError(
        t('journal.tooManyTags', 'An entry can have up to {{max}} tags.', {
          max: JOURNAL_MAX_TAGS,
        })
      );
      return;
    }
    setTags([...tags, next]);
    setTagInput('');
    setError('');
    dirtyRef.current = true;
  };

  const removeTag = (tag: string) => {
    setTags(tags.filter((item) => item !== tag));
    dirtyRef.current = true;
  };

  const addPhotos = async (
    input: FileList | File[] | null,
    position?: number
  ) => {
    const files = input ? [...input] : [];
    if (!files.length || !editor) return;
    if (addingRef.current) {
      setError(
        t(
          'journal.photoUploadWaiting',
          'Please wait for the current picture to finish adding.'
        )
      );
      return;
    }
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (!images.length) {
      setError(
        t('journal.photoInvalid', 'Pictures need to be JPG, PNG, GIF or WebP.')
      );
      return;
    }
    const room = Math.max(0, JOURNAL_MAX_PHOTOS - photosRef.current.length);
    if (images.length > room) {
      setError(
        t('journal.maxPhotos', 'An entry can hold up to {{max}} pictures.', {
          max: JOURNAL_MAX_PHOTOS,
        })
      );
    }
    addingRef.current = true;
    setUploading(true);
    let insertAt = position;
    try {
      for (const file of images.slice(0, room)) {
        if (file.size > 10 * 1024 * 1024) {
          setError(
            t('journal.photoTooLarge', 'Pictures must be 10 MB or smaller.')
          );
          continue;
        }
        const dims = await readImageDimensions(file);
        if (!dims) {
          setError(
            t(
              'journal.photoInvalid',
              'Pictures need to be JPG, PNG, GIF or WebP.'
            )
          );
          continue;
        }
        try {
          const photo = await uploadPhotoMutation.mutateAsync({
            file,
            width: dims.width,
            height: dims.height,
          });
          if (!editor || editor.isDestroyed) continue;
          allPhotosRef.current.set(photo.id, photo);
          uploadedPhotoIdsRef.current.add(photo.id);
          photosRef.current = [...photosRef.current, photo];
          setPhotos([...photosRef.current]);
          const at = insertAt ?? editor.state.selection.from;
          editor
            .chain()
            .focus()
            .insertContentAt(Math.min(at, editor.state.doc.content.size), [
              {
                type: 'image',
                attrs: {
                  src: journalPhotoPath(photo.id),
                  alt: 'Picture',
                  width: photo.width,
                  height: photo.height,
                },
              },
              { type: 'paragraph' },
            ])
            .run();
          insertAt = undefined;
          dirtyRef.current = true;
          setPreview(false);
          setError('');
        } catch (uploadError) {
          setError(
            uploadError instanceof Error
              ? uploadError.message
              : t('journal.photoUploadError', 'Failed to upload the picture.')
          );
        }
      }
    } finally {
      addingRef.current = false;
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const pastePhotos = (event: ClipboardEvent) => {
    const images = [...event.clipboardData.files].filter((file) =>
      file.type.startsWith('image/')
    );
    if (!images.length) return;
    event.preventDefault();
    event.stopPropagation();
    void addPhotos(images);
  };

  const dropPhotos = (event: DragEvent) => {
    const images = [...event.dataTransfer.files].filter((file) =>
      file.type.startsWith('image/')
    );
    if (!images.length) return;
    event.preventDefault();
    event.stopPropagation();
    const position = editor?.view.posAtCoords({
      left: event.clientX,
      top: event.clientY,
    })?.pos;
    void addPhotos(images, position);
  };

  const addLink = () => {
    if (!linkUrl.trim() || !editor) return;
    const raw = linkUrl.trim();
    const address = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    if (!/^https?:\/\//i.test(address)) {
      setError(
        t(
          'journal.linkInvalid',
          'Please use a web address starting with https:// or http://.'
        )
      );
      return;
    }
    if (editor.state.selection.empty) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'text',
          text: address,
          marks: [{ type: 'link', attrs: { href: address } }],
        })
        .run();
    } else {
      editor
        .chain()
        .focus()
        .extendMarkRange('link')
        .setLink({ href: address })
        .run();
    }
    setLinkUrl('');
    setLinkOpen(false);
    setError('');
  };

  const insertPrompt = (prompt: string) => {
    editor
      ?.chain()
      .focus('end')
      .insertContent([
        { type: 'paragraph', content: [{ type: 'text', text: prompt }] },
        { type: 'paragraph' },
      ])
      .run();
  };

  const save = async (isDraft: boolean) => {
    if (saving) return;
    const entryText = markdownRef.current.trim();
    const entryTitle = title.trim();
    if (!entryTitle && !entryText) {
      setError(
        t(
          'journal.editor.emptyError',
          'Add a title or some text before saving.'
        )
      );
      return;
    }
    if (entryTitle.length > JOURNAL_ENTRY_TITLE_MAX_LENGTH) {
      setError(
        t(
          'journal.editor.titleTooLong',
          'Titles can have up to {{max}} characters.',
          {
            max: JOURNAL_ENTRY_TITLE_MAX_LENGTH,
          }
        )
      );
      return;
    }
    if (entryText.length > JOURNAL_ENTRY_TEXT_MAX_LENGTH) {
      setError(
        t(
          'journal.editor.textTooLong',
          'Entry text is too long. Keep it under {{max}} characters.',
          {
            max: JOURNAL_ENTRY_TEXT_MAX_LENGTH,
          }
        )
      );
      return;
    }
    if (!date) {
      setError(
        t('journal.editor.dateError', 'Choose a date and time for this entry.')
      );
      return;
    }
    const resolvedCategory = resolveJournalCategoryInput(categoryInput, t);
    if (resolvedCategory.length > JOURNAL_CATEGORY_MAX_LENGTH) {
      setError(
        t(
          'journal.editor.typeTooLong',
          'Entry types can have up to {{max}} characters.',
          { max: JOURNAL_CATEGORY_MAX_LENGTH }
        )
      );
      return;
    }
    const payload = {
      entry_date: date,
      entry_time: time || '12:00',
      category: resolvedCategory,
      title: entryTitle,
      entry_text: entryText,
      tags,
      is_draft: isDraft,
      photos: photosRef.current.map((photo) => ({
        id: photo.id,
        width: photo.width ?? null,
        height: photo.height ?? null,
      })),
    };
    setSaving(true);
    setError('');
    try {
      const saved = deletingId
        ? await updateMutation.mutateAsync({
            id: deletingId,
            patch: payload,
          })
        : await createMutation.mutateAsync(payload);
      const savedIds = new Set(photosRef.current.map((photo) => photo.id));
      const orphanUploads = [...uploadedPhotoIdsRef.current].filter(
        (id) => !savedIds.has(id)
      );
      uploadedPhotoIdsRef.current.clear();
      if (orphanUploads.length > 0 && saved.id) {
        await Promise.allSettled(
          orphanUploads.map((id) => deletePhotoMutation.mutateAsync(id))
        );
      }
      dirtyRef.current = false;
      onSaved(saved);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : t('journal.saveError', 'Failed to save the journal entry.')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteFromEditor = async () => {
    if (!deletingId || !onRequestDelete) return;
    const attached = new Set(photosRef.current.map((photo) => photo.id));
    const orphans = [...uploadedPhotoIdsRef.current].filter(
      (id) => !attached.has(id)
    );
    for (const id of orphans) uploadedPhotoIdsRef.current.delete(id);
    if (orphans.length > 0) {
      await Promise.allSettled(
        orphans.map((id) => deletePhotoMutation.mutateAsync(id))
      );
    }
    onRequestDelete(deletingId);
  };

  const words = journalWordCount(markdown);
  const isEditing = Boolean(deletingId);

  const toolbarTools: {
    kind: string;
    label: string;
    icon: typeof Bold;
    active?: () => boolean;
  }[] = editor
    ? [
        {
          kind: 'bold',
          label: t('journal.toolbar.bold', 'Bold'),
          icon: Bold,
          active: () => editor.isActive('bold'),
        },
        {
          kind: 'italic',
          label: t('journal.toolbar.italic', 'Italic'),
          icon: Italic,
          active: () => editor.isActive('italic'),
        },
        {
          kind: 'strike',
          label: t('journal.toolbar.strike', 'Strikethrough'),
          icon: Strikethrough,
          active: () => editor.isActive('strike'),
        },
        {
          kind: 'heading',
          label: t('journal.toolbar.heading', 'Heading'),
          icon: Heading2,
          active: () => editor.isActive('heading', { level: 2 }),
        },
        {
          kind: 'quote',
          label: t('journal.toolbar.quote', 'Quote'),
          icon: Quote,
          active: () => editor.isActive('blockquote'),
        },
        {
          kind: 'bullets',
          label: t('journal.toolbar.bullets', 'Bulleted list'),
          icon: List,
          active: () => editor.isActive('bulletList'),
        },
        {
          kind: 'numbers',
          label: t('journal.toolbar.numbers', 'Numbered list'),
          icon: ListOrdered,
          active: () => editor.isActive('orderedList'),
        },
        {
          kind: 'checklist',
          label: t('journal.toolbar.checklist', 'Checklist'),
          icon: ListChecks,
          active: () => editor.isActive('taskList'),
        },
        {
          kind: 'divider',
          label: t('journal.toolbar.divider', 'Divider line'),
          icon: Minus,
        },
      ]
    : [];

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) requestClose();
      }}
    >
      <DialogContent className="flex max-h-[92vh] w-[calc(100vw-1.5rem)] max-w-6xl flex-col overflow-hidden p-0 sm:min-h-[min(92vh,820px)] sm:w-full">
        <header className="shrink-0 border-b px-5 py-4 pr-12">
          <DialogTitle className="text-lg font-semibold">
            {isEditing
              ? t('journal.editor.editTitle', 'Edit your entry')
              : t('journal.editor.newTitle', 'New journal entry')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'journal.editor.subtitle',
              'Your thoughts belong here. There is no right way to write.'
            )}
          </DialogDescription>
        </header>

        <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[1fr_300px]">
          <section
            className="relative min-w-0 p-5"
            onDragOver={(event) => {
              if ([...event.dataTransfer.types].includes('Files')) {
                event.preventDefault();
              }
            }}
            onDropCapture={dropPhotos}
            onPasteCapture={pastePhotos}
          >
            <p className="mb-2 text-sm text-muted-foreground">
              {date}
              {time ? ` · ${time}` : ''}
            </p>
            <Input
              aria-label={t('journal.editor.titleLabel', 'Entry title')}
              placeholder={t(
                'journal.editor.titlePlaceholder',
                'Give your day a title...'
              )}
              value={title}
              maxLength={JOURNAL_ENTRY_TITLE_MAX_LENGTH}
              onChange={(event) => {
                setTitle(event.target.value);
                dirtyRef.current = true;
                setError('');
              }}
              className="mb-3 h-auto border-none px-0 py-1 text-2xl font-semibold shadow-none focus-visible:ring-0"
            />

            <div
              role="toolbar"
              aria-label={t('journal.editor.formatting', 'Formatting')}
              className="mb-2 flex flex-wrap items-center gap-1 rounded-lg border bg-muted/20 p-1"
            >
              {toolbarTools.map((tool) => {
                const ToolIcon = tool.icon;
                return (
                  <Button
                    key={tool.kind}
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={cn(
                      'h-8 w-8',
                      tool.active?.() && 'bg-muted text-primary'
                    )}
                    aria-label={tool.label}
                    aria-pressed={tool.active ? tool.active() : undefined}
                    title={tool.label}
                    disabled={preview}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => format(tool.kind)}
                  >
                    <ToolIcon className="h-4 w-4" />
                  </Button>
                );
              })}
              <span className="mx-1 h-5 w-px bg-border" aria-hidden />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('h-8 w-8', linkOpen && 'bg-muted text-primary')}
                aria-label={t('journal.toolbar.addLink', 'Add link')}
                title={t('journal.toolbar.addLink', 'Add link')}
                aria-expanded={linkOpen}
                disabled={preview}
                onClick={() => setLinkOpen((value) => !value)}
              >
                <Link2 className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label={t('journal.toolbar.addPicture', 'Add picture')}
                title={t('journal.toolbar.addPicture', 'Add picture')}
                disabled={preview || uploading}
                onClick={() => fileRef.current?.click()}
              >
                <ImagePlus className="h-4 w-4" />
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                multiple
                hidden
                aria-label={t(
                  'journal.toolbar.choosePictures',
                  'Choose pictures'
                )}
                onChange={(event) => {
                  void addPhotos(event.target.files);
                }}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="ml-auto h-8"
                aria-pressed={preview}
                onClick={() => setPreview((value) => !value)}
              >
                {preview ? (
                  <PenLine className="mr-1.5 h-3.5 w-3.5" />
                ) : (
                  <Eye className="mr-1.5 h-3.5 w-3.5" />
                )}
                {preview
                  ? t('journal.editor.keepWriting', 'Keep writing')
                  : t('journal.editor.preview', 'Preview')}
              </Button>
            </div>

            {pictureWidth !== null && !preview && editor && (
              <label className="mb-2 flex items-center gap-3 text-xs text-muted-foreground">
                {t('journal.editor.pictureWidth', 'Picture width')}
                <input
                  aria-label={t('journal.editor.pictureWidth', 'Picture width')}
                  type="range"
                  min={80}
                  max={600}
                  step={10}
                  value={pictureWidth}
                  onChange={(event) => {
                    const width = Number(event.target.value);
                    const attrs = editor.getAttributes('image');
                    const image = [
                      ...editor.view.dom.querySelectorAll('img'),
                    ].find((img) => img.getAttribute('src') === attrs['src']);
                    const ratio =
                      Number(attrs['width']) / Number(attrs['height']) ||
                      (image ? image.naturalWidth / image.naturalHeight : 1) ||
                      1;
                    editor
                      .chain()
                      .updateAttributes('image', {
                        width,
                        height: Math.round(width / ratio),
                      })
                      .run();
                  }}
                  className="flex-1"
                />
                <span className="w-12 text-right">
                  {Math.round(pictureWidth)} px
                </span>
              </label>
            )}

            {linkOpen && !preview && (
              <div className="mb-2 flex items-center gap-2">
                <Input
                  aria-label={t('journal.editor.linkAddress', 'Link address')}
                  placeholder={t(
                    'journal.editor.linkPlaceholder',
                    'Paste or type a web address...'
                  )}
                  autoFocus
                  value={linkUrl}
                  onChange={(event) => setLinkUrl(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addLink();
                    }
                  }}
                />
                <Button type="button" size="sm" onClick={addLink}>
                  {t('journal.editor.insertLink', 'Insert link')}
                </Button>
              </div>
            )}

            {uploading && (
              <p className="mb-2 text-xs text-muted-foreground" role="status">
                {t('journal.editor.uploading', 'Adding picture...')}
              </p>
            )}

            {preview ? (
              <div
                aria-label={t('journal.editor.previewLabel', 'Entry preview')}
                className="min-h-[280px]"
              >
                {markdown.trim() ? (
                  <JournalEntryMarkdown entryText={markdown} photos={photos} />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t('journal.editor.nothingWritten', 'Nothing written yet.')}
                  </p>
                )}
              </div>
            ) : (
              <div className="min-h-[280px] cursor-text">
                <EditorContent editor={editor} />
              </div>
            )}

            <div className="mt-4 rounded-lg border bg-muted/20 p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                  <Sparkles
                    className="h-4 w-4 text-muted-foreground"
                    aria-hidden
                  />
                  {t('journal.editor.promptsTitle', 'Reflection prompts')}
                  <span className="text-xs font-normal text-muted-foreground">
                    {t(
                      'journal.editor.promptsHint',
                      'Need a little inspiration?'
                    )}
                  </span>
                </h3>
                {canCustomizePrompts && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 rounded-full px-2.5 text-xs"
                    onClick={() => setPromptsOpen(true)}
                  >
                    <Settings2 className="mr-1 h-3.5 w-3.5" aria-hidden />
                    {t('journal.promptCustomize', 'Customize')}
                  </Button>
                )}
              </div>
              {promptList.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {promptList.map((prompt, index) => (
                    <button
                      key={`${index}-${prompt}`}
                      type="button"
                      onClick={() => insertPrompt(prompt)}
                      className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-left text-xs transition-colors hover:bg-muted"
                    >
                      <Plus
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                      {prompt}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t('journal.editor.noPrompts', 'No prompts yet.')}
                </p>
              )}
            </div>
          </section>

          <aside
            aria-label={t('journal.editor.detailsLabel', 'Entry details')}
            className="space-y-4 border-t p-5 lg:border-l lg:border-t-0"
          >
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">
                {t('journal.editor.tagsTitle', 'Tags')}
              </h3>
              <div className="flex items-center gap-2">
                <Input
                  aria-label={t('journal.editor.customTag', 'Custom tag')}
                  placeholder={t('journal.editor.addTag', 'Add a tag...')}
                  value={tagInput}
                  maxLength={JOURNAL_TAG_MAX_LENGTH}
                  onChange={(event) => setTagInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addTag();
                    }
                  }}
                  className="h-8"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  onClick={addTag}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  {t('journal.editor.add', 'Add')}
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <Badge key={tag} variant="secondary" className="gap-1 pr-1">
                    {tag}
                    <button
                      type="button"
                      aria-label={t(
                        'journal.editor.removeTag',
                        'Remove tag {{tag}}',
                        {
                          tag,
                        }
                      )}
                      onClick={() => removeTag(tag)}
                      className="rounded-full p-0.5 hover:bg-background/60"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                {t('journal.editor.dateLabel', 'Date')}
                <Input
                  aria-label={t('journal.editor.dateLabel', 'Date')}
                  type="date"
                  value={date}
                  onChange={(event) => {
                    setDate(event.target.value);
                    dirtyRef.current = true;
                  }}
                  className="h-9 text-sm text-foreground"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                {t('journal.editor.timeLabel', 'Time')}
                <Input
                  aria-label={t('journal.editor.timeLabel', 'Time')}
                  type="time"
                  value={time}
                  onChange={(event) => {
                    setTime(event.target.value);
                    dirtyRef.current = true;
                  }}
                  className="h-9 text-sm text-foreground"
                />
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                {t('journal.editor.typeLabel', 'Entry type')}
                <Input
                  aria-label={t('journal.editor.typeLabel', 'Entry type')}
                  placeholder={t(
                    'journal.editor.typePlaceholder',
                    'Pick a type or type your own...'
                  )}
                  value={categoryInput}
                  list="journal-entry-type-options"
                  maxLength={JOURNAL_CATEGORY_MAX_LENGTH}
                  onChange={(event) => {
                    setCategoryInput(event.target.value);
                    dirtyRef.current = true;
                    setError('');
                  }}
                  className="h-9 text-sm text-foreground"
                />
                <datalist id="journal-entry-type-options">
                  {typeOptions.map((option) => (
                    <option key={option} value={option} />
                  ))}
                </datalist>
                <span className="text-[11px] font-normal text-muted-foreground">
                  {t(
                    'journal.editor.typeHint',
                    'Choose a standard type or type any name you like.'
                  )}
                </span>
              </label>
            </div>

            <JournalYourDay day={date} />

            <div className="space-y-1.5 text-xs text-muted-foreground">
              <h3 className="text-sm font-semibold text-foreground">
                {t('journal.editor.tipsTitle', 'Formatting tips')}
              </h3>
              <p>
                {t(
                  'journal.editor.tipsFormatting',
                  'Select text, then tap a toolbar button. You can also type **bold**, *italic*, # Heading, - list or - [ ] to-do.'
                )}
              </p>
              <p>
                {t(
                  'journal.editor.tipsPictures',
                  'Paste a picture with Ctrl/Cmd + V or use Add picture. Select a picture to drag a corner or use the width slider. Press Backspace to remove it.'
                )}
              </p>
            </div>

            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <LockKeyhole
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden
              />
              {t(
                'journal.editor.privateNote',
                'Personal and private. Only you can read it.'
              )}
            </p>
          </aside>
        </div>

        {error && (
          <p
            role="alert"
            className="shrink-0 border-t bg-destructive/10 px-5 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t px-5 py-3">
          {isEditing && onRequestDelete && deletingId && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('journal.editor.deleteEntry', 'Delete entry')}
              onClick={() => {
                void handleDeleteFromEditor();
              }}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
          <span className="mr-auto text-xs text-muted-foreground">
            {words === 1
              ? t('journal.wordCountOne', '1 word')
              : t('journal.wordCountMany', '{{count}} words', { count: words })}
            {photos.length > 0 &&
              ` · ${
                photos.length === 1
                  ? t('journal.pictureCountOne', '1 picture')
                  : t('journal.pictureCountMany', '{{count}} pictures', {
                      count: photos.length,
                    })
              }`}
          </span>
          <Button
            type="button"
            variant="ghost"
            onClick={requestClose}
            disabled={saving}
          >
            {t('journal.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void save(true)}
            disabled={saving || uploading}
          >
            {t('journal.editor.saveDraft', 'Save as Draft')}
          </Button>
          <Button
            type="button"
            onClick={() => void save(false)}
            disabled={saving || uploading}
          >
            <Check className="mr-1.5 h-4 w-4" />
            {t('journal.editor.saveEntry', 'Save Entry')}
          </Button>
        </footer>
      </DialogContent>
      {promptsOpen && (
        <JournalPromptsDialog
          open
          onClose={() => setPromptsOpen(false)}
          storedPrompts={storedPrompts}
          defaultPrompts={defaultPrompts}
        />
      )}
    </Dialog>
  );
}
