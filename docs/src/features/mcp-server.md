# AI Assistant & MCP Server

![The Developer Resources section](/screenshots/settings/developer-resources.png)

SparkyFitness includes a **Model Context Protocol (MCP)** server. This allows you to connect advanced AI assistants (like Claude Desktop, Cursor, or custom AI clients) directly to your personal health data securely.

When you enable the MCP Server, your AI assistant transforms into a **Personal Health Intelligence** layer that can read your health logs, track your progress, and provide hyper-personalized coaching based on your actual data.

This page is about apps using SparkyFitness's tools. For the other direction, SparkyFitness's own chat using another MCP server's tools, see [Tools from an outside MCP server](/features/ai-assistant#tools-from-an-outside-mcp-server).

---

## 🛠 Available Tools & Capabilities

The AI assistant can perform the following actions across different health domains. All tools automatically respect your **Unit Preferences** (e.g., converting lbs to kg or kcal to kJ).

Some duplicate tools were merged, for example `sparky_get_dashboard` into `sparky_get_day_status`. Calls to the old names keep working for one release. If your client only allows named tools, reload its tool list and allow the new ones.

### 🥗 Nutrition & Food

Track your diet, manage meals, and analyze your nutritional intake.

| Feature                | Tool Action                         | Example Prompt                                                                  |
| :--------------------- | :---------------------------------- | :------------------------------------------------------------------------------ |
| **Log Food**           | `log_food`                          | "I had a 250g steak and a salad."                                               |
| **Quick Add**          | `log_external_food` / `create_food` | "Quick add my restaurant tasting menu, ~1200 kcal — don't save it to my foods." |
| **Meal Templates**     | `log_meal`                          | "Log my 'Standard Breakfast' for today."                                        |
| **Water Tracking**     | `log_water`                         | "I drank 500ml of water."                                                       |
| **Daily Diary**        | `sparky_get_food_diary`             | "What have I eaten today?"                                                      |
| **Copy Entries**       | `copy_from_yesterday`               | "Copy my breakfast from yesterday to today."                                    |
| **Nutrition Analysis** | `sparky_get_nutrition_summary`      | "Give me a breakdown of my macros for the last 7 days."                         |
| **Active Caffeine**    | `sparky_get_caffeine_kinetics`      | "How much caffeine is still active, and how much is left at bedtime?"           |
| **Blood Alcohol**      | `sparky_get_blood_alcohol`          | "What is my estimated blood alcohol curve for today?"                           |

::: warning
**Blood Alcohol** returns a rough [estimate](/features/diary/blood-alcohol) from your logged drinks and profile, never a measurement. It can be off by 20% or more and must never be used to judge whether you are fit to drive. It is only available for your own account.
:::

::: info
**Quick Add** mirrors the checkbox in the web and mobile food forms: the food is logged to your diary for that date but stays out of your food list, search, favorites, and recents. It applies to whichever path the assistant already uses — `log_external_food` for a match from a provider such as OpenFoodFacts or USDA, `create_food` for a custom or homemade food — so asking for Quick Add never costs you the verified provider nutrition. It applies only to foods being added for the first time: if the food is already in your food list, it stays there and the assistant tells you Quick Add was not applied, because hiding it would remove a food you already rely on. Ask for it explicitly ("quick add", "don't save this to my foods"); otherwise foods the assistant creates are saved to your list as usual.
:::

### 🏋️ Exercise & Fitness

Manage your workouts, track strength progress, and use presets.

| Feature               | Tool Action                                                              | Example Prompt                                                                      |
| :-------------------- | :----------------------------------------------------------------------- | :---------------------------------------------------------------------------------- |
| **Log Workout**       | `log_exercise`                                                           | "Log 3 sets of Bench Press at 80kg for 10 reps."                                    |
| **Workout Presets**   | `log_workout_preset`                                                     | "Start my 'Leg Day' workout."                                                       |
| **Exercise Details**  | `sparky_get_exercise_details`                                            | "How do I perform a Bulgarian Split Squat?"                                         |
| **Progress Tracking** | `sparky_get_exercise_progress`                                           | "Show me my Bench Press progress over the last month."                              |
| **Search Library**    | `sparky_search_exercises`                                                | "Find some advanced chest exercises using dumbbells."                               |
| **Alternatives**      | `suggest_alternatives`                                                   | "What can I do instead of bench press? Only dumbbells."                             |
| **Rate a Workout**    | `rate_workout`                                                           | "Yesterday's workout felt too hard; my knee hurt."                                  |
| **Adaptive Coaching** | `get_workout_coaching`                                                   | "Will my Push Day change next time, and why?"                                       |
| **Workout Programs**  | `list_workout_splits`, `recommend_workout_split`, `import_workout_split` | "I train at home with dumbbells three days a week. Which program fits, and add it." |
| **Activity Samples**  | `sparky_get_activity_samples`                                            | "How did my heart rate change during yesterday's run?"                              |

