import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import AIServiceSettings from '@/pages/Settings/AIServiceSettings';
import { renderWithClient } from '../test-utils';
import { UserPreferencesChat } from '@/types/settings';
import { AiServiceSettingsResponse } from '@workspace/shared';

jest.mock('@/components/ai/ChatWriteModeSettings', () => ({
  ChatWriteModeSettings: () => null,
}));
jest.mock('@/components/ai/ChatMcpServerSettings', () => ({
  ChatMcpServerSettings: () => null,
}));

// Mock react-i18next
const translations: Record<string, string> = {
  'settings.aiService.userSettings.title': 'AI Service Settings',
  'settings.aiService.userSettings.note':
    'Manage your personal AI service configurations.',
  'settings.aiService.userSettings.addNewService': 'Add New AI Service',
  'settings.aiService.userSettings.configuredServices': 'Configured Services',
  'settings.aiService.userSettings.availableServices': 'Available Services',
  'settings.aiService.userSettings.activeProvider': 'Active AI provider',
  'settings.aiService.userSettings.active': 'Active',
  'settings.aiService.userSettings.global': 'Global',
  'settings.aiService.userSettings.managedByAdmin': 'Managed by Admin',
  'settings.aiService.userSettings.noServices': 'No AI services configured yet',
  'settings.aiService.userSettings.noServicesDescription':
    'Add a service to get started.',
  'settings.aiService.userSettings.perUserDisabledDescription':
    'User AI service configuration is disabled',
  'settings.aiService.userSettings.fillRequiredFields':
    'Please fill in all required fields',
  'settings.aiService.userSettings.success': 'Success',
  'settings.aiService.userSettings.serviceActivated': 'Service activated',
  'settings.aiService.userSettings.serviceDeactivated': 'Service deactivated',
  'settings.aiService.userSettings.errorOriginalNotFoundStatus':
    'Service not found',
  'settings.aiService.userSettings.error': 'Error',
  'settings.aiService.userSettings.deleteConfirm':
    'Are you sure you want to delete this service?',
  'settings.aiService.userSettings.delete': 'Delete Service',
  'settings.aiService.userSettings.cancel': 'Cancel',
  'settings.aiService.userSettings.saveChanges': 'Save Changes',
  'settings.aiService.userSettings.addService': 'Add Service',
  'settings.aiService.userSettings.successAdding':
    'AI service added successfully',
  'settings.aiService.userSettings.errorAdding': 'Failed to add AI service',
  'settings.aiService.userSettings.successUpdating':
    'AI service updated successfully',
  'settings.aiService.userSettings.errorUpdating':
    'Failed to update AI service',
  'settings.aiService.userSettings.successDeleting':
    'AI service deleted successfully',
  'settings.aiService.userSettings.errorDeleting':
    'Failed to delete AI service',
  'settings.aiService.userSettings.successUpdatingPreferences':
    'Preferences updated successfully',
  'settings.aiService.userSettings.errorUpdatingPreferences':
    'Failed to update preferences',
  'settings.aiService.userSettings.revertConfirm': 'Revert to global settings?',
  'settings.aiService.userSettings.useGlobalSettings': 'Use Global Settings',
  'settings.aiService.userSettings.successReverting':
    'Reverted to global settings',
  'settings.aiService.userSettings.errorReverting':
    'Failed to revert to global settings',
  'settings.aiService.serviceTypes.openai': 'OpenAI',
  'settings.aiService.serviceTypes.openaiCompatible': 'OpenAI Compatible',
  'settings.aiService.serviceTypes.anthropic': 'Anthropic',
  'settings.aiService.serviceTypes.google': 'Google',
  'settings.aiService.serviceTypes.mistral': 'Mistral',
  'settings.aiService.serviceTypes.groq': 'Groq',
  'settings.aiService.serviceTypes.ollama': 'Ollama',
  'settings.aiService.serviceTypes.custom': 'Custom',
  'settings.aiService.userSettings.serviceName': 'Service Name',
  'settings.aiService.userSettings.serviceNamePlaceholder':
    'Enter service name...',
  'settings.aiService.userSettings.serviceType': 'Service Type',
  'settings.aiService.userSettings.apiKey': 'API Key',
  'settings.aiService.userSettings.apiKeyOptional': 'API Key (Optional)',
  'settings.aiService.userSettings.customUrl': 'Custom URL',
  'settings.aiService.userSettings.useCustomModel': 'Use Custom Model Name',
  'settings.aiService.userSettings.model': 'Model',
  'settings.aiService.userSettings.customModelName': 'Custom Model Name',
  'settings.aiService.userSettings.supportsAudioInput':
    'Show this configuration in the Voice list',
  'settings.aiService.userSettings.supportsAudioInputDescription':
    'The selected model accepts audio files.',
  'settings.aiService.userSettings.audioInputProviderUnsupported':
    'Voice transcription is not supported for this provider type yet.',
  'settings.aiService.userSettings.systemPrompt': 'System Prompt',
  'settings.aiService.userSettings.activeService': 'Active Service',
  'settings.aiService.userSettings.setAsActive': 'Set as Active Service',
  'settings.aiService.userSettings.chatToolProfile': 'Chat Tool Set',
  'settings.aiService.userSettings.chatToolProfileFull': 'Full (all tools)',
  'settings.aiService.userSettings.chatToolProfileCore':
    'Core (faster, fewer tools)',
  'settings.aiService.userSettings.chatToolProfileDescription':
    'Core trims the chatbot to logging essentials.',
  'settings.aiService.userSettings.chatPreferences': 'Chat Preferences',
  'settings.aiService.userSettings.autoClearHistory': 'Auto Clear Chat History',
  'settings.aiService.userSettings.neverClear': 'Never',
  'settings.aiService.userSettings.clearEachSession':
    'Clear after each session',
  'settings.aiService.userSettings.clearAfter7Days': 'Clear after 7 days',
  'settings.aiService.userSettings.clearAllHistory': 'Clear all history',
  'settings.aiService.userSettings.autoClearHistoryDescription':
    'Automatically delete chat history after a set period.',
  'settings.aiService.userSettings.saveChatPreferences':
    'Save Chat Preferences',
  'settings.aiService.userSettings.perUserDisabled':
    'User configuration disabled',
  'settings.aiService.userSettings.usingGlobalSetting': 'Using global setting:',
  'settings.aiService.userSettings.overrideGlobalSettings':
    'Override Global Settings',
  'settings.aiService.userSettings.overrideDescription':
    'You are using your personal AI settings.',
  'settings.aiService.userSettings.globalDescription':
    'You are using the default global AI settings.',
};

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, defaultValueOrOpts?: string | Record<string, unknown>) => {
      if (typeof defaultValueOrOpts === 'string') return defaultValueOrOpts;
      if (
        defaultValueOrOpts &&
        typeof defaultValueOrOpts === 'object' &&
        'defaultValue' in defaultValueOrOpts
      ) {
        return defaultValueOrOpts['defaultValue'] as string;
      }
      return translations[key] || key;
    },
  }),
}));

