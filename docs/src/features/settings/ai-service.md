# AI Service

![The AI Service section](/screenshots/settings/ai-service.png)

The provider that answers Sparky chat, reads a food photo and writes the voice transcript. Add one here first; every AI feature uses it.

## Add a provider

1. Open **Settings → Developer & Integrations → AI Service**.
2. Press **Add New AI Service**.
3. Pick the type, such as OpenAI or a local model, then paste the key and the model name.
4. Press **Save**.

The provider then appears in the list, marked as the one the chat uses.

## The cards above the list

| Card | What it does |
| --- | --- |
| When Sparky wants to change your data | **Always allow**, **Ask before replacing or deleting** (default), **Ask before every change** or **Read only**. See [When Sparky asks first](/features/ai-assistant#when-sparky-asks-first) |
| Outside tools | An admin-added service. `Let Sparky use <name>` sends it parts of your chat and reads the reply. Each is off until you turn it on, and the card is absent when none exist |
| Voice input | **Recognition** is **System (default)** or **AI transcription**. **Voice model** picks the model for transcription |
| AI Assisted Unit Conversions | Converts a cross-category unit, such as cup to g, with AI inside the unit picker. Shown only when a provider is enabled |
| Show token usage | Prints the token count under each message in chat |
| Show message timestamps | Prints the date and time on each chat and coach message. On by default |

**Auto Clear Chat History** sets how long the chat keeps its context: **Never clear**, **Clear each session**, **Clear after 7 days** or **Clear all history**. **Save Chat Preferences** writes it.

## The global provider

If your administrator set one provider for everyone, a blue banner reads `Using Global Setting: <name>`. **Override Global Settings** copies it into a provider of your own. The copy carries no API key, and a type that needs one stops chat with **API key missing for selected AI service.** until you press **Edit Service** and add the key. Where the copy lands depends on the chat selection: if a provider is already selected, the copy waits in the provider list until you pick it; if nothing is selected yet, saving the copy selects it, so add the key first. **Use Global Settings** deletes every provider you added, not only that copy, after one confirmation.

When the administrator turned per-user providers off, an amber banner says **Per-user AI configuration is disabled** and the add button is gone. You then use the global provider only.

## Add a provider

Press **Add New AI Service** and fill the form.

| Field | What it does |
| --- | --- |
| Service Name | A label of your choice, such as `My OpenAI Service` |
| Service Type | See the list below. It sets the models and the fields that follow |
| API Key | The key from the provider. **API Key (Optional)** for Ollama. On edit, leave it blank to keep the saved key |
| Custom URL | For **OpenAI Compatible**, **Ollama** and **Custom** only |
| Model | **Select a model**, or tick **Use Custom Model Name** and type one |
| Reasoning effort | OpenAI models that support it: **Low**, **Medium (recommended)**, **High**, **Extra high**, **Maximum** |
| Chat Tool Set | Self-hosted types only: **Full (all tools)** or **Core (faster, fewer tools)** |
| Show this configuration in the Voice list | Tick only if the model accepts audio files |
| Request timeout (seconds) | 30 to 1800. Empty means the default: 90 seconds, or 5 minutes for a service on your own URL |
| System Prompt (Additional Instructions) | Extra instructions added to every chat |
| Enable configuration | The provider is on and can be picked for chat |

**Add Service** saves it. **Cancel** closes the form, and **Test Connection** sends one live request and answers **Success** or **Failure** with the provider's message.

The service types are **OpenAI**, **OpenAI Compatible**, **Anthropic**, **Google Gemini**, **Mistral AI**, **Groq**, **Ollama**, **OpenRouter**, **xAI (Grok)**, **Perplexity AI**, **Meta**, **OpenCode Go** and **Custom**.

## Configured Services

Each provider is a row with **Edit Service** and **Delete Service**. Two selects sit above them:

- **Chat configuration** picks the provider Sparky chat uses.
- **Vision configuration** picks the provider that reads a food photo. **Same as Chat configuration** is the default.
- **Voice model**, in the Voice input card, picks the provider for transcripts.

A note under the heading warns that not every model has been tested with every feature. Test your provider after you add it.

If it does not work, the chat answers with an error: check the key, check that the model name exists, and look for **Invalid key length**, which means the server's encryption key is not 64 hex characters.

Next step: [AI Nutrition Assistant](/features/ai-assistant) to put the provider to work.