### 📈 Biometrics & Check-ins

Monitor your weight, sleep, mood, and daily habits.

| Feature            | Tool Action                                        | Example Prompt                                   |
| :----------------- | :------------------------------------------------- | :----------------------------------------------- |
| **Daily Wizard**   | `sparky_daily_checkin_wizard`                      | "I'm ready for my daily check-in."               |
| **Weight & Body**  | `log_biometrics`                                   | "My weight is 185 lbs today."                    |
| **Sleep & Mood**   | `log_sleep`, `log_mood`                            | "I slept 7 hours and feel like an 8/10."         |
| **Fasting Status** | `get_fasting_status`                               | "Am I still in my fasting window?"               |
| **Weight History** | `get_biometrics_history`                           | "Show me my weight trend for the last 30 days."  |
| **Custom Metrics** | `log_custom_metric`                                | "Log 7 glasses of tea as a custom metric today." |
| **Oral Care**      | `get_oral_care_summary`                            | "Did I brush twice a day this week?"             |
| **Blood Pressure** | `log_blood_pressure`, `get_blood_pressure_summary` | "Log 122 over 79 with a pulse of 64."            |
| **Immunizations**  | `list_immunizations`                               | "Which vaccines am I due for?"                   |
| **Provider Sync**  | `sparky_sync_providers`                            | "Sync my providers, then show today's steps."    |

`sparky_sync_providers` pulls from every connected provider the server syncs itself, or one of them, over the same recent days as the automatic sync. It returns a status and last sync time per provider, never credentials. Read-only API keys do not get it. Data that a phone or Home Assistant sends to SparkyFitness cannot be pulled.

### 📋 Goals, Habits & Reports

Set targets and get consolidated performance reviews.

- **Habit Tracking** (`sparky_manage_habits`): "Did I take my vitamins today?"
- **Goal Management** (`sparky_manage_goals`): "Set a new weight goal of 175 lbs by July." or "Treat my calorie goal as a limit, not a minimum." The read-only `get_diet_phases` action answers "Which diet phase am I in, and when does it end?"
- **Your Goals** (`sparky_get_goal_snapshot`): "What are my goals for today?"
- **Today at a Glance** (`sparky_get_day_status`): "How many calories do I have left, and how many steps have I taken?"
- **Weekly Reports** (`sparky_get_report`): "Give me a weekly performance summary."
- **Profile Settings** (`sparky_manage_profile`): "Change my energy unit to kJ."

---

## 🕵️ AI Personalization (The "Health Detective")

Because the AI has access to all these tools, it can do things a standard app cannot:

- **Correlation Detection**: "I noticed your sleep quality is 20% better on days you finish your last meal before 7 PM."
- **Smart Planning**: "Based on your current weight trend and yesterday's activity, I recommend increasing your protein by 20g today."
- **Inventory Logic**: "You've logged Greek Yogurt 5 times this week. Should I add it to your high-protein shopping list?"

---

## 🔐 Security & Privacy

1.  **User Isolation (RLS)**: Normal MCP tools are restricted by PostgreSQL **Row Level Security**, scoped to the user authenticated by the API key. The AI can _only_ see data belonging to that user and what others chose to share with them.
2.  **Admin-Only Dev Tools**: A small set of optional developer/debugging tools is **off by default**. They require an admin API key, plus either the **Admin > System Settings** toggle or the `DEV_TOOLS_ENABLED=true` environment variable, which forces them on regardless of the stored setting. They run read-only as the non-owner app role with the admin's own Row Level Security context, not the owner pool; arbitrary SQL can rewrite that context and some tables carry no RLS, so results can include other accounts' data and server files cannot be read. Leave them disabled unless you are actively debugging.
3.  **Read-only API keys**: Choose **Access: Read-only** when you generate a key for a client that should only read your data. Such a key only gets the tools that read, and tools that both read and write (such as `sparky_manage_food`) refuse their write actions. Outside MCP it can only make read requests. Keys created before this option existed keep full access.
4.  **Local First**: If you run SparkyFitness locally, your data never leaves your infrastructure until you send it to your chosen AI provider (e.g., Anthropic or OpenAI).