// Mock toast
const mockToast = jest.fn();
jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
  toast: (...args: unknown[]) => mockToast(...args),
}));

// Mock useAuth
const mockUser = { id: 'user1', email: 'test@example.com', isDemo: false };
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

// Mock services
const mockGetAIServices = jest.fn();
const mockGetPreferences = jest.fn();
const mockAddAIService = jest.fn();
const mockUpdateAIService = jest.fn();
const mockDeleteAIService = jest.fn();
const mockUpdateUserPreferences = jest.fn();
const mockGetActiveAiServiceSetting = jest.fn();
const mockIsUserAiConfigAllowed = jest.fn();

jest.mock('@/api/Settings/aiServiceSettingsService', () => ({
  getAIServices: (...args: unknown[]) => mockGetAIServices(...args),
  getPreferences: (...args: unknown[]) => mockGetPreferences(...args),
  addAIService: (...args: unknown[]) => mockAddAIService(...args),
  updateAIService: (...args: unknown[]) => mockUpdateAIService(...args),
  deleteAIService: (...args: unknown[]) => mockDeleteAIService(...args),
  updateUserPreferences: (...args: unknown[]) =>
    mockUpdateUserPreferences(...args),
  getActiveAiServiceSetting: (...args: unknown[]) =>
    mockGetActiveAiServiceSetting(...args),
}));

