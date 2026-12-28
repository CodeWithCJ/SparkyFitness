# OIDC Providers

![The OIDC Provider Management section with one provider](/screenshots/settings/admin/oidc-providers.png)

An OIDC provider is the account service people already use, such as Pocket ID, Authentik, Google or Keycloak. Add one here and those people sign in with that account, and a password on your server is not needed. Sign-in through these providers only works while **Enable OIDC Login (Global)** is on the [Login page](/features/settings/admin/login).

## Add a provider

1. Press **Add New Provider**.
2. Fill in the fields below and press **Save**.
3. Copy the **Redirect URI** from the dialog into your provider's own settings, so it can send people back. You see the provider as a button on the sign-in page.

| Field | What it is |
| --- | --- |
| Provider ID (Slug) | The short name in the callback address, for example `pocketid` |
| Display Name | The name people see on the sign-in page |
| Active | The provider is offered at sign-in |
| Auto Register | A first sign-in with this provider makes the account, without an invite |
| Logo File / Logo URL | The picture shown on the sign-in button |
| Issuer URL | The provider's base address |
| Organization Domain | The domain the provider belongs to |
| Client ID / Client Secret | The values your provider gave you. A blank secret keeps the stored one |
| Scope | What the provider sends back, usually `openid email profile` |
| Redirect URI | The address your provider calls back. Press the copy button and use it as it is |
| Token Endpoint Auth Method | How the client proves itself to the provider |
| ID Token Signed Alg / Userinfo Signed Alg | The signing method, usually `RS256` |
| Request Timeout (ms) | How long one call to the provider may take |

## Change or remove a provider

- The row switch **Active** turns a provider off without deleting it. **Auto Register** works the same way.
- The pencil opens the same dialog. The trash deletes the provider, and an existing account keeps its password.
- A row with **Managed by Env** comes from a server environment variable. Some fields are read only, and you cannot delete the row.

If it does not work, the sign-in page shows no button for the provider, or the provider answers with an error. Check that **Active** is on, that the redirect URI in the dialog matches the one in the provider to the character, and that the client secret is the current one.

Full setup steps for each provider type are in [OAuth Authentication](/administration/oauth-authentication).

Next step: [Global AI Service](/features/settings/admin/global-ai) to give every user one AI service.
