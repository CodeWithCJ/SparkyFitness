import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Edit, Trash2, Globe } from 'lucide-react';
import { getServiceTypes } from '@/utils/aiServiceUtils';
import { ServiceForm } from './ServiceForm';
import { AiServiceSettingsResponse } from '@workspace/shared';
import { UpdateAiServiceSettingsFormInput } from '@/schemas/form/AiServiceSettings.form.zod';
import type { TestConnectionStatus } from '@/hooks/AI/useTestAIServiceConnection';

interface UserServiceListItemProps {
  service: AiServiceSettingsResponse;
  isEditing: boolean;
  editData: UpdateAiServiceSettingsFormInput;
  onEditDataChange: (data: UpdateAiServiceSettingsFormInput) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onUpdate: () => void;
  onDelete: () => void;
  onToggleActive: (isActive: boolean) => void;
  loading?: boolean;
  isUserConfigAllowed: boolean;
  isOwner: boolean;
  isActiveProvider: boolean;
  // Forwarded to ServiceForm; this component only passes them through and never
  // calls the test hook itself (query hooks aren't allowed inside components).
  onTestConnection?: (selectedModel: string) => void;
  testing?: boolean;
  testStatus?: TestConnectionStatus;
}

export const UserServiceListItem = ({
  service,
  isEditing,
  editData,
  onEditDataChange,
  onStartEdit,
  onCancelEdit,
  onUpdate,
  onDelete,
  onToggleActive,
  loading = false,
  isUserConfigAllowed,
  isOwner,
  isActiveProvider,
  onTestConnection,
  testing = false,
  testStatus = null,
}: UserServiceListItemProps) => {
  const { t } = useTranslation();
  const serviceTypes = getServiceTypes(t);
  const serviceTypeLabel =
    serviceTypes.find((t) => t.value === service.service_type)?.label ||
    service.service_type;

  if (isEditing) {
    const formData: UpdateAiServiceSettingsFormInput = {
      id: service.id,
      service_name: editData.service_name || service.service_name,
      service_type: editData.service_type || service.service_type,
      api_key: editData.api_key || '',
      custom_url: editData.custom_url || service.custom_url || '',
      system_prompt: editData.system_prompt || service.system_prompt || '',
      is_active:
        editData.is_active !== undefined
          ? editData.is_active
          : service.is_active,
      model_name: editData.model_name ?? service.model_name ?? '',
      showCustomModelInput: editData.showCustomModelInput ?? false,
      custom_model_name: editData.custom_model_name ?? service.model_name ?? '',
      chat_tool_profile:
        editData.chat_tool_profile ?? service.chat_tool_profile ?? 'full',
      supports_audio_input:
        editData.supports_audio_input ?? service.supports_audio_input ?? false,
      request_timeout_seconds:
        editData.request_timeout_seconds !== undefined
          ? editData.request_timeout_seconds
          : (service.request_timeout_seconds ?? null),
    };

    return (
      <div className="border rounded-lg p-4">
        <ServiceForm
          formData={formData}
          onFormDataChange={(data) => {
            onEditDataChange(data);
          }}
          onSubmit={onUpdate}
          onCancel={onCancelEdit}
          loading={loading}
          isEdit={true}
          translationPrefix="settings.aiService.userSettings"
          onTestConnection={onTestConnection}
          testing={testing}
          testStatus={testStatus}
        />
      </div>
    );
  }

  return (
    <div className="border rounded-lg p-4">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="font-medium">{service.service_name}</h4>

              {/* Admin-managed global setting */}
              {service.is_public && (
                <span className="px-2 py-1 bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 rounded-full text-xs flex items-center gap-1">
                  <Globe className="h-3 w-3" />
                  {t('settings.aiService.userSettings.global')}
                </span>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              {serviceTypeLabel}
              {service.model_name && <span>{` - ${service.model_name}`}</span>}
              {service.custom_url && <span>{` - ${service.custom_url}`}</span>}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {/* Active toggle — owner only, non-admin services */}
            {isOwner && !service.is_public && isUserConfigAllowed && (
              <Switch
                checked={service.is_active}
                onCheckedChange={onToggleActive}
                disabled={loading}
              />
            )}

            {/* Admin global: show active badge when it's the selected provider */}
            {service.is_public && isActiveProvider && (
              <span className="px-2 py-1 bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200 rounded-full text-xs">
                {t('settings.aiService.userSettings.active')}
              </span>
            )}

            {/* Edit/Delete — owner only, non-admin */}
            {!service.is_public && isUserConfigAllowed && isOwner && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onStartEdit}
                  aria-label={t(
                    'ai.userServiceListItem.editService',
                    'Edit Service'
                  )}
                >
                  <Edit className="h-4 w-4" />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onDelete}
                  disabled={loading}
                  aria-label={t(
                    'ai.userServiceListItem.deleteService',
                    'Delete Service'
                  )}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </>
            )}

            {/* Admin-managed label */}
            {service.is_public && (
              <span className="text-xs text-muted-foreground">
                {t('settings.aiService.userSettings.managedByAdmin')}
              </span>
            )}
          </div>
        </div>

        {service.system_prompt && (
          <div>
            <Label className="text-xs">
              {t('settings.aiService.userSettings.systemPrompt')}:
            </Label>
            <p className="text-sm text-muted-foreground mt-1 p-2 bg-muted rounded">
              {service.system_prompt}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