## 🚀 Getting Started

The MCP server is served **in-process** by the main SparkyFitness server at `POST /mcp`. There is no separate MCP service to run. You can authenticate with an API key, or an administrator can enable OAuth 2.1 for hosted remote clients.

## Connect a Remote Client with OAuth 2.1

Remote MCP OAuth is off by default. It is intended for clients such as Claude.ai and Gemini that discover the authorization server, open the normal SparkyFitness login and consent screens, and receive a user-scoped access token without asking you to paste an API key.

::: danger Full MCP access
Approving an OAuth application gives it the full MCP tool set for your account, including tools that can create, update, or delete data. Check the application name and redirect destination on the consent screen, and approve only applications you trust. You can revoke an application later under **Settings → Connected MCP Applications**.
:::

### Requirements

- Your SparkyFitness instance must be reachable by the remote client over **public HTTPS** with a valid certificate. Plain HTTP is supported only for loopback development addresses such as `localhost` and `127.0.0.1`.
- `BETTER_AUTH_URL` should be the same public origin users and MCP clients open, for example `https://fitness.example.com`. If it is unset, SparkyFitness uses `SPARKY_FITNESS_FRONTEND_URL`.
- The client's OAuth callback must be in the administrator's redirect allowlist. SparkyFitness ships with Anthropic's documented callbacks (`https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`), Google's six Gemini callback patterns (`/r/*` and `/a/*` on `oauth-redirect`, `oauth-redirect-sandbox` and `oauth-redirect-test` `.googleusercontent.com`), and explicit loopback-any-port patterns for desktop clients such as Gemini CLI.

If the configured public URL is missing, invalid, or plain HTTP on a non-loopback host, SparkyFitness keeps API-key MCP access working but does not install or advertise the OAuth endpoints. The Admin page shows the reason next to the switch.

### Enable Remote MCP OAuth

1. Sign in as an administrator.
2. Open **Admin → Authentication Settings → Login Management**.
3. Review **Allowed OAuth redirect URIs**. Keep only callbacks used by clients you trust. Enter one exact URI or supported pattern per line. An HTTPS URI ending in `/*` allows any path below it on that exact host; Gemini needs this because each Gemini app gets its own callback path.
4. Enable **Remote MCP OAuth**.

### Connect Claude.ai or Claude Desktop

1. In Claude, open **Customize → Connectors** and add a custom connector.
2. Enter your public MCP URL: `https://<your-host>/mcp`.
3. Choose OAuth sign-in or automatic OAuth client registration when prompted.
4. Complete the SparkyFitness login and review the consent screen carefully.
5. Select **Allow** only if the displayed application and redirect destination are expected.

### Connect Gemini

Gemini registers itself through dynamic client registration and uses the same login and consent screens. It registers all six of Google's callback addresses at once, and SparkyFitness refuses the registration unless every one is allowed. If even one is missing, Gemini's **Connect** button does nothing and clears the URL, with no error shown. The six patterns are:

```text
https://oauth-redirect.googleusercontent.com/r/*
https://oauth-redirect-sandbox.googleusercontent.com/r/*
https://oauth-redirect-test.googleusercontent.com/r/*
https://oauth-redirect.googleusercontent.com/a/*
https://oauth-redirect-sandbox.googleusercontent.com/a/*
https://oauth-redirect-test.googleusercontent.com/a/*
```

They are allowed by default on new installs. On an existing install, the first server restart after upgrading adds them only if the allowlist was never edited. If you changed the list, paste all six in yourself.

- **Gemini app:** add a custom MCP app with your public MCP URL, `https://<your-host>/mcp`, and choose OAuth when asked.
- **Gemini CLI:** add the server to `settings.json` with `"httpUrl": "https://<your-host>/mcp"`. The CLI discovers OAuth on its own and uses a loopback callback, which the loopback patterns allow. Run `/mcp auth` if it does not open the login page.

