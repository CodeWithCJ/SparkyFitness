# Release Check and Announcements

SparkyFitness asks GitHub for two things:

- the latest release, so users are told when a newer version is available
- the project announcement shown at the top of the app

Both are controlled by one admin switch. Turn it off if your updates are managed outside the app, or if the server should not contact GitHub at all (for example, on a network without internet access).

## Turning it off

1. Sign in with an admin account.
2. Open the **Admin** tab (the shield icon).
3. In **Authentication Settings**, turn off **Check for New Releases**.

The server applies the change to the next request, with no restart:

- It makes no request to GitHub, for either the release or the announcement.
- It reports the installed version as the latest, so no update notice is shown.
- It sends no announcement.

An announcement already on someone's screen stays until they reload the page.

Turn the switch back on to restore both.

## When GitHub cannot be reached

With the switch on, a production server that cannot reach GitHub shows no update notice and no announcement. It remembers the failure for 15 minutes, so later requests in that window answer at once instead of waiting on GitHub's timeouts. A few requests that arrive together before the first failure is known may each try GitHub once.

A development server (`NODE_ENV` unset or `development`) does not cache, so it asks GitHub on every request.
