# Sync from Source

Refresh provider foods in your library from the provider that supplied them. A job can update up to 500 foods.

![The Sync from source dialog with foods selected and both diary options off](/screenshots/food/sync-from-source.png)

Open **Foods** in the top bar, press **Select**, tick the foods and press **Sync from source**. Only foods you own that have a provider source can be synced.

| Control | What it does |
| --- | --- |
| Selected foods | Shows the count and names of the foods in the job. Foods without a provider source are left out |
| **Update past diary entries** | Rewrites logged entries for these foods with the refreshed nutrition. Off by default |
| **Also replace diary entry photos** | Copies each food's current photos onto those entries, replacing diary photos. Available only when **Update past diary entries** is on |
| **Start sync** | Starts the job; progress replaces the options in the dialog |
| Progress bar and counts | Shows processed foods and counts for updated, unchanged, skipped and failed foods |
| Food list | Shows **Waiting**, **Refreshing…**, **Updated**, **No changes**, **Skipped**, **Failed** or **Cancelled** for each food, with a reason when skipped or failed |
| **Cancel sync** | Stops the job. Waiting foods show **Cancelled**; foods already being refreshed finish first, then the job ends as **Sync cancelled** |
| **Sync again** | Goes back to the options with the same foods selected |
| **Close** | Closes the dialog. A running job keeps going in the background; a finished job clears when you close it |
| **Sync in progress** | A button on the Foods page while a job runs in the background. Press it to reopen the dialog |

The provider's values win. Each serving takes the provider's serving with the same unit (your **2 nut** from the provider's **1 nut**), or else any provider serving its unit converts to: weight to weight, volume to volume, or a weighed portion such as **piece (30 g)**. Edits you made to those servings are replaced. A serving the provider lists that the food lacks is added, so one you deleted comes back. Servings that match nothing, such as **1 handful**, are kept as they are. Values the provider does not report stay as they are. Serving sizes, units, the default serving, the name and the brand never change. Photos are only added to foods that have none. Your own meals that use these foods show the refreshed nutrition. Meal plan and template assignments stay in place, but linked food details such as the name can show the refreshed values. Other people's meals are not changed.

Sync jobs run on the server's scheduled tasks. On a multi-instance setup, at least one instance must run scheduled jobs; if scheduled jobs are disabled on every instance, queued syncs wait until one runs them.

## Try it first

1. Open **Foods**, press **Select**, tick a provider food and press **Sync from source**.
2. Leave both diary options off and press **Start sync**.
3. Wait for each food in the list to show a result.

A food whose servings match none of the provider's shows a conversion warning; the provider's servings are still added. To sync one food from its edit form, use **Refresh from source** (see [Custom Food Form](/features/food/custom-food-form)). If **Sync from source** is greyed out, none of the selected foods has a linked source.

Next step: [Food Database Manager](/features/food/food-database-manager).