Like Claude, the Gemini app reaches the server from Google's infrastructure, so it needs a public HTTPS address.

Claude's hosted connector reaches the server from Anthropic's infrastructure, including when you use Claude Desktop. A private LAN-only SparkyFitness address therefore cannot be used for this hosted connector. API-key access remains available for local clients.

OAuth discovery is exposed through the standard authorization-server and protected-resource metadata routes only while the feature is available and enabled. Access tokens are checked for issuer, MCP resource audience, scope, active consent, client status, and revocation before a request reaches an MCP tool.

## Connect with an API Key

### 1. Generate an API Key

Go to **Settings → Developer & Integrations → API Key Management** in the web UI and generate a key. Pick **Read-only** under **Access** if the assistant should only read your data. You'll pass this as a **Bearer Token** in the `Authorization` header.

### 2. Find Your MCP Endpoint

- **Production**: `https://<your-host>/mcp` (the production nginx config proxies `/mcp` to the server).
- **Local dev**: `http://localhost:8080/mcp` — the frontend Vite dev proxy forwards `/mcp` to the server. Hitting the server port directly at `http://localhost:3010/mcp` also works.

### 3. Configure Your Client

**HTTP / remote-capable clients** (Cursor and other clients that support streamable HTTP) point directly at `/mcp` with an `Authorization: Bearer <API_KEY>` header:

```json
{
  "mcpServers": {
    "sparky-fitness": {
      "url": "https://<your-host>/mcp",
      "headers": {
        "Authorization": "Bearer <API_KEY>"
      }
    }
  }
}
```

**stdio-only clients** (such as the classic Claude Desktop config) can't talk HTTP directly. Use the off-the-shelf [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) bridge. The key goes in an `env` block, and the header uses the no-space `Authorization:${AUTH_HEADER}` form — `mcp-remote`'s documented workaround for clients that mangle spaces in header arguments (e.g. Claude Desktop on Windows, Cursor):

```json
{
  "mcpServers": {
    "sparky-fitness": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://<your-host>/mcp",
        "--header",
        "Authorization:${AUTH_HEADER}"
      ],
      "env": { "AUTH_HEADER": "Bearer <API_KEY>" }
    }
  }
}
```

_Note: for a local-dev server over plain HTTP, add `--allow-http` to the args and use `http://localhost:8080/mcp` (or `http://localhost:3010/mcp` to hit the server directly) — `mcp-remote` refuses non-HTTPS URLs otherwise._

**Open WebUI client** (e.g. for locally hosted Ollama, Llama.cpp, etc.)

1.  In Open WebUI, click your name in the bottom left and open the **Admin Panel → Settings**.
2.  Scroll down to the Tools section and select **Integrations**.
3.  Add a new connection:
    - Type: MCP Streamable HTTP (click 'OpenAPI' to change the option)
    - URL: The MCP url from above
    - Auth: Bearer
    - API Key: The API key from above
4.  Save the options and refresh the web page. You can enable it on new chats through the Integration option.

## Act for a Family Member

If someone has given you access under **Family Access**, your client can work in their account with your own API key. Add their user ID to the request as an `x-on-behalf-of-user-id` header, next to `Authorization`:

```json
"headers": {
  "Authorization": "Bearer <API_KEY>",
  "x-on-behalf-of-user-id": "<their user ID>"
}
```

To find the ID, call `GET https://<your-host>/api/identity/users/accessible-users` with the same API key. It lists everyone who has given you access.

- Every tool in that request reads and writes their account, limited to what they allowed. Without access the request is refused with a 403.
- Food, exercise, water and measurement entries record you as the person who added them.
- What is personal stays refused, as when you [chat in a switched profile](/features/family-friends-sharing#chat-in-a-switched-profile).
- A read-only key stays read-only.
- It needs an API key. An app you approved through OAuth only works in your own account, so the request is refused with a 403.
- Without the header, MCP always works in your own account, even if you switched profiles on the web.

## If it does not work

The client reports an error, or a write is refused. Check the API key: a deleted or expired key refuses everything, and a read-only key refuses every write. That is the one thing to check.

Next step: [Developer Resources](/features/settings/developer-resources) to carry on from here.
