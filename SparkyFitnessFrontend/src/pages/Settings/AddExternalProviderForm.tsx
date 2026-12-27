import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Plus, Save, X } from 'lucide-react';
import type { ExternalDataProvider } from './ExternalProviderSettings';
import { useAuth } from '@/hooks/useAuth';
import { DEXCOM_DEFAULT_REGION } from './DexcomRegionField';
import {
  useConnectFitbitMutation,
  useConnectOuraMutation,
  useConnectHuaweiMutation,
  useConnectDexcomMutation,
  useConnectPolarMutation,
  useConnectCorosMutation,
  useConnectStravaMutation,
  useConnectWithingsMutation,
  useLoginGarminMutation,
  useConnectGarminPersonalApiMutation,
  useSyncHevyMutation,
  useSyncLiftosaurMutation,
  useSyncIntervalsMutation,
  useSyncZeppBridgeMutation,
} from '@/hooks/Integrations/useIntegrations';
import {
  useCreateExternalProviderMutation,
  useExternalProviderTypesQuery,
  useCreateGlobalProvider,
} from '@/hooks/Settings/useExternalProviderSettings';
import {
  encodeYazioAppId,
  encodeYazioAppKey,
  isProviderTypeOffered,
  validateProvider,
} from '@/utils/settings';
import {
  GARMIN_PERSONAL_PROVIDER_TYPE,
  MCP_SERVER_PROVIDER_TYPE,
} from '@workspace/shared';
import { ProviderSpecificFields } from './ProviderSpecificFields';
import { ProviderSyncFrequencyFields } from './ProviderSyncFrequencyFields';
import { useToast } from '@/hooks/use-toast';

import { useTranslation } from 'react-i18next';
interface AddExternalProviderFormProps {
  showAddForm: boolean;
  setShowAddForm: (show: boolean) => void;
  onAddSuccess: () => void;
  onGarminMfaRequired?: (clientState: string) => void; // New prop for MFA handling
  isAdminMode?: boolean;
}