jest.mock('@/api/Admin/globalSettingsService', () => ({
  globalSettingsService: {
    isUserAiConfigAllowed: (...args: unknown[]) =>
      mockIsUserAiConfigAllowed(...args),
  },
}));

// UserChatPreferences (rendered by AIServiceSettings) now reads
// `aiAssistedConversions` from PreferencesContext. Stub the hook so the test
// suite doesn't need a real PreferencesProvider.
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    aiAssistedConversions: true,
    setAiAssistedConversions: jest.fn(),
    saveAllPreferences: jest.fn(async () => undefined),
  }),
}));

// UserChatPreferences also renders pure-local chat display toggles that read
// from ChatbotVisibilityContext. Stub the hook so the suite doesn't need a real
// ChatbotVisibilityProvider.
jest.mock('@/contexts/ChatbotVisibilityContext', () => ({
  useChatbotVisibility: () => ({
    showTokenStats: false,
    setShowTokenStats: jest.fn(),
    showMessageTimestamps: true,
    setShowMessageTimestamps: jest.fn(),
  }),
}));

// Mock window.confirm
const mockConfirm = jest.fn();
window.confirm = mockConfirm;

const mockUserServices: AiServiceSettingsResponse[] = [
  {
    id: 'user-service1',
    user_id: 'user1',
    service_name: 'My OpenAI',
    service_type: 'openai',
    custom_url: null,
    is_active: true,
    system_prompt: 'Custom prompt',
    model_name: 'gpt-4o',
    is_public: false,
    source: 'user',
  },
];

const mockPreferences: UserPreferencesChat = {
  auto_clear_history: '7days',
};

