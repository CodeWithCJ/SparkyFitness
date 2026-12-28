import { Database, GripVertical } from 'lucide-react';
import { MCP_SERVER_PROVIDER_TYPE } from '@workspace/shared';
import type { ExternalDataProvider } from './ExternalProviderSettings';
import {
  useExternalProviders,
  useUpdateExternalProviderMutation,
  useGlobalExternalProviders,
  useUpdateGlobalProvider,
  type CreateGlobalProviderPayload,
} from '@/hooks/Settings/useExternalProviderSettings';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useMemo, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { EditProviderForm } from './EditProviderForm';
import { ProviderCard } from './ProviderCard';
import {
  decodeYazioAppId,
  encodeYazioAppId,
  encodeYazioAppKey,
  resolveProviderCredentialPayload,
} from '@/utils/settings';

import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import { useTranslation } from 'react-i18next';
interface ExternalProviderListProps {
  showAddForm: boolean;
  isAdminMode?: boolean;
}

interface SortableProviderRowProps {
  id: string;
  children: React.ReactNode;
  disabled?: boolean;
}

const SortableProviderRow = ({
  id,
  children,
  disabled = false,
}: SortableProviderRowProps) => {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id,
    disabled,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.7 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="border rounded-lg p-4 bg-background"
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          aria-label={t(
            'settings.externalProviderList.dragToReorderProvider',
            'Drag to reorder provider'
          )}
          className="mt-1 text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing disabled:opacity-40"
          {...attributes}
          {...listeners}
          disabled={disabled}
        >
          <GripVertical className="h-4 w-4" />
        </button>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
};

