# Developer Resources

![The Developer Resources section](/screenshots/settings/developer-resources.png)

Two links to the API documentation of your server.

## Open the API docs

1. Open **Settings → Developer & Integrations → Developer Resources**.
2. Press **Swagger UI (Interactive)** or **Redoc (Read-only)**.

The documentation then opens in a new tab, on your own server.

| Button | Opens |
| --- | --- |
| **Swagger UI (Interactive)** | `/api/api-docs/swagger`. Each endpoint can be tried from the page |
| **Redoc (Read-only)** | `/api/api-docs/redoc`. The same endpoints as a clean reference |

Both open in a new tab.

## Who can open the docs

The docs ask for a signed-in account. An admin can allow them without a sign-in with **Public API Documentation** on the [Admin](/features/settings/admin) page. Leave that off on a server others can reach.

## Related

- [API Key Management](/features/settings/api-keys) for a key that an outside app sends data with.
- [MCP Server](/features/mcp-server) for the tools that an AI client can call.
- [Connected MCP Applications](/features/settings/oauth-clients) for apps that signed in through OAuth.

A key or an app token carries your permissions. Treat both as passwords.

If it does not work, the tab shows a sign-in prompt or **404**: check that you opened the docs from your own server's address, and ask an admin to look at **Public API Documentation** on the Admin page.

Next step: [MCP Server](/features/mcp-server) to let an AI client read and write your data.
