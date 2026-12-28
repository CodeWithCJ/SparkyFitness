# Connected MCP Applications

No picture: the section is hidden until the server turns on **Remote MCP OAuth**.

The apps that signed in to your account through OAuth, and how to cut them off.

Open **Settings → Developer & Integrations → Connected MCP Applications**. The section shows only when an admin has turned on **Remote MCP OAuth** on the [Admin](/features/settings/admin) page.

## Revoke an app

1. Open **Settings → Developer & Integrations → Connected MCP Applications**.
2. Find the app's card.
3. Press **Revoke**.
4. Press **Revoke** in **Revoke application access?**.

The card leaves the list, and the app loses access at once.

## What a card shows

| Part | What it means |
| --- | --- |
| Name | The application name, or its client ID when it gave no name |
| **Unverified application** | The app registered itself. The name is not checked by anyone |
| Link | The app's address, when it gave an `http` or `https` one |
| Permissions | The scopes the app asked for and you approved |
| Authorized | The date and time you approved it |

## Revoke access

Press **Revoke** on a card. The dialog **Revoke application access?** names the app and says it will lose access at once and must be authorized again to reconnect. **Revoke** in that dialog ends it; **Cancel** keeps the app.

Revoking works at once. The app's next request fails, and you approve it again only if you start the sign-in from the app.

## Before you approve an app

Approving gives the app full MCP access, including tools that write and delete data. Approve only apps you trust, and revoke anything you do not recognize. Remote MCP OAuth also needs public HTTPS on the server.

Next step: [MCP Server](/features/mcp-server) to connect a client with a key instead.
