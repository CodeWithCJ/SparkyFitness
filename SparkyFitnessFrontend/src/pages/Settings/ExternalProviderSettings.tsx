import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';

import { Database } from 'lucide-react';
import AddExternalProviderForm from './AddExternalProviderForm';
import ExternalProviderList from './ExternalProviderList';
import GarminConnectSettings from './GarminConnectSettings';
import { OpenFoodFactsContributionSettingsCard } from './OpenFoodFactsContributionSettingsCard';
import { usePreferences } from '@/contexts/PreferencesContext';
import MeasurementSourcePriorityCard from './MeasurementSourcePriorityCard';
import { useExternalProviders } from '@/hooks/Settings/useExternalProviderSettings';
import { useAuth } from '@/hooks/useAuth';
import {
  ALL_PROVIDERS_VALUE,
  resolveSettingsFoodProviderValue,
} from '@/utils/settings';
import type { McpServerOptions } from '@workspace/shared';

export interface ExternalDataProvider {
  id: string;
  provider_name: string;
  provider_type: string;
  app_id: string | null;
  app_key: string | null;
  yazio_client_id?: string | null;
  yazio_client_secret?: string | null;
  is_active: boolean;
  availability_error?: string;
  base_url: string | null;
  user_id?: string;
  visibility: 'private' | 'public' | 'family';
  is_public?: boolean;
  is_strictly_private?: boolean;
  categories?: string[];
  required_fields?: string[];
  field_labels?: Record<string, string>;
  last_sync_at?: string; // Generic last sync for providers that don't have specific fields
  sync_frequency?: 'hourly' | 'daily' | 'manual';
  has_token?: boolean;
  garmin_connect_status?: 'linked' | 'connected' | 'disconnected';
  /** The last completed Garmin sync; null means it never synced. */
  garmin_last_status_check?: string | null;
  /** false when the Garmin microservice did not answer the status check. */
  garmin_service_reachable?: boolean | null;
  garmin_token_expires?: string | null;
  /** Garmin refused the stored Personal API key; a new one is needed. */
  garmin_key_refused?: boolean;
  withings_last_sync_at?: string | null;
  withings_token_expires?: string | null;
  fitbit_last_sync_at?: string | null;
  fitbit_token_expires?: string | null;
  oura_last_sync_at?: string | null;
  oura_token_expires?: string | null;
  huawei_last_sync_at?: string | null;
  huawei_token_expires?: string | null;
  dexcom_last_sync_at?: string | null;
  dexcom_token_expires?: string | null;
  polar_last_sync_at?: string | null;
  polar_token_expires?: string | null;
  coros_last_sync_at?: string | null;
  coros_token_expires?: string | null;
  hevy_last_sync_at?: string | null;
  hevy_connect_status?: 'connected' | 'disconnected';
  liftosaur_last_sync_at?: string | null;
  liftosaur_connect_status?: 'connected' | 'disconnected';
  intervals_last_sync_at?: string | null;
  intervals_connect_status?: 'connected' | 'disconnected';
  intervals_push_nutrition?: boolean;
  intervals_pushed_days?: number;
  intervals_pushed_since?: string | null;
  zeppbridge_last_sync_at?: string | null;
  zeppbridge_connect_status?: 'connected' | 'disconnected';
  strava_last_sync_at?: string | null;
  strava_token_expires?: string | null;
  googlehealth_last_sync_at?: string | null;
  googlehealth_token_expires?: string | null;
  sort_order?: number;
  supports_barcode?: boolean;
  /**
   * MCP tool servers only: which tools chat may use, and whether the server
   * is told who is chatting.
   */
  provider_options?: McpServerOptions | null;
}

