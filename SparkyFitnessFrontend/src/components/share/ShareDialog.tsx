import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import {
  initialShareChoices,
  rememberableShareChoices,
  renderShareCardSvg,
  shareCardToText,
  SHARE_CARD_BACKGROUNDS,
  SHARE_COLOR_PRESETS,
  SHARE_CARD_FIELDS,
  SHARE_CARD_SIZES,
  type ShareCardBackground,
  type ShareCardKind,
  type ShareCardModel,
  type ShareCardSize,
  type ShareContext,
  type ShareField,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/hooks/use-toast';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { useSocialStatus } from '@/hooks/Social/useSocial';
import { shareLink } from '@/pages/Social/shareDraft';
import {
  cardToPng,
  downloadBlob,
  readAsDataUrl,
  svgDataUrl,
} from './shareImage';
import { useShareUnits, useShareWords } from './useShareWords';

export interface ShareDialogProps {
  onClose: () => void;
  kind: ShareCardKind;
  /** null while the data loads or when there is nothing to show. */
  build: ((context: ShareContext) => ShareCardModel) | null;
  loading?: boolean;
  /** Set when a needed request failed: offers to read it again. */
  onRetry?: () => void;
  fileName: string;
  /** A diary entry Social can attach itself; other cards post the picture. */
  social?: { kind: Parameters<typeof shareLink>[0]; id: string; label: string };
  /** The workout's full text, in place of the card's short text. */
  text?: (choices: Record<string, boolean>) => string;
  /** Fields that do not apply here (a feature that is off). */
  hiddenFields?: string[];
  controls?: ReactNode;
}

interface Remembered {
  choices?: Record<string, boolean>;
  size?: ShareCardSize;
  background?: ShareCardBackground;
  color?: string;
}

const storageKey = (kind: ShareCardKind) => `sparky.share.${kind}`;

const remembered = (kind: ShareCardKind): Remembered => {
  try {
    return JSON.parse(localStorage.getItem(storageKey(kind)) ?? '{}');
  } catch {
    return {};
  }
};

export function ShareDialog({
  onClose,
  kind,
  build,
  loading,
  onRetry,
  fileName,
  social,
  text,
  hiddenFields = [],
  controls,
}: ShareDialogProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const words = useShareWords();
  const units = useShareUnits();
  const { isEnabled } = useWebFeatures();
  const socialStatus = useSocialStatus();
  const [saved] = useState(() => remembered(kind));
  const [choices, setChoices] = useState(() =>
    initialShareChoices(kind, saved.choices)
  );
  const [size, setSize] = useState<ShareCardSize>(saved.size ?? 'post');
  const [background, setBackground] = useState<ShareCardBackground>(
    saved.background === 'photo' ? 'dark' : (saved.background ?? 'dark')
  );
  const [color, setColor] = useState<string>(
    saved.color ?? SHARE_COLOR_PRESETS[6]
  );
  const [photo, setPhoto] = useState<string | null>(null);
  const [brand, setBrand] = useState(true);
  const [busy, setBusy] = useState(false);
  // This dialog has no Radix trigger, so it gives focus back itself.
  const [opener] = useState(() => document.activeElement);
  const [manualText, setManualText] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey(kind),
        JSON.stringify({
          choices: rememberableShareChoices(kind, choices),
          size,
          background,
          color,
        })
      );
    } catch {
      // Private browsing can refuse storage; the choices are a convenience.
    }
  }, [kind, choices, size, background, color]);

  const on = Object.fromEntries(
    Object.entries(choices).map(([id, value]) => [
      id,
      value && !hiddenFields.includes(id),
    ])
  );
  const model = build ? build({ on, units, words }) : null;
  const render = (at: ShareCardSize) =>
    renderShareCardSvg(model!, {
      size: at,
      background,
      color,
      brand: brand ? 'SparkyFitness' : null,
      fontFamily: 'system-ui, Helvetica, Arial, sans-serif',
    });
  const svg = model ? render(size) : null;

  const fieldLabels: Record<string, string> = {
    percent: t('share.field.percent', 'Show as percent'),
    trend: t('share.field.trend', 'Trend line'),
    streak: t('share.field.streak', 'Logging streak'),
    weight: t('share.field.weight', 'Actual weight'),
    medication: t('share.field.medication', 'Medication name'),
    dose: t('share.field.dose', 'Current dose'),
    sets: t('share.field.sets', 'Exercises and sets'),
    volume: t('share.field.volume', 'Total volume'),
    records: t('share.field.records', 'Personal records'),
    calories: t('share.field.calories', 'Calories'),
    heartRate: t('share.field.heartRate', 'Heart rate'),
    notes: t('share.field.notes', 'Notes'),
    route: t('share.field.route', 'Route'),
    trimRoute: t('share.field.trimRoute', 'Hide start and end'),
    pace: t('share.field.pace', 'Pace'),
    elevation: t('share.field.elevation', 'Elevation'),
    previous: t('share.field.previous', 'Previous best'),
    oneRepMax: t('share.field.oneRepMax', 'Estimated 1RM'),
    bodyWeightRatio: t('share.field.bodyWeightRatio', 'Body weight ratio'),
    macros: t('share.field.macros', 'Macros'),
    items: t('share.field.items', 'What was in it'),
    steps: t('share.field.steps', 'Steps'),
    exercise: t('share.field.exercise', 'Exercise time'),
    scores: t('share.field.scores', 'Recovery, sleep and strain'),
    chart: t('share.field.chart', 'Daily chart'),
    workouts: t('share.field.workouts', 'Workouts'),
    protein: t('share.field.protein', 'Average protein'),
    weightChange: t('share.field.weightChange', 'Weight change'),
    calendar: t('share.field.calendar', 'Calendar dots'),
    best: t('share.field.best', 'Best streak'),
    dates: t('share.field.dates', 'Dates'),
    weights: t('share.field.weights', 'Actual weights'),
    distance: t('share.field.distance', 'Distance'),
    topExercise: t('share.field.topExercise', 'Top exercise'),
  };
  const sizeLabels: Record<ShareCardSize, string> = {
    story: t('share.size.story', 'Story'),
    post: t('share.size.post', 'Post'),
    square: t('share.size.square', 'Square'),
    wide: t('share.size.wide', 'Wide'),
  };
  const backgroundLabels: Record<ShareCardBackground, string> = {
    dark: t('share.background.dark', 'Dark'),
    light: t('share.background.light', 'Light'),
    color: t('share.background.color', 'Color'),
    photo: t('share.background.photo', 'My photo'),
    transparent: t('share.background.transparent', 'Transparent'),
  };

  const file = `${fileName.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase() || 'sparky'}.png`;
  const png = () =>
    cardToPng(svg!, size, background === 'photo' ? photo : null);
  const cardText = () => (text ? text(on) : shareCardToText(model!));

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) {
        toast({
          title: t('share.failed', 'Could not share'),
          variant: 'destructive',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const copyText = async () => {
    const value = cardText();
    if (!navigator.clipboard) {
      // Plain HTTP has no clipboard: show the text to select by hand.
      setManualText(value);
      return;
    }
    await navigator.clipboard.writeText(value);
    toast({ title: t('share.textCopied', 'Text copied') });
  };

  const canShareFiles =
    typeof navigator !== 'undefined' &&
    !!navigator.canShare?.({
      files: [new File([''], 'card.png', { type: 'image/png' })],
    });
  const canCopyImage =
    typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;
  const canPost =
    isEnabled('social') &&
    !!socialStatus.data?.enabled &&
    !!socialStatus.data.profile;

  const post = async () => {
    if (social) {
      onClose();
      navigate(shareLink(social.kind, social.id, social.label));
      return;
    }
    // The feed crops a picture taller than it is wide, so Social gets the
    // square card whatever size is picked for saving.
    const square = await cardToPng(
      render('square'),
      'square',
      background === 'photo' ? photo : null
    );
    const picture = new File([square], file, { type: 'image/png' });
    onClose();
    navigate('/social', { state: { sharePhoto: picture } });
  };

  const chip = <T extends string>(
    value: T,
    current: T,
    label: string,
    pick: (next: T) => void
  ) => (
    <Button
      key={value}
      type="button"
      size="sm"
      variant={value === current ? 'default' : 'outline'}
      aria-pressed={value === current}
      className="rounded-full"
      onClick={() => pick(value)}
    >
      {label}
    </Button>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[92vh] max-w-3xl overflow-y-auto"
        onCloseAutoFocus={(event) => {
          if (opener instanceof HTMLElement && opener.isConnected) {
            event.preventDefault();
            opener.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('share.title', 'Share')}</DialogTitle>
          <DialogDescription>
            {t(
              'share.description',
              'The picture is made in your browser. Nothing is sent until you share it.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 md:grid-cols-2">
          <div className="flex min-h-64 items-center justify-center self-start rounded-xl bg-muted/40 p-4">
            {svg ? (
              <div
                className="max-w-full overflow-hidden rounded-lg border shadow-sm"
                style={{
                  backgroundColor:
                    background === 'transparent' ? '#6b7280' : undefined,
                  backgroundImage:
                    background === 'photo' && photo
                      ? `url("${photo}")`
                      : undefined,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }}
              >
                <img
                  src={svgDataUrl(svg)}
                  alt={shareCardToText(model!)}
                  data-testid="share-preview"
                  className="block max-h-[60vh] w-auto max-w-full"
                  style={{
                    aspectRatio: `${SHARE_CARD_SIZES[size].width} / ${SHARE_CARD_SIZES[size].height}`,
                    width: size === 'wide' ? 360 : size === 'story' ? 240 : 320,
                  }}
                />
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3">
                <p className="text-sm text-muted-foreground">
                  {loading
                    ? t('share.loading', 'Loading…')
                    : onRetry
                      ? t('share.loadFailed', 'Could not load the card.')
                      : t('share.nothing', 'There is nothing to share yet.')}
                </p>
                {onRetry && !loading ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onRetry}
                  >
                    {t('share.retry', 'Try again')}
                  </Button>
                ) : null}
              </div>
            )}
          </div>
          <div className="space-y-4">
            {controls}
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                {t('share.size.label', 'Size')}
              </p>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(SHARE_CARD_SIZES) as ShareCardSize[]).map(
                  (value) => chip(value, size, sizeLabels[value], setSize)
                )}
              </div>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                {t('share.background.label', 'Background')}
              </p>
              <div className="flex flex-wrap gap-2">
                {SHARE_CARD_BACKGROUNDS.map((value) =>
                  chip(
                    value,
                    background,
                    backgroundLabels[value],
                    setBackground
                  )
                )}
              </div>
              {background === 'color' && (
                <div className="flex flex-wrap items-center gap-2">
                  {SHARE_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      aria-label={preset}
                      aria-pressed={preset === color}
                      onClick={() => setColor(preset)}
                      className="h-8 w-8 rounded-full border aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-2"
                      style={{ backgroundColor: preset }}
                    />
                  ))}
                  <input
                    type="color"
                    value={color.toLowerCase()}
                    aria-label={t('share.customColor', 'Custom color')}
                    className="h-8 w-12 cursor-pointer rounded border bg-transparent"
                    onChange={(event) =>
                      setColor(event.target.value.toUpperCase())
                    }
                  />
                </div>
              )}
              {background === 'photo' && (
                <input
                  type="file"
                  accept="image/*"
                  aria-label={t('share.choosePhoto', 'Choose a photo')}
                  className="text-sm"
                  onChange={(event) => {
                    const chosen = event.target.files?.[0];
                    if (chosen) void readAsDataUrl(chosen).then(setPhoto);
                  }}
                />
              )}
            </div>
            <div className="divide-y">
              {(SHARE_CARD_FIELDS[kind] as readonly ShareField[])
                .filter((field) => !hiddenFields.includes(field.id))
                .map((field) => (
                  <label
                    key={field.id}
                    className="flex items-center justify-between gap-3 py-2 text-sm"
                  >
                    <span className="flex items-center gap-1.5">
                      {fieldLabels[field.id]}
                      {field.private && (
                        <Lock
                          className="h-3 w-3 text-muted-foreground"
                          aria-label={t('share.private', 'Private detail')}
                        />
                      )}
                    </span>
                    <Switch
                      checked={!!choices[field.id]}
                      aria-label={fieldLabels[field.id]}
                      onCheckedChange={(checked) =>
                        setChoices((current) => ({
                          ...current,
                          [field.id]: checked,
                        }))
                      }
                    />
                  </label>
                ))}
              <label className="flex items-center justify-between gap-3 py-2 text-sm">
                {t('share.brand', 'SparkyFitness name')}
                <Switch
                  checked={brand}
                  aria-label={t('share.brand', 'SparkyFitness name')}
                  onCheckedChange={setBrand}
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              {canShareFiles && (
                <Button
                  type="button"
                  disabled={!svg || busy}
                  onClick={() =>
                    void run(async () => {
                      const picture = new File([await png()], file, {
                        type: 'image/png',
                      });
                      await navigator.share({ files: [picture] });
                    })
                  }
                >
                  {t('share.shareImage', 'Share image')}
                </Button>
              )}
              <Button
                type="button"
                variant={canShareFiles ? 'outline' : 'default'}
                disabled={!svg || busy}
                onClick={() =>
                  void run(async () => downloadBlob(await png(), file))
                }
              >
                {t('share.download', 'Download')}
              </Button>
              {canCopyImage && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!svg || busy}
                  onClick={() =>
                    void run(async () => {
                      await navigator.clipboard.write([
                        new ClipboardItem({ 'image/png': png() }),
                      ]);
                      toast({ title: t('share.imageCopied', 'Image copied') });
                    })
                  }
                >
                  {t('share.copyImage', 'Copy image')}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={!svg || busy}
                onClick={() => void run(copyText)}
              >
                {t('share.copyText', 'Copy text')}
              </Button>
              {canPost && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!svg || busy}
                  onClick={() => void run(post)}
                >
                  {t('share.postToSocial', 'Post to Social')}
                </Button>
              )}
            </div>
            {manualText !== null && (
              <textarea
                readOnly
                rows={6}
                value={manualText}
                aria-label={t('share.copyText', 'Copy text')}
                className="w-full rounded-md border bg-background p-2 text-sm"
                onFocus={(event) => event.target.select()}
              />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