describe('AIServiceSettings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsUserAiConfigAllowed.mockResolvedValue(true);
    mockGetAIServices.mockResolvedValue(mockUserServices);
    mockGetPreferences.mockResolvedValue(mockPreferences);
    // Resolve to null so the AI-assisted-conversions row (gated on an active
    // service) stays hidden by default, keeping switch counts predictable.
    mockGetActiveAiServiceSetting.mockResolvedValue(null);
  });

  it('renders the component', async () => {
    renderWithClient(<AIServiceSettings />);
    expect(await screen.findByText(/AI Service Settings/i)).toBeInTheDocument();
  });

  it('loads user AI services on mount', async () => {
    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      expect(mockGetAIServices).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(screen.getByText('My OpenAI')).toBeInTheDocument();
    });
  });

  it('loads user preferences on mount', async () => {
    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      expect(mockGetPreferences).toHaveBeenCalled();
    });
  });

  it('checks if user AI config is allowed', async () => {
    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      expect(mockIsUserAiConfigAllowed).toHaveBeenCalled();
    });
  });

  it('shows disabled message when user AI config is not allowed', async () => {
    mockIsUserAiConfigAllowed.mockResolvedValue(false);

    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      expect(
        screen.getByText(/User AI service configuration is disabled/i)
      ).toBeInTheDocument();
    });
  });

  it('hides add service button when user config is disabled', async () => {
    mockIsUserAiConfigAllowed.mockResolvedValue(false);

    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      const addButton = screen.queryByText(/Add New AI Service/i);
      expect(addButton).not.toBeInTheDocument();
    });
  });

  it('shows add form when add button is clicked', async () => {
    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      expect(screen.getByText(/Add New AI Service/i)).toBeInTheDocument();
    });

    const addButton = screen.getByText(/Add New AI Service/i);
    fireEvent.click(addButton);

    await waitFor(() => {
      expect(screen.getByLabelText('Service Name')).toBeInTheDocument();
    });
  });

  it('validates required fields when adding service', async () => {
    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      const addButton = screen.getByText(/Add New AI Service/i);
      fireEvent.click(addButton);
    });

    await waitFor(() => {
      const submitButton = screen.getByRole('button', { name: 'Add Service' });
      fireEvent.click(submitButton);
    });

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Error',
          description: 'Please fill in all required fields',
          variant: 'destructive',
        })
      );
    });
  });

  it('creates a new user AI service with valid data', async () => {
    const newService = {
      ...mockUserServices[0],
      service_name: 'New User Service',
    };
    mockAddAIService.mockResolvedValue(newService);

    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      const addButton = screen.getByRole('button', {
        name: 'Add New AI Service',
      });
      fireEvent.click(addButton);
    });

    await waitFor(() => {
      const serviceNameInput = screen.getByLabelText('Service Name');
      fireEvent.change(serviceNameInput, {
        target: { value: 'New User Service' },
      });

      const apiKeyInput = screen.getByLabelText(/API Key/i);
      fireEvent.change(apiKeyInput, {
        target: { value: 'sk-user-key' },
      });

      const submitButton = screen.getByRole('button', { name: 'Add Service' });
      fireEvent.click(submitButton);
    });

    await waitFor(() => {
      expect(mockAddAIService).toHaveBeenCalledWith(
        expect.objectContaining({
          service_name: 'New User Service',
          api_key: 'sk-user-key',
        })
      );
    });

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Success',
        })
      );
    });
  });

  it('allows adding ollama service without API key', async () => {
    const newService = {
      id: 'ollama-user-service',
      service_name: 'User Ollama',
      service_type: 'ollama',
      custom_url: 'http://localhost:11434',
      is_active: false,
    };
    mockAddAIService.mockResolvedValue(newService);

    renderWithClient(<AIServiceSettings />);

    const addButton = await screen.findByRole('button', {
      name: 'Add New AI Service',
    });
    fireEvent.click(addButton);

    const serviceNameInput = await screen.findByLabelText('Service Name');
    fireEvent.change(serviceNameInput, {
      target: { value: 'User Ollama' },
    });

    // Select 'ollama' from dropdown
    const serviceTypeTrigger = screen.getByLabelText('Service Type', {
      selector: 'button',
    });
    fireEvent.click(serviceTypeTrigger);

    const ollamaOption = await screen.findByRole('option', { name: /ollama/i });
    fireEvent.click(ollamaOption);

    // Check if state updated by verifying Custom URL appears
    await waitFor(() => {
      expect(screen.getByLabelText('Custom URL')).toBeInTheDocument();
    });

    // API key should be optional for ollama
    // API key should be optional for ollama
    // Check for API Key label with Optional text
    await waitFor(() => {
      const labels = screen.getAllByText(/API Key/i);
      const optionalLabel = labels.find((l) =>
        l.textContent?.includes('Optional')
      );
      expect(optionalLabel).toBeInTheDocument();
    });
  });

  it('shows the chat tool set selector only for Ollama services', async () => {
    renderWithClient(<AIServiceSettings />);

    const addButton = await screen.findByRole('button', {
      name: 'Add New AI Service',
    });
    fireEvent.click(addButton);

    // Default service type is OpenAI — the tool-set selector stays hidden.
    expect(screen.queryByLabelText('Chat Tool Set')).not.toBeInTheDocument();

    // Switch to Ollama.
    const serviceTypeTrigger = screen.getByLabelText('Service Type', {
      selector: 'button',
    });
    fireEvent.click(serviceTypeTrigger);
    const ollamaOption = await screen.findByRole('option', { name: /ollama/i });
    fireEvent.click(ollamaOption);

    // Now the Ollama-only selector appears.
    await waitFor(() => {
      expect(
        screen.getByLabelText('Chat Tool Set', { selector: 'button' })
      ).toBeInTheDocument();
    });
  });

  it('updates a user service', async () => {
    const updatedService = {
      ...mockUserServices[0],
      service_name: 'Updated My OpenAI',
    };
    mockUpdateAIService.mockResolvedValue(updatedService);

    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      expect(screen.getByText('My OpenAI')).toBeInTheDocument();
    });

    // Find the edit button inside the card using accessible label
    const editButton = await screen.findByRole('button', {
      name: 'Edit Service',
    });
    fireEvent.click(editButton);

    const serviceNameInput = await screen.findByLabelText('Service Name');
    fireEvent.change(serviceNameInput, {
      target: { value: 'Updated My OpenAI' },
    });

    const saveButton = screen.getByRole('button', { name: 'Save Changes' });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(mockUpdateAIService).toHaveBeenCalledWith(
        'user-service1',
        expect.objectContaining({
          service_name: 'Updated My OpenAI',
        })
      );
    });
  });

  it('keeps the voice-list toggle controlled while editing', async () => {
    renderWithClient(<AIServiceSettings />);

    const editButton = await screen.findByRole('button', {
      name: 'Edit Service',
    });
    fireEvent.click(editButton);

    const voiceToggle = await screen.findByRole('switch', {
      name: 'Show this configuration in the Voice list',
    });
    expect(voiceToggle).not.toBeChecked();

    fireEvent.click(voiceToggle);
    expect(voiceToggle).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => {
      expect(mockUpdateAIService).toHaveBeenCalledWith(
        'user-service1',
        expect.objectContaining({ supports_audio_input: true })
      );
    });
  });

  it('shows the stored audio-input flag when editing a service', async () => {
    mockGetAIServices.mockResolvedValue([
      {
        ...mockUserServices[0],
        service_type: 'openai_compatible',
        supports_audio_input: true,
      },
    ]);
    renderWithClient(<AIServiceSettings />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit Service' })
    );

    const voiceToggle = await screen.findByRole('switch', {
      name: 'Show this configuration in the Voice list',
    });
    expect(voiceToggle).toBeChecked();
  });

  it('deletes a user service with confirmation', async () => {
    mockDeleteAIService.mockResolvedValue(true);

    renderWithClient(<AIServiceSettings />);

    const serviceName = await screen.findByText('My OpenAI');
    expect(serviceName).toBeInTheDocument();

    // Find the delete button on the card
    const deleteButton = await screen.findByRole('button', {
      name: 'Delete Service',
    });
    fireEvent.click(deleteButton);

    // Wait for dialog to open
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toBeInTheDocument();

    // Find confirm button inside dialog (also named 'Delete Service')
    const confirmButton = within(dialog).getByRole('button', {
      name: 'Delete Service',
    });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(mockDeleteAIService).toHaveBeenCalledWith('user-service1');
    });
  });

  it('updates user preferences', async () => {
    const updatedPreferences = {
      auto_clear_history: '30days',
    };
    mockUpdateUserPreferences.mockResolvedValue(updatedPreferences);

    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      expect(
        screen.getByLabelText(/Auto Clear Chat History/i)
      ).toBeInTheDocument();
    });

    const autoClearTrigger = screen.getByLabelText(/Auto Clear Chat History/i);
    fireEvent.pointerDown(autoClearTrigger);

    const option = await screen.findByRole('option', {
      name: /Clear after 7 days/i,
    });
    fireEvent.click(option);

    const saveButton = screen.getByRole('button', {
      name: /Save Chat Preferences/i,
    });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(mockUpdateUserPreferences).toHaveBeenCalledWith(
        expect.objectContaining({
          auto_clear_history: '7days',
        })
      );
    });
  });

  it('handles error when loading services fails', async () => {
    const error = new Error('Failed to load services');
    mockGetAIServices.mockRejectedValue(error);

    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Error',
          variant: 'destructive',
        })
      );
    });
  });

  it('handles error when creating service fails', async () => {
    const error = new Error('Failed to create service');
    mockAddAIService.mockRejectedValue(error);

    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      const addButton = screen.getByText(/Add New AI Service/i);
      fireEvent.click(addButton);
    });

    await waitFor(() => {
      const serviceNameInput = screen.getByLabelText('Service Name');
      fireEvent.change(serviceNameInput, {
        target: { value: 'Test Service' },
      });

      const apiKeyInput = screen.getByLabelText(/API Key/i);
      fireEvent.change(apiKeyInput, {
        target: { value: 'sk-test' },
      });

      const submitButton = screen.getByRole('button', { name: 'Add Service' });
      fireEvent.click(submitButton);
    });

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Error',
          variant: 'destructive',
        })
      );
    });
  });

  it('shows empty state when no user services exist', async () => {
    mockGetAIServices.mockResolvedValue([]);

    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      expect(
        screen.getByText(/No AI services configured yet/i)
      ).toBeInTheDocument();
    });
  });

  it('displays service information correctly', async () => {
    renderWithClient(<AIServiceSettings />);

    const serviceName = await screen.findByText('My OpenAI');
    expect(serviceName).toBeInTheDocument();

    // There might be multiple elements with "OpenAI"
    const openAIElements = screen.getAllByText(/OpenAI/i);
    expect(openAIElements.length).toBeGreaterThan(0);

    const gpt4oElements = screen.getAllByText(/gpt-4o/i);
    expect(gpt4oElements.length).toBeGreaterThan(0);
  });

  it('shows custom model input when toggle is enabled', async () => {
    renderWithClient(<AIServiceSettings />);

    const addButton = await screen.findByRole('button', {
      name: 'Add New AI Service',
    });
    fireEvent.click(addButton);

    await waitFor(() => {
      const customModelToggle = screen.getByLabelText('Use Custom Model Name');
      fireEvent.click(customModelToggle);
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Custom Model Name')).toBeInTheDocument();
    });
  });

  it('displays system prompt when present', async () => {
    renderWithClient(<AIServiceSettings />);

    await waitFor(() => {
      expect(screen.getByText('Custom prompt')).toBeInTheDocument();
    });
  });

  it('toggle sends full service payload so model_name and other fields are not overwritten', async () => {
    const serviceWithCustomModel: AiServiceSettingsResponse = {
      id: 'user-service2',
      user_id: 'user1',
      service_name: 'My Custom Service',
      service_type: 'openai',
      custom_url: 'https://my-proxy.example.com',
      is_active: true,
      system_prompt: 'Be concise.',
      model_name: 'my-fine-tuned-model',
      is_public: false,
      source: 'user',
    };
    mockGetAIServices.mockResolvedValue([serviceWithCustomModel]);
    mockUpdateAIService.mockResolvedValue({
      ...serviceWithCustomModel,
      is_active: false,
    });

    renderWithClient(<AIServiceSettings />);

    await screen.findByText('My Custom Service');

    // Service active switches have no id; exclude the named preference toggles.
    const switches = await screen.findAllByRole('switch');
    const toggleSwitch = switches.find((s) => !s.id)!;
    fireEvent.click(toggleSwitch);

    await waitFor(() => {
      expect(mockUpdateAIService).toHaveBeenCalledWith(
        'user-service2',
        expect.objectContaining({
          is_active: false,
          model_name: 'my-fine-tuned-model',
          custom_url: 'https://my-proxy.example.com',
          system_prompt: 'Be concise.',
        })
      );
    });
  });

  it('renders an independent ON switch for each enabled owned service', async () => {
    // Two enabled services. The old single-select override rendered every
    // non-selected switch as OFF; now each switch reflects its own is_active,
    // so both stay ON even though only one is the active provider.
    const twoServices: AiServiceSettingsResponse[] = [
      {
        id: 'svc-a',
        user_id: 'user1',
        service_name: 'Service A',
        service_type: 'openai',
        custom_url: null,
        is_active: true,
        system_prompt: null,
        model_name: 'gpt-4o',
        is_public: false,
        source: 'user',
      },
      {
        id: 'svc-b',
        user_id: 'user1',
        service_name: 'Service B',
        service_type: 'anthropic',
        custom_url: null,
        is_active: true,
        system_prompt: null,
        model_name: 'claude-3',
        is_public: false,
        source: 'user',
      },
    ];
    mockGetAIServices.mockResolvedValue(twoServices);
    mockGetPreferences.mockResolvedValue({
      auto_clear_history: '7days',
      active_ai_service_id: 'svc-a',
    });

    renderWithClient(<AIServiceSettings />);

    // Target the list-item headings; the service name also renders in the
    // active-provider Select trigger (the selected value).
    await screen.findByRole('heading', { name: 'Service A' });
    await screen.findByRole('heading', { name: 'Service B' });

    // Assert only the unnamed per-service active switches.
    const switches = screen
      .getAllByRole('switch')
      .filter((toggle) => !toggle.id);
    expect(switches).toHaveLength(2);
    switches.forEach((toggle) => expect(toggle).toBeChecked());
  });

  it('writes active_ai_service_id when a provider is chosen in the active-provider dropdown', async () => {
    const twoServices: AiServiceSettingsResponse[] = [
      {
        id: 'svc-a',
        user_id: 'user1',
        service_name: 'Service A',
        service_type: 'openai',
        custom_url: null,
        is_active: true,
        system_prompt: null,
        model_name: 'gpt-4o',
        is_public: false,
        source: 'user',
      },
      {
        id: 'svc-b',
        user_id: 'user1',
        service_name: 'Service B',
        service_type: 'anthropic',
        custom_url: null,
        is_active: true,
        system_prompt: null,
        model_name: 'claude-3',
        is_public: false,
        source: 'user',
      },
    ];
    mockGetAIServices.mockResolvedValue(twoServices);
    mockGetPreferences.mockResolvedValue({
      auto_clear_history: '7days',
      active_ai_service_id: 'svc-a',
    });
    mockUpdateUserPreferences.mockResolvedValue({});

    renderWithClient(<AIServiceSettings />);

    const trigger = await screen.findByLabelText('Chat configuration');
    fireEvent.pointerDown(trigger);

    const option = await screen.findByRole('option', {
      name: 'Service B — claude-3',
    });
    fireEvent.click(option);

    await waitFor(() => {
      expect(mockUpdateUserPreferences).toHaveBeenCalledWith(
        expect.objectContaining({ active_ai_service_id: 'svc-b' })
      );
    });
  });

  it('lists only audio-capable configurations supported by the voice route', async () => {
    const services: AiServiceSettingsResponse[] = [
      {
        id: 'gemini-audio',
        user_id: 'user1',
        service_name: 'Gemini Audio',
        service_type: 'google',
        custom_url: null,
        is_active: true,
        system_prompt: null,
        model_name: 'gemini-2.5-flash',
        is_public: false,
        supports_audio_input: true,
      },
      {
        id: 'openrouter-audio-flag',
        user_id: 'user1',
        service_name: 'OpenRouter Text',
        service_type: 'openrouter',
        custom_url: null,
        is_active: true,
        system_prompt: null,
        model_name: 'deepseek/deepseek-chat',
        is_public: false,
        supports_audio_input: true,
      },
      {
        id: 'openai-text-only',
        user_id: 'user1',
        service_name: 'OpenAI Text',
        service_type: 'openai',
        custom_url: null,
        is_active: true,
        system_prompt: null,
        model_name: 'gpt-4o-mini',
        is_public: false,
        supports_audio_input: false,
      },
    ];
    mockGetAIServices.mockResolvedValue(services);
    mockGetPreferences.mockResolvedValue({
      auto_clear_history: '7days',
      active_ai_service_id: 'gemini-audio',
    });

    renderWithClient(<AIServiceSettings />);

    const recognition = await screen.findByLabelText('Recognition');
    await waitFor(() => expect(recognition).not.toBeDisabled());
    fireEvent.pointerDown(recognition);
    fireEvent.click(
      await screen.findByRole('option', { name: 'AI transcription' })
    );
    const trigger = await screen.findByLabelText('Voice model');
    fireEvent.pointerDown(trigger);

    expect(
      await screen.findByRole('option', {
        name: 'Gemini Audio — gemini-2.5-flash (Used for chat)',
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: /OpenRouter Text/ })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: /OpenAI Text/ })
    ).not.toBeInTheDocument();
  });

  it('shows the Active badge on a global service only when it is the selected provider', async () => {
    // Both globals are is_active (enabled/available); only the one the user has
    // selected should show the green "Active" badge.
    const globals: AiServiceSettingsResponse[] = [
      {
        id: 'global-1',
        user_id: 'admin',
        service_name: 'Global One',
        service_type: 'openai',
        custom_url: null,
        is_active: true,
        system_prompt: null,
        model_name: 'gpt-4o',
        is_public: true,
        source: 'global',
      },
      {
        id: 'global-2',
        user_id: 'admin',
        service_name: 'Global Two',
        service_type: 'anthropic',
        custom_url: null,
        is_active: true,
        system_prompt: null,
        model_name: 'claude-3',
        is_public: true,
        source: 'global',
      },
    ];
    mockGetAIServices.mockResolvedValue(globals);
    mockGetPreferences.mockResolvedValue({
      auto_clear_history: '7days',
      active_ai_service_id: 'global-1',
    });

    renderWithClient(<AIServiceSettings />);

    // Target the list-item headings; the selected name also renders in the
    // active-provider Select trigger.
    await screen.findByRole('heading', { name: 'Global One' });
    await screen.findByRole('heading', { name: 'Global Two' });

    // getByText asserts a single badge exists (Global Two, also is_active, must
    // not render one); it lives inside the selected Global One card.
    const badge = screen.getByText('Active');
    const activeCard = badge.closest('div.border');
    expect(activeCard).not.toBeNull();
    expect(
      within(activeCard as HTMLElement).getByText('Global One')
    ).toBeInTheDocument();
  });
});
