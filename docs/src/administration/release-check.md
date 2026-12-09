# Release Check and Announcements

SparkyFitness asks GitHub for two things:

- the latest release, so users are told when a newer version is available
- the project announcement shown at the top of the app

Both are controlled by one admin switch. Turn it off if your updates are managed outside the app, or if the server should not contact GitHub at all (for example, on a network without internet access).

## Turning it off

1. Sign in with an admin account.
2. Open the **Admin** tab (the shield icon).
3. In **Authentication Settings**, turn off **Check for New Releases**.

The change takes effect straight away, with no restart:

- The server makes no request to GitHub, for either the release or the announcement.
- The app reports the installed version as the latest, so no update notice is shown.
- No announcement is shown.

Turn the switch back on to restore both.

## When GitHub cannot be reached

With the switch on, a server that cannot reach GitHub tries once, then remembers the failure for 15 minutes before trying again. During that time users see no update notice, the announcement falls back to the copy bundled with the server, and pages do not wait on GitHub's timeouts.
