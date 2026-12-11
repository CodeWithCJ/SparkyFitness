# Release Check and Announcements

SparkyFitness asks GitHub for two things:

- the latest release, so users are told when a newer version is available
- the project announcement shown at the top of the app

Both are controlled by one admin switch. Turn it off if your updates are managed outside the app, or if the server should not contact GitHub at all (for example, on a network without internet access).

## Turning it off

1. Sign in with an admin account.
2. Open the **Admin** tab (the shield icon).
3. In **Authentication Settings**, turn off **Check for New Releases**.

From the next request, with no restart, the server stops contacting GitHub for either lookup. It reports the installed version as the latest and sends no announcement, so users stop getting update notices and announcements. A notice or announcement already open on someone's screen stays until they close it or reload the page.

Turn the switch back on to restore both.

## When GitHub cannot be reached

A production server keeps a release or announcement it fetched for 15 minutes, so one fetched before GitHub became unreachable is still shown until then. Once a lookup fails, users see no update notice and no announcement.

It also remembers the failure for 15 minutes, so pages do not wait on GitHub's timeouts every time; a few requests arriving together before the first failure is known may each try once. A development server (`NODE_ENV` unset or `development`) keeps neither, so it asks GitHub on every request.