const AddExternalProviderForm = ({
  showAddForm,
  setShowAddForm,
  onAddSuccess,
  onGarminMfaRequired = () => {},
  isAdminMode = false,
}: AddExternalProviderFormProps) => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const { data: providerTypes } = useExternalProviderTypesQuery();
  const { mutateAsync: syncHevyData, isPending: isSyncingHevy } =
    useSyncHevyMutation();
  const { mutateAsync: syncLiftosaurData, isPending: isSyncingLiftosaur } =
    useSyncLiftosaurMutation();
  const { mutateAsync: syncIntervalsData, isPending: isSyncingIntervals } =
    useSyncIntervalsMutation();
  const { mutateAsync: syncZeppBridgeData, isPending: isSyncingZeppBridge } =
    useSyncZeppBridgeMutation();
  const { mutateAsync: loginGarmin, isPending: isLoggingInGarmin } =
    useLoginGarminMutation();
  const {
    mutateAsync: connectGarminPersonalApi,
    isPending: isConnectingGarminPersonalApi,
  } = useConnectGarminPersonalApiMutation();
  const { mutateAsync: createExternalProvider, isPending: isCreatingProvider } =
    useCreateExternalProviderMutation();
  const { mutateAsync: createGlobalProvider, isPending: isCreatingGlobal } =
    useCreateGlobalProvider();

  const { mutateAsync: handleConnectFitbit, isPending: isConnectingFitbit } =
    useConnectFitbitMutation();
  const { mutateAsync: handleConnectOura, isPending: isConnectingOura } =
    useConnectOuraMutation();
  const { mutateAsync: handleConnectHuawei, isPending: isConnectingHuawei } =
    useConnectHuaweiMutation();
  const { mutateAsync: handleConnectDexcom, isPending: isConnectingDexcom } =
    useConnectDexcomMutation();
  const { mutateAsync: handleConnectPolar, isPending: isConnectingPolar } =
    useConnectPolarMutation();
  const { mutateAsync: handleConnectCoros, isPending: isConnectingCoros } =
    useConnectCorosMutation();
  const { mutateAsync: handleConnectStrava, isPending: isConnectingStrava } =
    useConnectStravaMutation();
  const {
    mutateAsync: handleConnectWithings,
    isPending: isConnectingWithings,
  } = useConnectWithingsMutation();

  const isAnyIntegrationPending =
    isSyncingHevy ||
    isSyncingLiftosaur ||
    isSyncingIntervals ||
    isSyncingZeppBridge ||
    isLoggingInGarmin ||
    isConnectingGarminPersonalApi ||
    isCreatingProvider ||
    isCreatingGlobal ||
    isConnectingFitbit ||
    isConnectingOura ||
    isConnectingHuawei ||
    isConnectingDexcom ||
    isConnectingPolar ||
    isConnectingCoros ||
    isConnectingStrava ||
    isConnectingWithings;

  const [newProvider, setNewProvider] = useState<Partial<ExternalDataProvider>>(
    {
      provider_name: '',
      provider_type: 'openfoodfacts',
      app_id: '',
      app_key: '',
      is_active: false,
      base_url: '',
      sync_frequency: 'manual' as 'hourly' | 'daily' | 'manual',
      garmin_connect_status:
        'disconnected' as ExternalDataProvider['garmin_connect_status'],
      garmin_last_status_check: '',
      garmin_token_expires: '',
    }
  );

  const [fullSyncOnConnect, setFullSyncOnConnect] = useState(false);

  const connectionHandlers: Record<string, (id: string) => Promise<void>> = {
    withings: () => handleConnectWithings(),
    fitbit: () => handleConnectFitbit(),
    oura: () => handleConnectOura(),
    huawei: () => handleConnectHuawei(),
    dexcom: () => handleConnectDexcom(),
    polar: (id) => handleConnectPolar(id),
    coros_mcp: (id) => handleConnectCoros(id),
    strava: () => handleConnectStrava(),
  };
  const handleAddProvider = async () => {
    if (!user) {
      toast({
        title: t('common.error', 'Error'),
        description: t(
          'settings.addExternalProviderForm.userNotAuthenticatedPleaseLog',
          'User not authenticated. Please log in again.'
        ),
        variant: 'destructive',
      });
      return;
    }

    const validationError = validateProvider(newProvider, providerTypes);
    if (validationError) {
      toast({
        title: t('common.error', 'Error'),
        description: validationError,
        variant: 'destructive',
      });
      return;
    }

    try {
      interface CreatedProvider {
        id: string;
        provider_type: string;
        is_active?: boolean;
      }

      let createdProvider: CreatedProvider;

      if (newProvider.provider_type === 'garmin') {
        const garminData = await loginGarmin({
          email: newProvider.app_id || '',
          password: newProvider.app_key || '',
        });

        if (garminData?.status === 'needs_mfa' && garminData?.client_state) {
          onGarminMfaRequired(garminData.client_state);
          toast({
            title: t(
              'settings.addExternalProviderForm.garminMFARequired',
              'Garmin MFA Required'
            ),
            description: t(
              'settings.addExternalProviderForm.pleaseCompleteMultiFactorAuthentication',
              'Please complete Multi-Factor Authentication for Garmin.'
            ),
          });
          setShowAddForm(false);
          return;
        }

        if (garminData?.status !== 'success') {
          throw new Error(garminData?.error || 'Garmin login failed.');
        }

        createdProvider = garminData.provider as CreatedProvider;
      } else if (newProvider.provider_type === GARMIN_PERSONAL_PROVIDER_TYPE) {
        // The server checks the key with Garmin before it saves anything.
        const garminData = await connectGarminPersonalApi(
          (newProvider.app_key || '').trim()
        );
        if (garminData?.status !== 'success' || !garminData.provider) {
          throw new Error(
            garminData?.error || 'Garmin did not accept the key.'
          );
        }
        createdProvider = garminData.provider as CreatedProvider;
      } else {
        const appId =
          newProvider.provider_type === 'yazio'
            ? encodeYazioAppId(newProvider.app_id, newProvider.yazio_client_id)
            : newProvider.app_id || null;
        const appKey =
          newProvider.provider_type === 'yazio'
            ? encodeYazioAppKey(
                newProvider.app_key,
                newProvider.yazio_client_secret
              )
            : newProvider.app_key || null;

        if (isAdminMode) {
          createdProvider = await createGlobalProvider({
            provider_name: newProvider.provider_name || '',
            provider_type: newProvider.provider_type || '',
            app_id: appId,
            app_key: appKey,
            base_url: newProvider.base_url || null,
            is_active: newProvider.is_active || false,
            provider_options:
              newProvider.provider_type === MCP_SERVER_PROVIDER_TYPE
                ? (newProvider.provider_options ?? undefined)
                : undefined,
          });
        } else {
          createdProvider = await createExternalProvider({
            user_id: user.id,
            provider_name: newProvider.provider_name || '',
            provider_type: newProvider.provider_type || '',
            app_id: appId,
            app_key: appKey,
            is_active: newProvider.is_active || false,
            base_url: newProvider.base_url || null,
            sync_frequency: newProvider.sync_frequency || null,
          });
        }
      }

      if (newProvider.provider_type === 'hevy' && newProvider.is_active) {
        try {
          await syncHevyData({
            fullSync: fullSyncOnConnect,
            providerId: createdProvider.id,
          });
        } catch (error: unknown) {
          if (error instanceof Error) {
            console.error(error);
          }
        }
      }

      if (newProvider.provider_type === 'liftosaur' && newProvider.is_active) {
        try {
          await syncLiftosaurData({
            fullSync: fullSyncOnConnect,
            providerId: createdProvider.id,
          });
        } catch (error: unknown) {
          if (error instanceof Error) {
            console.error(error);
          }
        }
      }

      if (newProvider.provider_type === 'intervals' && newProvider.is_active) {
        try {
          await syncIntervalsData({ providerId: createdProvider.id });
        } catch (error: unknown) {
          if (error instanceof Error) {
            console.error(error);
          }
        }
      }

      if (newProvider.provider_type === 'zeppbridge' && newProvider.is_active) {
        try {
          await syncZeppBridgeData({ providerId: createdProvider.id });
        } catch {
          // The provider is saved. The sync mutation has already shown its own
          // error, and the person can sync again from the provider card.
        }
      }

      toast({
        title: t('common.success', 'Success'),
        description: t(
          'settings.addExternalProviderForm.externalDataProviderAddedSuccessfully',
          'External data provider added successfully'
        ),
      });

      setNewProvider({
        provider_name: '',
        provider_type: 'openfoodfacts',
        app_id: '',
        app_key: '',
        is_active: false,
        base_url: '',
        sync_frequency: 'manual',
        garmin_connect_status: 'disconnected',
        garmin_last_status_check: '',
        garmin_token_expires: '',
      });

      onAddSuccess();

      if (
        createdProvider?.is_active &&
        connectionHandlers[createdProvider.provider_type]
      ) {
        connectionHandlers[createdProvider.provider_type]?.(createdProvider.id);
      }
    } catch (error: unknown) {
      if (error instanceof Error) {
        console.error(error);
        toast({
          title: t('common.error', 'Error'),
          description: t(
            'settings.addExternalProviderForm.failedToAddExternalData',
            'Failed to add external data provider: {{message}}',
            { message: error.message }
          ),
          variant: 'destructive',
        });
      }
    }
  };

  return (
    <>
      {!showAddForm && (
        <Button onClick={() => setShowAddForm(true)} variant="outline">
          <Plus className="h-4 w-4 mr-2" />
          {t(
            'settings.addExternalProviderForm.addNewDataProvider',
            'Add New Data Provider'
          )}
        </Button>
      )}

      {showAddForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAddProvider();
          }}
          className="border rounded-lg p-4 space-y-4"
        >
          <h3 className="text-lg font-medium">
            {t(
              'settings.addExternalProviderForm.addNewDataProvider',
              'Add New Data Provider'
            )}
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="new_provider_name">
                {t(
                  'settings.addExternalProviderForm.providerName',
                  'Provider Name'
                )}
              </Label>
              <Input
                id="new_provider_name"
                value={newProvider.provider_name}
                onChange={(e) =>
                  setNewProvider((prev) => ({
                    ...prev,
                    provider_name: e.target.value,
                  }))
                }
                placeholder={t(
                  'settings.addExternalProviderForm.myProviderName',
                  'My Provider name'
                )}
              />
            </div>
            <div>
              <Label htmlFor="new_provider_type">
                {t(
                  'settings.addExternalProviderForm.providerType',
                  'Provider Type'
                )}
              </Label>
              <Select
                value={newProvider.provider_type}
                onValueChange={(value) =>
                  setNewProvider((prev) => ({
                    ...prev,
                    provider_type:
                      value as ExternalDataProvider['provider_type'],
                    app_id: '',
                    app_key: '',
                    base_url:
                      value === 'coros_mcp'
                        ? 'https://mcpus.coros.com/mcp'
                        : value === 'dexcom'
                          ? DEXCOM_DEFAULT_REGION
                          : '',
                    garmin_connect_status: 'disconnected',
                    garmin_last_status_check: '',
                    garmin_token_expires: '',
                    provider_options:
                      value === MCP_SERVER_PROVIDER_TYPE
                        ? { allowed_tools: [], send_user_id: false }
                        : undefined,
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(providerTypes || [])
                    .filter((type) => isProviderTypeOffered(type, isAdminMode))
                    .map((type) => ({
                      value: type.id,
                      label: type.display_name,
                    }))
                    .map((type) => (
                      <SelectItem key={type.value} value={type.value}>
                        {type.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <ProviderSpecificFields
            provider={newProvider}
            setProvider={setNewProvider}
            fullSyncOnConnect={fullSyncOnConnect}
            setFullSyncOnConnect={setFullSyncOnConnect}
            onCopy={async (text) => {
              try {
                await navigator.clipboard.writeText(text);
                toast({
                  title: t('common.copied', 'Copied!'),
                  description: t(
                    'settings.addExternalProviderForm.urlCopiedToClipboard',
                    'URL copied to clipboard.'
                  ),
                });
              } catch {
                toast({
                  title: t(
                    'settings.editProviderForm.copyFailed',
                    'Copy Failed'
                  ),
                  variant: 'destructive',
                });
              }
            }}
          />
          {!isAdminMode && newProvider.provider_type === 'hevy' && (
            <ProviderSyncFrequencyFields
              idPrefix="new"
              providerType={newProvider.provider_type}
              frequency={newProvider.sync_frequency}
              onFrequencyChange={(value) =>
                setNewProvider((prev) => ({ ...prev, sync_frequency: value }))
              }
            />
          )}
          {/* Connecting a Personal API key always activates the provider. */}
          {newProvider.provider_type !== GARMIN_PERSONAL_PROVIDER_TYPE && (
            <div className="flex items-center space-x-2">
              <Switch
                id="new_is_active"
                checked={newProvider.is_active}
                onCheckedChange={(checked) =>
                  setNewProvider((prev) => ({ ...prev, is_active: checked }))
                }
              />
              <Label htmlFor="new_is_active">
                {t(
                  'settings.addExternalProviderForm.activateThisProvider',
                  'Activate this provider'
                )}
              </Label>
            </div>
          )}

          {/* Public sharing switch removed */}

          <div className="flex gap-2">
            <Button disabled={isAnyIntegrationPending} type="submit">
              <Save className="h-4 w-4 mr-2" />
              {isAnyIntegrationPending
                ? t(
                    'settings.addExternalProviderForm.connecting',
                    'Connecting...'
                  )
                : t(
                    'settings.addExternalProviderForm.addProvider',
                    'Add Provider'
                  )}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowAddForm(false)}
            >
              <X className="h-4 w-4 mr-2" />
              {t('common.cancel', 'Cancel')}
            </Button>
          </div>
        </form>
      )}
    </>
  );
};

export default AddExternalProviderForm;
