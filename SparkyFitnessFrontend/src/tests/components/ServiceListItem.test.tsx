import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ServiceListItem } from '@/components/ai/ServiceListItem';
import type { AiServiceSettingsResponse } from '@workspace/shared';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) =>
      typeof fallback === 'string' ? fallback : key,
  }),
}));
jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: jest.fn() }),
}));
jest.mock('@/hooks/AI/useOpenCodeGoModels', () => ({
  useOpenCodeGoModels: () => ({ data: [], isLoading: false }),
}));

const service = {
  id: 'svc-1',
  service_name: 'Local model',
  service_type: 'openai_compatible',
  custom_url: 'http://localhost:1234/v1',
  system_prompt: '',
  model_name: 'my-model',
  is_active: true,
  is_public: true,
  chat_tool_profile: 'full',
  supports_audio_input: true,
  reasoning_effort: 'high',
} as unknown as AiServiceSettingsResponse;

const renderItem = (editData: Record<string, unknown> = {}) =>
  render(
    <ServiceListItem
      service={service}
      isEditing
      editData={editData as never}
      onEditDataChange={jest.fn()}
      onStartEdit={jest.fn()}
      onCancelEdit={jest.fn()}
      onUpdate={jest.fn()}
      onDelete={jest.fn()}
    />
  );

describe('ServiceListItem edit form', () => {
  it('starts from the saved audio-input flag', () => {
    renderItem();
    expect(
      screen.getByRole('switch', { name: /supportsAudioInput$/ })
    ).toBeChecked();
  });

  it('lets an edited value win over the saved one', () => {
    renderItem({ supports_audio_input: false });
    expect(
      screen.getByRole('switch', { name: /supportsAudioInput$/ })
    ).not.toBeChecked();
  });
});
