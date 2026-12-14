# Global Data Providers

![The Global Data Providers section with its switches and one provider](/screenshots/settings/admin/data-providers.png)

Food and exercise libraries that every account can search, with one key for the whole server. When a person searches for a food or an exercise, an active global provider is asked at the same time as their own. A provider that needs a personal login, such as Garmin or Strava, cannot be global.

## Add a global provider

1. Open **Admin**, then **Global Data Providers**.
2. Press **Add New Data Provider**, pick the type and enter the key and the address.
3. Save. The provider appears under **Configured Global Providers**.

| Control | Effect |
| --- | --- |
| Allow Private / LAN Recipe Providers | Lets non-admin users connect a recipe provider on a private address, such as Mealie or Tandoor |
| Allow Local Provider Response Capture | Adds two options to the provider sync dialog, for admins only: save a provider's raw answer to a file, and replay that file. Turn it off when you have what you need |
| Allow Open Food Facts contributions on this server | Manual contributions become available. Each person still reviews and confirms one product and their own photo |
| Add New Data Provider | The form for another provider |
| Bulk Import / Sync on a row | Loads a whole catalogue, or syncs the latest changes |
| Pencil / trash on a row | Edit the key, or delete the provider |
| Switch on a row | On: everyone searches this provider. Off: only people with their own copy |

The captured response file is stored per provider, not per person. It holds the raw answers of a sync, which can include sleep, heart rate, location and nutrition data, and it can hold the answers of anyone who used that provider. Read it before you share it, remove what should not leave the server, and delete it when the problem is solved.

A provider that bills per call spends your credit for every account. Watch its usage after you make it global.

If it does not work, a search finds nothing from that provider, or the sync stops with an error. Check that the switch on its row is on, that the key is current, and that a provider which needs a personal login is added by each person instead.

Next step: [Challenges](/features/settings/admin/challenges) to turn group challenges on or off.
