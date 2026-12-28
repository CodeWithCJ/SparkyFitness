# API Key Management

![The API Key Management section](/screenshots/settings/api-keys.png)

A key lets another app send data to your account, such as a phone shortcut.

## Create a key

An API key cannot make or delete API keys; sign in to the website for that.

1. Open **Settings → Developer & Integrations → API Key Management**.
2. Type a **Description**.
3. Pick **Expires In** and **Access**.
4. Press **Generate New Key**.
5. Copy the key at once.

A yellow box then says **New API Key Generated!**, and the key appears in the list by its ID.

| Control | What it does |
| --- | --- |
| Description | A name for you, such as `iPhone Health Shortcut`. A key with no name is called **New API Key** |
| Expires In | **Never**, **7 Days**, **30 Days**, **90 Days** or **1 Year**. It starts on **Never** |
| Access | **Full access** or **Read-only**. It starts on **Full access** |
| **Generate New Key** | Makes the key and shows it once |

A yellow box then says **New API Key Generated!**. Copy the key at once: it is never shown again, and the list keeps only the key ID.

## The key list

| Part | What it shows |
| --- | --- |
| Name | Your description, with **Disabled** and **Read-only** badges |
| ID | The key ID. The secret is not stored for display |
| Created, Expires, Last Used | Dates. An expired date is drawn in red |
| Switch | Turns the key on or off without deleting it |
| Bin | Deletes the key after a confirmation. This cannot be undone |

**Cleanup Expired Keys** removes every expired key in one go. Keys that never expire are kept.

## Keep it safe

A full access key acts as you: it can read and change your data. Give a key read-only access when the other app only reads. Delete a key the moment an app stops using it. Treat a key like a password and keep it out of shared notes and code.

If it does not work, the other app is refused: the key may be disabled with its switch, expired, or deleted. Make a new key and paste it again.

Next step: [Connected MCP Applications](/features/settings/oauth-clients) to see the apps that signed in through OAuth instead.
