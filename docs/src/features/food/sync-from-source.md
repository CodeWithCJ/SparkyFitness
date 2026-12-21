# Sync from Source

Refresh provider foods in your library from the provider that supplied them. A job can update up to 500 foods.

![The Sync from source dialog with foods selected and both diary options off](/screenshots/food/sync-from-source.png)

Open **Foods** in the top bar, press **Select**, tick the foods and press **Sync from source**. Only foods you own that have a provider source can be synced.

| Control | What it does |
| --- | --- |
| Selected foods | Shows the count and names of the foods in the job. Foods without a provider source are left out |
| **Update past diary entries** | Rewrites logged entries for these foods with the refreshed name, brand and nutrition. Off by default |
| **Also replace diary entry photos** | Copies each food's current photos onto those entries, replacing diary photos. Available only when **Update past diary entries** is on |
| **Start sync** | Starts the job; progress replaces the options in the dialog |
| Progress bar and counts | Shows processed foods and counts for updated, unchanged, skipped and failed foods |
| Food list | Shows **Waiting**, **Refreshing…**, **Updated**, **No changes**, **Skipped**, **Failed** or **Cancelled** for each food, with a reason when skipped or failed |
| **Cancel sync** | Stops the job. Waiting foods show **Cancelled**; foods already being refreshed finish first, then the job ends as **Sync cancelled** |
| **Sync again** | Goes back to the options with the same foods selected |
| **Close** | Closes the dialog. A running job keeps going in the background; a finished job clears when you close it |
| **Sync in progress** | A button on the Foods page while a job runs in the background. Press it to reopen the dialog |

The food's name, brand and reported nutrition change to the provider's values; stored values the provider does not report stay as they are. Your default serving and unit stay the same; provider values are rescaled to match. Photos are only added to foods that have none. Your own meals that use these foods show the refreshed nutrition. Meal plan and template assignments stay in place, but linked food details such as the name can show the refreshed values. Other people's meals are not changed.

Sync jobs run on the server's scheduled tasks. On a multi-instance setup, at least one instance must run scheduled jobs; if scheduled jobs are disabled on every instance, queued syncs wait until one runs them.

## Try it first

1. Open **Foods**, press **Select**, tick a provider food and press **Sync from source**.
2. Leave both diary options off and press **Start sync**.
3. Wait for each food in the list to show a result.

If a food's default serving cannot be converted to the provider's unit, it is skipped. Other servings that cannot be converted are left unchanged and the food shows a conversion warning. If **Sync from source** is greyed out, none of the selected foods has a linked source.

Next step: [Food Database Manager](/features/food/food-database-manager).