const ExternalProviderList = ({
  showAddForm,
  isAdminMode = false,
}: ExternalProviderListProps) => {
  const { t } = useTranslation();
  const [editingProvider, setEditingProvider] = useState<string | null>(null);
  const [editData, setEditData] = useState<Partial<ExternalDataProvider>>({});

  const { user } = useAuth();
  const {
    defaultFoodDataProviderId,
    setDefaultFoodDataProviderId,
    defaultBarcodeProviderId,
    setDefaultBarcodeProviderId,
    saveAllPreferences,
  } = usePreferences();

  const { data: userProviders = [], isLoading: userProvidersLoading } =
    useExternalProviders(isAdminMode ? undefined : user?.activeUserId);

  const { data: globalProviders = [], isLoading: globalProvidersLoading } =
    useGlobalExternalProviders(isAdminMode);

  const providers = isAdminMode ? globalProviders : userProviders;
  const providersLoading = isAdminMode
    ? globalProvidersLoading
    : userProvidersLoading;

  const { mutateAsync: updateExternalProvider, isPending: updatePending } =
    useUpdateExternalProviderMutation();

  const { mutateAsync: updateGlobalProvider, isPending: globalUpdatePending } =
    useUpdateGlobalProvider();

  const loading = providersLoading || updatePending || globalUpdatePending;

  const [optimisticProviders, setOptimisticProviders] = useState<
    ExternalDataProvider[] | null
  >(null);

  const sortedProviders = useMemo(() => {
    return [...providers].sort((a, b) => {
      const aOrder = a.sort_order;
      const bOrder = b.sort_order;

      if (aOrder != null && bOrder != null) return aOrder - bOrder;
      if (aOrder != null) return -1;
      if (bOrder != null) return 1;

      return a.provider_name.localeCompare(b.provider_name);
    });
  }, [providers]);

  const displayProviders = optimisticProviders ?? sortedProviders;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const providerIds = useMemo(
    () => displayProviders.map((p) => p.id),
    [displayProviders]
  );

  const handleUpdateProvider = async (providerId: string) => {
    const existingProvider = providers.find((p) => p.id === providerId);

    // For YAZIO, we need to carefully merge the user's edits with existing
    // stored credentials. The edit form shows decoded values (username, clientId)
    // but never echoes back the password or clientSecret for security.
    // When the user only fills in Client ID/Secret without re-typing
    // username/password, we must preserve the existing stored values.
    let yazioAppId: string | undefined;
    let yazioAppKey: string | undefined;

    if (
      editData.provider_type === 'yazio' &&
      existingProvider?.provider_type === 'yazio'
    ) {
      // Decode existing stored credentials
      const existingAppId = decodeYazioAppId(existingProvider.app_id);
      const existingAppKey = (() => {
        // We don't have decodeYazioAppKey exposed, so we parse manually
        if (!existingProvider.app_key)
          return { password: '', clientSecret: '' };
        try {
          const parsed = JSON.parse(existingProvider.app_key);
          if (parsed && typeof parsed === 'object') {
            return {
              password:
                typeof parsed.password === 'string' ? parsed.password : '',
              clientSecret:
                typeof parsed.clientSecret === 'string'
                  ? parsed.clientSecret
                  : '',
            };
          }
        } catch {
          /* legacy plain password */
        }
        return { password: existingProvider.app_key, clientSecret: '' };
      })();

      // Merge: use edited value if non-empty, otherwise keep existing
      const mergedUsername = editData.app_id?.trim() || existingAppId.username;
      const mergedClientId =
        editData.yazio_client_id?.trim() || existingAppId.clientId;
      const mergedPassword =
        editData.app_key?.trim() || existingAppKey.password;
      const mergedClientSecret =
        editData.yazio_client_secret?.trim() || existingAppKey.clientSecret;

      yazioAppId = encodeYazioAppId(mergedUsername, mergedClientId);
      yazioAppKey = encodeYazioAppKey(mergedPassword, mergedClientSecret);
    } else if (editData.provider_type === 'yazio') {
      // New provider, or the type was just changed to YAZIO. Use only the
      // entered values — never merge from a non-YAZIO row, or the old
      // provider's credentials would be carried into the new YAZIO provider.
      yazioAppId = encodeYazioAppId(editData.app_id, editData.yazio_client_id);
      yazioAppKey = encodeYazioAppKey(
        editData.app_key,
        editData.yazio_client_secret
      );
    }

    const { app_id, app_key } = resolveProviderCredentialPayload(
      editData,
      yazioAppId,
      yazioAppKey,
      existingProvider?.provider_type
    );
    const providerUpdateData: Partial<ExternalDataProvider> = {
      provider_name: editData.provider_name,
      provider_type: editData.provider_type,
      app_id,
      app_key,
      is_active: editData.is_active,
      base_url:
        editData.provider_type === 'mealie' ||
        editData.provider_type === 'tandoor' ||
        editData.provider_type === 'norish' ||
        editData.provider_type === 'valhalla' ||
        editData.provider_type === 'zeppbridge' ||
        editData.provider_type === 'open_meteo' ||
        editData.provider_type === 'free-exercise-db' ||
        editData.provider_type === 'openfoodfacts' ||
        editData.provider_type === 'coros_mcp' ||
        editData.provider_type === 'dexcom' ||
        editData.provider_type === MCP_SERVER_PROVIDER_TYPE
          ? editData.base_url || null
          : null,
      withings_last_sync_at:
        editData.provider_type === 'withings'
          ? editData.withings_last_sync_at
          : null,
      withings_token_expires:
        editData.provider_type === 'withings'
          ? editData.withings_token_expires
          : null,
      fitbit_last_sync_at:
        editData.provider_type === 'fitbit'
          ? editData.fitbit_last_sync_at
          : null,
      fitbit_token_expires:
        editData.provider_type === 'fitbit'
          ? editData.fitbit_token_expires
          : null,
      oura_last_sync_at:
        editData.provider_type === 'oura' ? editData.oura_last_sync_at : null,
      oura_token_expires:
        editData.provider_type === 'oura' ? editData.oura_token_expires : null,
      huawei_last_sync_at:
        editData.provider_type === 'huawei'
          ? editData.huawei_last_sync_at
          : null,
      huawei_token_expires:
        editData.provider_type === 'huawei'
          ? editData.huawei_token_expires
          : null,
      dexcom_last_sync_at:
        editData.provider_type === 'dexcom'
          ? editData.dexcom_last_sync_at
          : null,
      dexcom_token_expires:
        editData.provider_type === 'dexcom'
          ? editData.dexcom_token_expires
          : null,
      polar_last_sync_at:
        editData.provider_type === 'polar' ? editData.polar_last_sync_at : null,
      polar_token_expires:
        editData.provider_type === 'polar'
          ? editData.polar_token_expires
          : null,
      coros_last_sync_at:
        editData.provider_type === 'coros_mcp'
          ? editData.coros_last_sync_at
          : null,
      coros_token_expires:
        editData.provider_type === 'coros_mcp'
          ? editData.coros_token_expires
          : null,
      strava_last_sync_at:
        editData.provider_type === 'strava'
          ? editData.strava_last_sync_at
          : null,
      strava_token_expires:
        editData.provider_type === 'strava'
          ? editData.strava_token_expires
          : null,
      sync_frequency:
        editData.provider_type === 'withings' ||
        editData.provider_type === 'garmin' ||
        editData.provider_type === 'garmin_personal' ||
        editData.provider_type === 'fitbit' ||
        editData.provider_type === 'oura' ||
        editData.provider_type === 'huawei' ||
        editData.provider_type === 'dexcom' ||
        editData.provider_type === 'googlehealth' ||
        editData.provider_type === 'hevy' ||
        editData.provider_type === 'liftosaur' ||
        editData.provider_type === 'intervals' ||
        editData.provider_type === 'zeppbridge' ||
        editData.provider_type === 'strava' ||
        editData.provider_type === 'polar' ||
        editData.provider_type === 'coros_mcp'
          ? editData.sync_frequency
          : undefined,
    };

    try {
      if (isAdminMode) {
        const globalProviderUpdateData: Partial<CreateGlobalProviderPayload> = {
          provider_name: providerUpdateData.provider_name,
          provider_type: providerUpdateData.provider_type,
          app_id: providerUpdateData.app_id,
          app_key: providerUpdateData.app_key,
          base_url: providerUpdateData.base_url,
          is_active: providerUpdateData.is_active,
          provider_options:
            editData.provider_type === MCP_SERVER_PROVIDER_TYPE
              ? (editData.provider_options ?? undefined)
              : undefined,
        };
        await updateGlobalProvider({
          id: providerId,
          data: globalProviderUpdateData,
        });
      } else {
        const data = await updateExternalProvider({
          id: providerId,
          data: providerUpdateData,
        });

        if (
          data &&
          data.is_active &&
          (data.provider_type === 'openfoodfacts' ||
            data.provider_type === 'nutritionix' ||
            data.provider_type === 'fatsecret' ||
            data.provider_type === 'mealie' ||
            data.provider_type === 'tandoor' ||
            data.provider_type === 'norish' ||
            data.provider_type === 'usda' ||
            data.provider_type === 'yazio')
        ) {
          setDefaultFoodDataProviderId(data.id);
          saveAllPreferences({ defaultFoodDataProviderId: data.id });
        } else if (data && defaultFoodDataProviderId === data.id) {
          setDefaultFoodDataProviderId(null);
          saveAllPreferences({ defaultFoodDataProviderId: null });
        }

        if (data && !data.is_active && defaultBarcodeProviderId === data.id) {
          setDefaultBarcodeProviderId(null);
          saveAllPreferences({ defaultBarcodeProviderId: null });
        }
      }

      setEditData({});
      setEditingProvider(null);
    } catch (error: unknown) {
      console.error('Error updating external data provider:', error);
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    // Prevent reorder while editing for cleaner UX
    if (editingProvider) return;

    const oldIndex = displayProviders.findIndex((p) => p.id === active.id);
    const newIndex = displayProviders.findIndex((p) => p.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;

    const next = arrayMove(displayProviders, oldIndex, newIndex);
    setOptimisticProviders(next); // optimistic

    // Optional persistence if your backend supports sort_order
    try {
      await Promise.all(
        next.map((provider, index) =>
          updateExternalProvider({
            id: provider.id,
            data: { sort_order: index } as Partial<ExternalDataProvider>,
          })
        )
      );
    } catch (error) {
      console.error('Failed to persist provider order:', error);
      setOptimisticProviders(null); // rollback
    }
  };

  const startEditing = (provider: ExternalDataProvider) => {
    const yazioAppId = decodeYazioAppId(provider.app_id);
    setEditingProvider(provider.id);
    setEditData({
      provider_name: provider.provider_name,
      provider_type: provider.provider_type,
      app_id:
        provider.provider_type === 'yazio'
          ? yazioAppId.username
          : provider.app_id || null,
      // Never pre-fill API keys when editing for security/privacy
      app_key: '',
      yazio_client_id:
        provider.provider_type === 'yazio' ? yazioAppId.clientId : '',
      yazio_client_secret: '',
      is_active: provider.is_active,
      base_url: provider.base_url || '',
      last_sync_at: provider.last_sync_at || '',
      sync_frequency: provider.sync_frequency || 'manual',
      garmin_connect_status: provider.garmin_connect_status || 'disconnected',
      garmin_last_status_check: provider.garmin_last_status_check || '',
      garmin_token_expires: provider.garmin_token_expires || '',
      withings_last_sync_at: provider.withings_last_sync_at || '',
      withings_token_expires: provider.withings_token_expires || '',
      fitbit_last_sync_at: provider.fitbit_last_sync_at || '',
      fitbit_token_expires: provider.fitbit_token_expires || '',
      oura_last_sync_at: provider.oura_last_sync_at || '',
      oura_token_expires: provider.oura_token_expires || '',
      huawei_last_sync_at: provider.huawei_last_sync_at || '',
      huawei_token_expires: provider.huawei_token_expires || '',
      dexcom_last_sync_at: provider.dexcom_last_sync_at || '',
      dexcom_token_expires: provider.dexcom_token_expires || '',
      polar_last_sync_at: provider.polar_last_sync_at || '',
      polar_token_expires: provider.polar_token_expires || '',
      coros_last_sync_at: provider.coros_last_sync_at || '',
      coros_token_expires: provider.coros_token_expires || '',
      liftosaur_last_sync_at: provider.liftosaur_last_sync_at || '',
      intervals_last_sync_at: provider.intervals_last_sync_at || '',
      provider_options: provider.provider_options ?? null,
    });
  };

  const cancelEditing = () => {
    setEditingProvider(null);
    setEditData({});
  };

  if (displayProviders.length === 0 && !showAddForm) {
    return (
      <div className="text-center py-8 text-muted-foreground">
        <Database className="h-12 w-12 mx-auto mb-4 opacity-50" />
        <p>
          {t(
            'settings.externalProviderList.noDataProvidersConfiguredYet',
            'No data providers configured yet.'
          )}
        </p>
        <p className="text-sm">
          {t(
            'settings.externalProviderList.addYourFirstDataProvider',
            'Add your first data provider to enable search from external sources.'
          )}
        </p>
      </div>
    );
  }

  if (isAdminMode) {
    return (
      <div className="space-y-4">
        {displayProviders.map((provider) => (
          <div
            key={provider.id}
            className="border rounded-lg p-4 bg-background"
          >
            {editingProvider === provider.id ? (
              <EditProviderForm
                provider={provider}
                editData={editData}
                setEditData={setEditData}
                onSubmit={handleUpdateProvider}
                onCancel={cancelEditing}
                loading={loading}
                isAdminMode={true}
              />
            ) : (
              <ProviderCard
                provider={provider}
                isLoading={loading}
                startEditing={startEditing}
                isAdminMode={true}
              />
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={providerIds}
        strategy={verticalListSortingStrategy}
      >
        <div className="space-y-4">
          {displayProviders.map((provider) => (
            <SortableProviderRow
              key={provider.id}
              id={provider.id}
              disabled={loading || editingProvider !== null}
            >
              {editingProvider === provider.id ? (
                <EditProviderForm
                  provider={provider}
                  editData={editData}
                  setEditData={setEditData}
                  onSubmit={handleUpdateProvider}
                  onCancel={cancelEditing}
                  loading={loading}
                />
              ) : (
                <ProviderCard
                  provider={provider}
                  isLoading={loading}
                  startEditing={startEditing}
                />
              )}
            </SortableProviderRow>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
};

export default ExternalProviderList;
