# Login and Sign-In Methods

![The Login Management section with its switches](/screenshots/settings/admin/authentication.png)

The switches here decide how people sign in to your server. Each one saves as soon as you move it, and the switch shows the new state. A **Managed by Env** badge means a server environment variable holds the value, so the switch stays locked.

## Change a sign-in method

1. Open **Admin** in the side bar, then the **Login Management** section.
2. Move the switch you need.

| Switch | Effect |
| --- | --- |
| Enable Email & Password Login | The email and password form |
| Enable Passkey Login | Sign-in with a passkey or a security key |
| Enable Magic Link Login | A one-time sign-in link, sent by email |
| Enable OIDC Login (Global) | Sign-in through the providers on the [OIDC page](/features/settings/admin/oidc) |
| Enforce MFA for all users | Every account must add a second factor before it can use the app. You need one on your own account first |

## Let other apps reach the server

| Control | Effect |
| --- | --- |
| Public API Documentation | Swagger and Redoc open without a sign-in |
| Remote MCP OAuth | Apps such as Claude connect through OAuth 2.1, read [Connected MCP Applications](/features/settings/oauth-clients) |
| Allowed OAuth redirect URIs | One address or pattern per line, then **Save OAuth redirect allowlist** |
| Developer Diagnostic Tools | MCP and database inspection tools for admins |
| Check for New Releases | The server asks GitHub for the latest release and tells users, see [Release Check](/administration/release-check) |

## Require two-step sign-in

With **Enforce MFA for all users** on, someone without an authenticator app or email codes sees only a setup page after signing in, and the app opens when they press **Continue** after saving their recovery codes. Their API keys pause until they finish. An account with no password, which signs in only with a passkey or SSO, already counts. The mobile app shows the same setup screen. An API key cannot set it up, so an app signed in with a key points to the website.

Magic link sign-in skips the second factor. Turn **Enable Magic Link Login** off when every sign-in must use one.

Approving an MCP app gives it full access. It can write and delete data. Approve only apps you trust.

## If you lock yourself out

Set one of these on the server and restart it:

- `SPARKY_FITNESS_FORCE_EMAIL_LOGIN=true`
- `SPARKY_FITNESS_FORCE_PASSKEY_LOGIN=true`
- `SPARKY_FITNESS_FORCE_MAGIC_LINK_LOGIN=true`

Turn **Enable Email & Password Login** off only when another method already works.

If a switch does not work, look for a **Managed by Env** badge. It means the value comes from the server, and the switch stays locked until you change the variable and restart.

Next step: [OIDC Providers](/features/settings/admin/oidc) to sign people in with the account they already have.
