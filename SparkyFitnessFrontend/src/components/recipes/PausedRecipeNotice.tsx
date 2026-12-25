import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useSetWebFeatureChoice } from '@/hooks/Settings/useFeatureChoices';

export function PausedRecipeNotice({
  onDiscardChanges,
}: {
  onDiscardChanges?: () => void;
}) {
  const { t } = useTranslation();
  const choice = useSetWebFeatureChoice();
  return (
    <div className="space-y-4">
      <p role="status">
        {t(
          'settings.features.recipeBook.paused',
          'Recipe book is off. Turn it back on to continue your draft.'
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={choice.state !== 'ready' || choice.isPending}
          onClick={() => choice.setFeatureOn('recipeBook', true)}
        >
          {t('settings.features.off.turnOn', 'Turn on')}
        </Button>
        {onDiscardChanges && (
          <Button type="button" variant="outline" onClick={onDiscardChanges}>
            {t(
              'settings.features.recipeBook.discardChanges',
              'Discard recipe changes'
            )}
          </Button>
        )}
      </div>
    </div>
  );
}
