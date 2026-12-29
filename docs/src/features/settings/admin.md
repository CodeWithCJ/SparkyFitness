# Admin

![The Admin tab with its sections](/screenshots/settings/admin.png)

Server-wide settings. Only an account with the **Admin** role sees the tab, and it is absent while that account acts on behalf of another person.

Each section is on its own page, because each one carries a warning that is easy to miss.

| Section | What it is for | Page |
| --- | --- | --- |
| Login Management | Which sign-in methods are on, which apps may reach the server, and the release check | [Login and Sign-In Methods](/features/settings/admin/login) |
| OIDC Provider Management | Let people sign in with an account they already have | [OIDC Providers](/features/settings/admin/oidc) |
| Global AI Service Settings | One AI service for every account, paid by the server | [Global AI Service](/features/settings/admin/global-ai) |
| Global Data Providers | Food and exercise libraries that everyone can search | [Global Data Providers](/features/settings/admin/data-providers) |
| Challenges | Group challenges and leaderboards, on or off for the server | [Challenges](/features/settings/admin/challenges) |
| Achievements | XP, badges and the XP leaderboard, on or off for the server | [Achievements](/features/settings/admin/achievements) |
| Child accounts | Allow new child accounts, off by default | [Child Accounts](/features/child-accounts) |
| Backup Settings | Scheduled and manual copies of the data, and restore | [Backups](/features/settings/admin/backups) |
| User Management | Every account, with invite, reset, disable and delete | [User Management](/features/settings/admin/users) |

## How a change saves

1. Open **Admin** in the side bar. It is the last tab.
2. Pick the section you need in the list below.
3. Move a switch, or press the section's own save button.

Most switches save the moment you move them, and the card shows the new state. These need their own button:

- **Save OAuth redirect allowlist** on the login page.
- **Save Settings** on the backup form.
- **Save** in an OIDC provider dialog.

A **Managed by Env** badge means a server environment variable holds that value. The switch or the field is then locked, and you change it in the server's `.env` file instead.

## What to be careful with

- **Delete** on a user removes the account and all its data. There is no undo.
- **Restore** replaces all current data and signs you out.
- **Enable Email & Password Login** off, with no other method working, locks everyone out until you use the fail-safe variable.
- **Remote MCP OAuth** and **Public API Documentation** widen who can reach the server. Keep both off when you do not need them.
- A global AI key is billed to you and is used by every account without its own service.

If the **Admin** tab is absent, your account needs the **Admin** role, or it is acting on behalf of someone else.

Next step: [Login and Sign-In Methods](/features/settings/admin/login).
