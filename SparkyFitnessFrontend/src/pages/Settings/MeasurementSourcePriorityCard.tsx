import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/useAuth';
import {
  useMeasurementSourcePriority,
  useUpdateMeasurementSourcePriorityMutation,
} from '@/hooks/Settings/useMeasurementSourcePriority';
import { prettifySource } from '@/utils/sourceLabels';
import { measurementSourceKey } from '@workspace/shared';
import { ArrowDown, ArrowUp, ListOrdered } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * Orders the sources that write body measurements, so a lower one never
 * overwrites a higher one's value for the day. Shown to the account owner once
 * there are two sources to order.
 */
const MeasurementSourcePriorityCard = () => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isOwner = !!user && user.activeUserId === user.id;
  const { data } = useMeasurementSourcePriority(isOwner);
  const { mutate: save, isPending } =
    useUpdateMeasurementSourcePriorityMutation();

  if (!isOwner || !data) return null;

  const ranked = data.source_priority.length > 0;
  // Ranked sources first, then the ones seen since, which rank below them. One
  // row per source, however its tag is spelled.
  // Ranked sources first, in their saved order, then any others; each source
  // once, at its first position.
  const seen = new Set<string>();
  const sources = [...data.source_priority, ...data.available_sources].filter(
    (source) => {
      const key = measurementSourceKey(source);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }
  );

  if (sources.length < 2 && !ranked) return null;

  const move = (index: number, by: -1 | 1) => {
    const next = [...sources];
    [next[index], next[index + by]] = [next[index + by]!, next[index]!];
    save({ source_priority: next });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ListOrdered className="h-5 w-5" />
          {t('settings.measurementSources.title', 'Measurement Sources')}
        </CardTitle>
        <CardDescription>
          {t(
            'settings.measurementSources.description',
            'When two sources record the same body measurement or daily Active Calories, the higher one is kept. Your own entries always come first, and steps keep the highest total.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-2">
          <Switch
            id="measurement-source-ranking"
            checked={ranked}
            disabled={isPending}
            onCheckedChange={(checked) =>
              save({ source_priority: checked ? sources : [] })
            }
          />
          <Label htmlFor="measurement-source-ranking">
            {t('settings.measurementSources.rank', 'Rank sources')}
          </Label>
        </div>
        {ranked ? (
          <ol className="space-y-2">
            {sources.map((source, index) => {
              const name = prettifySource(source);
              return (
                <li
                  key={source}
                  className="flex items-center justify-between rounded-md border px-3 py-1"
                >
                  <span>{`${index + 1}. ${name}`}</span>
                  <span className="flex gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={isPending || index === 0}
                      onClick={() => move(index, -1)}
                      aria-label={t(
                        'settings.measurementSources.moveUp',
                        'Move {{source}} up',
                        { source: name }
                      )}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={isPending || index === sources.length - 1}
                      onClick={() => move(index, 1)}
                      aria-label={t(
                        'settings.measurementSources.moveDown',
                        'Move {{source}} down',
                        { source: name }
                      )}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t(
              'settings.measurementSources.off',
              'Off: the last source to sync is kept.'
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
};

export default MeasurementSourcePriorityCard;
