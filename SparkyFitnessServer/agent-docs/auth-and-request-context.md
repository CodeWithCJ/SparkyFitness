# Auth and request context: decisions

Why the sign-in and outbound-request rules work the way they do. Linked from the "Auth and Request Context" section of `SparkyFitnessServer/AGENTS.md`.

## Enforce MFA for all users

`global_settings.mfa_mandatory`, the Admin > Login switch. Code: `utils/mfaRequirement.ts`, called from `finishAuthentication` in `middleware/authMiddleware.ts`.

- **What counts as having MFA:** `two_factor_enabled` (TOTP or email codes; both set it, and it is what Better Auth checks on password sign-in), or no password at all (`getCredentialPasswordHash` is empty), so the person can only sign in with a passkey or SSO.
- **Why a passkey or SSO next to a password does not count:** Better Auth asks for a second factor only on `/sign-in/email` and only when `twoFactorEnabled` is true. With a password and no TOTP or email codes, the password alone still signs in, which is what the switch is meant to stop.
- **Why not `mfa_totp_enabled`:** a trigger (`20260322141500_mfa_triggers_sync_fix.sql`) sets it when the `two_factor` row is inserted, which happens when TOTP setup starts, before the code is verified.
- **What is refused:** while the switch is on, every app route answers `403 { code: 'MFA_ENROLLMENT_REQUIRED' }` for a person without MFA. That covers sessions, API keys and MCP OAuth, since they all pass `finishAuthentication`. A key works again as soon as its owner enrolls: keys never ask for a code, the check is about the owner. Open routes: `GET /api/identity/user`, `GET /api/identity/mfa-status`, `POST /api/identity/mfa/email-toggle`. Better Auth's own routes (two-factor setup, passkey registration, sign-out, get-session) are served before `authenticate`.
- **Better Auth's admin routes:** `/api/auth/admin/*` (list users, ban, impersonate) go to Better Auth before `authenticate`, so the early `/api/auth` handler applies the same rule to them (`middleware/adminAuthMfaGate.ts`): an admin without MFA is refused with the same 403 while the switch is on. The rest of `/api/auth` (sign-in, two-factor, passkeys, sign-out) stays open so a person can enrol.
- **Email codes and the global flag:** only a verified authenticator setup, or email codes, set `two_factor_enabled` (`updateUserMfaSettings`), and an API key cannot use `mfa/email-toggle`.
- **Exempt:** the demo account (it cannot enroll). An admin's impersonation session is judged by the admin, not the account being viewed: it passes only while that admin has MFA of their own (Better Auth starts impersonation before `authenticate`, so a password-only admin would otherwise get around the requirement).
- **Turning it on:** both writers (`PUT /api/admin/global-settings`, which the web uses, and `PUT /api/admin/auth/settings/mfa-mandatory`) refuse with 409 `MFA_REQUIRED_FOR_ADMIN` only the change from off to on by an admin without MFA. The web re-sends every setting on each save, so a save with the switch already on is never refused.
- **Email codes need SMTP:** `mfa/email-toggle` refuses turning them on (400 `EMAIL_MFA_UNAVAILABLE`) when `isSmtpConfigured()` (an email host, user and password) is false. A host and user without a password cannot log in to send: the server log then says `Missing credentials for "PLAIN"`, so offering email codes there would let someone turn on codes that never arrive, and the setup page does not offer them, so nobody can choose a code that never arrives.
- **Cost:** the switch is cached for 30 s (`isMfaMandatory` in `models/globalSettingsRepository.ts`, cleared by both writers; other instances pick a change up within 30 s), and "has a password" per user for 30 s.
- **On an error:** reading the switch or the password fails closed with 503 and `Retry-After`, like the other identity checks in `authenticate`.
- **Left as it is:** magic link sign-in skips the second factor for everyone, today as before; the admin docs say to turn magic link off when every sign-in must use one. Asking for a second factor after a magic link would need support Better Auth does not have.
- **Admin reset:** `resetUserMfa` deletes the person's whole `two_factor` row (`updateUserMfaSettings` with a null secret). A row left behind, even without its secret, counts as TOTP already set up and Better Auth answers `TOTP_ALREADY_ENABLED`, so a person whose MFA was reset could not set it up again, and while the requirement is on they would have been stuck at the setup page.
- **Clients:** the web shows a standalone setup page above its data providers (`MfaRequirementGate`), so nothing else asks for data first. After the person enrols, the page stays up until they press Continue (`MfaSetupRequired` `done`), because the recovery codes are shown there once and the app would otherwise replace the page the moment the code is verified. A refused "Enforce MFA" save shows the server's reason, not a generic line. The mobile app does the same with its own gate and setup screen (`MfaRequirementGate`, `MfaSetupScreen`): password, then the authenticator app through its `otpauth://` link, then the recovery codes, then Continue. Verifying the first code makes the server issue a new session, so the app saves the new token (`finishTotpSetup`). An API-key account cannot do this (Better Auth routes refuse keys), so it gets one alert at most every 10 minutes with an Open website button (`services/mfaRequirementNotice.ts`).

## Outbound proxy and guarded agents

`utils/outboundProxy.ts` gives axios requests proxy agents when `HTTP(S)_PROXY` is set. A provider URL kept under the public-only network policy (weather, routing) is resolved through the SSRF guard on every connection (`createGuardedAgents` in `utils/guardedAgents.ts`, from `resolveProviderEndpoint().lookup`). A proxy would resolve the name itself, past the guard, so the interceptor leaves guarded agents in place and those requests connect directly. A provider whose policy allows private networks (an admin's own, or one with private-network access turned on) has no guard to keep (`lookup` is undefined), so its requests still go through the proxy. That is how the `fetch` path (`createGuardedFetch`) already behaves. Agents are recognised by a `WeakSet`, not by "has any agent", so other custom agents (Garmin's keep-alive) still go through the proxy.

## OIDC group sync

`utils/oidcGroupSync.ts`, called once per sign-in from the session hook in `auth.ts`.

- Each provider's admin group is checked only against that provider's own linked account (its id_token, else its UserInfo with its own access token). The account is found by the `provider_id` stored on the account, which can differ from the provider row's by the `oidc-` prefix (`getOidcProviderById` accepts both).
- With several providers that have an admin group: admin when any of them grants it; back to user only when at least one answered and none grants it; unchanged when none gave a usable answer (no account, expired token, failed lookup). Before this, the last provider in the loop decided.
- Only set an admin group on a provider where you control who is in that group. The app has to trust the provider's answer.

### Planned: SSO admin decided at each sign-in

Agreed, for a later change: admin = set by hand (User Management, first sign-up) or `SPARKY_FITNESS_ADMIN_EMAIL` or an SSO provider's admin group at that sign-in. Today sync can demote an admin set by hand who also has an SSO login (`oidcGroupSync.ts` revokes), and an admin granted by a provider that was later deleted keeps the role until someone removes it. It needs a record of where admin came from (set by hand, and the providers currently granting it), a migration, a rule for existing admins, and `role` kept as the result, because Better Auth's admin plugin and the web read `role`. Open question: whether `SPARKY_FITNESS_ADMIN_EMAIL` should still write `role` at startup (today it does, so removing the variable does not demote) or only grant admin while it is set.

## Exercise picture uploads

`routes/exerciseRoutes.ts` `uploadExerciseImages`: the same image-only filter, 10 MB and 10-file limits as the other image uploads (`middleware/imageUpload.ts`), a random file name, the first bytes checked with the shared `verifyUploadedImageFile`, and 30 requests per person per 10 minutes. The folder layout `exercises/<name>/` is kept so stored paths and the on-demand image route keep working.