const ExternalProviderSettings = () => {
  const { t } = useTranslation();
  const [showAddForm, setShowAddForm] = useState(false);
  const [showGarminMfaInputFromAddForm, setShowGarminMfaInputFromAddForm] =
    useState(false);
  const [garminClientStateFromAddForm, setGarminClientStateFromAddForm] =
    useState<string | null>(null);
  const { user } = useAuth();
  const {
    defaultFoodDataProviderId,
    setDefaultFoodDataProviderId,
    defaultBarcodeProviderId,
    setDefaultBarcodeProviderId,
    barcodeFallbackOpenFoodFacts,
    setBarcodeFallbackOpenFoodFacts,
    foodSearchAllProvidersDefault,
    setFoodSearchAllProvidersDefault,
    saveAllPreferences,
  } = usePreferences();
  const { data: providers = [] } = useExternalProviders(user?.activeUserId);

  const foodProviders = providers.filter(
    (p) => p.is_active && (p.categories ?? []).includes('food')
  );
  const barcodeProviders = providers.filter(
    (p) => p.is_active && p.supports_barcode
  );

  const handleAddProviderSuccess = () => {
    setShowAddForm(false);
  };

  const handleGarminMfaRequiredFromAddForm = (clientState: string) => {
    setShowGarminMfaInputFromAddForm(true);
    setGarminClientStateFromAddForm(clientState);
  };

  return (
    <>
      <Separator />
      <h3 className="text-lg font-medium">
        {t(
          'settings.externalProviderSettings.configuredExternalDataProviders',
          'Configured External Data Providers'
        )}
      </h3>
      <div className="space-y-6">
        <OpenFoodFactsContributionSettingsCard />

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-5 w-5" />
              {t(
                'settings.externalProviderSettings.externalDataProviders',
                'External Data Providers'
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AddExternalProviderForm
              showAddForm={showAddForm}
              setShowAddForm={setShowAddForm}
              onAddSuccess={handleAddProviderSuccess}
              onGarminMfaRequired={handleGarminMfaRequiredFromAddForm}
            />

            {showGarminMfaInputFromAddForm && garminClientStateFromAddForm && (
              <GarminConnectSettings
                key={garminClientStateFromAddForm || 'default'}
                initialClientState={garminClientStateFromAddForm}
                onMfaComplete={() => {
                  setShowGarminMfaInputFromAddForm(false);
                  setGarminClientStateFromAddForm(null);
                }}
              />
            )}

            {foodProviders.length > 0 && (
              <div className="flex items-end gap-6">
                <div className="flex-1 space-y-2">
                  <Label htmlFor="food-provider">
                    {t(
                      'settings.externalProviderSettings.defaultFoodDataProvider',
                      'Default Food Data Provider'
                    )}
                  </Label>
                  <Select
                    value={resolveSettingsFoodProviderValue(
                      defaultFoodDataProviderId,
                      foodProviders,
                      foodSearchAllProvidersDefault
                    )}
                    onValueChange={(value) => {
                      if (value === ALL_PROVIDERS_VALUE) {
                        // Leave defaultFoodDataProviderId alone: it is a uuid
                        // column that cannot store the sentinel, and keeping it
                        // means turning "All Providers" back off restores the
                        // provider the user had picked.
                        setFoodSearchAllProvidersDefault(true);
                        saveAllPreferences({
                          foodSearchAllProvidersDefault: true,
                        });
                        return;
                      }
                      const id = value || null;
                      setDefaultFoodDataProviderId(id);
                      setFoodSearchAllProvidersDefault(false);
                      saveAllPreferences({
                        defaultFoodDataProviderId: id,
                        foodSearchAllProvidersDefault: false,
                      });
                    }}
                  >
                    <SelectTrigger id="food-provider">
                      <SelectValue
                        placeholder={t(
                          'settings.externalProviderSettings.selectAFoodProvider',
                          'Select a food provider'
                        )}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {/* Matches the food-search dropdown, which only offers the
                          aggregated view with more than one provider. */}
                      {foodProviders.length > 1 && (
                        <SelectItem value={ALL_PROVIDERS_VALUE}>
                          {t(
                            'enhancedFoodSearch.allProviders',
                            'All Providers'
                          )}
                        </SelectItem>
                      )}
                      {foodProviders.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.provider_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {barcodeProviders.length > 0 && (
              <div className="flex items-end gap-6">
                <div className="flex-1 space-y-2">
                  <Label htmlFor="barcode-provider">
                    {t(
                      'settings.externalProviderSettings.defaultBarcodeProvider',
                      'Default Barcode Provider'
                    )}
                  </Label>
                  <Select
                    value={defaultBarcodeProviderId ?? ''}
                    onValueChange={(value) => {
                      const id = value || null;
                      setDefaultBarcodeProviderId(id);
                      saveAllPreferences({ defaultBarcodeProviderId: id });
                    }}
                  >
                    <SelectTrigger id="barcode-provider">
                      <SelectValue
                        placeholder={t(
                          'settings.externalProviderSettings.selectABarcodeProvider',
                          'Select a barcode provider'
                        )}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {barcodeProviders.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.provider_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col items-center gap-2 pb-0.5">
                  <Label htmlFor="barcode-fallback-off">
                    {t(
                      'settings.externalProviderSettings.openFoodFactsFallback',
                      'Open Food Facts Fallback'
                    )}
                  </Label>
                  <Switch
                    id="barcode-fallback-off"
                    checked={barcodeFallbackOpenFoodFacts}
                    onCheckedChange={setBarcodeFallbackOpenFoodFacts}
                  />
                </div>
              </div>
            )}

            <Separator />

            <ExternalProviderList showAddForm={showAddForm} />
          </CardContent>
        </Card>

        <MeasurementSourcePriorityCard />
      </div>
    </>
  );
};

export default ExternalProviderSettings;
