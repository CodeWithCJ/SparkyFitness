import { usePreferences } from '@/contexts/PreferencesContext';
import { useAIServices } from '@/hooks/AI/useAIServiceSettings';
import { useFastingPreferences } from '@/hooks/Fasting/useFasting';
import { useCycleSettings } from '@/hooks/useCycle';
import { useGuidedWorkoutPreferences } from '@/utils/guidedWorkoutPreferences';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { rankSettings } from '@workspace/shared';
import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useOAuthAuthorizations } from '@/hooks/Auth/useOAuth';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import {
  buildSettingsSearchIndex,
  type SettingsSearchEntry,
} from './settingsSearchIndex';

/**
 * Finds a setting by name. A result opens the tab and section that hold it, and
 * `useSettingsJump` scrolls to it.
 */
export function SettingsSearch() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { isActingOnBehalf } = useActiveUser();
  const { data: oauth } = useOAuthAuthorizations();
  const { isShown } = useWebFeatures();
  const { enabled: guidedMode } = useGuidedWorkoutPreferences();
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const fasting = isShown('fasting');
  const cycle = isShown('cycle');
  // Fasting preferences are not read while the feature is off.
  const { data: fastingPreferences } = useFastingPreferences({
    enabled: fasting,
  });
  const { data: cycleSettings } = useCycleSettings({
    enabled: cycle && !isActingOnBehalf,
  });
  const { data: aiServices } = useAIServices({ enabled: searching });
  const { calorieGoalAdjustmentMode, goalModeCalculationMethod } =
    usePreferences();

  const results = query.trim()
    ? rankSettings(
        buildSettingsSearchIndex(t, {
          isActingOnBehalf,
          oauthClients: oauth?.enabled ?? false,
          cycle,
          fasting,
          guidedMode,
          customFasting: fastingPreferences?.default_protocol === 'Custom',
          autoFasting: fastingPreferences?.auto_calculate ?? false,
          cycleReady: !!cycleSettings?.onboarded_at,
          activityLevelShown:
            calorieGoalAdjustmentMode === 'tdee' ||
            calorieGoalAdjustmentMode === 'adaptive' ||
            goalModeCalculationMethod === 'adaptive',
          negativeAdjustmentShown: calorieGoalAdjustmentMode === 'tdee',
          aiServices: aiServices?.some((s) => s.is_active) ?? false,
        }),
        query
      )
    : [];

  const open = (entry: SettingsSearchEntry) => {
    setQuery('');
    navigate(`/settings?section=${entry.section}`, {
      state: { settingsJump: { anchor: entry.anchor ?? null } },
    });
  };

  return (
    <div className="relative mb-4 max-w-md">
      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setQuery('');
          if (event.key === 'Enter' && results[0]) open(results[0]);
        }}
        placeholder={t('settings.search.placeholder', 'Search settings')}
        aria-label={t('settings.search.placeholder', 'Search settings')}
        className="px-9"
      />
      {query !== '' && (
        <Button
          variant="ghost"
          size="icon"
          className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2"
          onClick={() => setQuery('')}
          aria-label={t('settings.search.clear', 'Clear search')}
        >
          <X className="h-4 w-4" />
        </Button>
      )}
      {query.trim() !== '' && (
        <ul className="absolute z-30 mt-1 max-h-96 w-full overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
          {results.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              {t('settings.search.noResults', 'No settings found')}
            </li>
          ) : (
            results.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="block w-full rounded-sm px-3 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                  onClick={() => open(entry)}
                >
                  <span className="block text-sm font-medium">
                    {entry.title}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {entry.path}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
