# External Providers

SparkyFitness supports integration with external health and fitness data providers to automatically sync your activity and measurements.

![The Data Providers section with its provider cards](/screenshots/settings/data-providers.png)

> [!IMPORTANT]
> Withings, Fitbit, Garmin and Google Health can send several weigh-ins for the same day. SparkyFitness keeps **one value per day for each standard body measurement**. To see every weigh-in, open the original app or service. See [Measurements](/features/measurements#when-two-sources-record-the-same-value) for an example.

---

## Supported Providers

SparkyFitness supports integration with the following health and fitness data providers:

- Apple Health (iOS)
- Google Health Connect (Android)
- Fitbit
- [Garmin](/features/settings/garmin) (Personal API key)
- [Garmin Connect (unofficial)](/features/settings/garmin-weight-push) (email and password; also sends your weight and [water](/features/settings/garmin-water-push) to Garmin, on request)
- Oura Ring
- Withings
- Polar Flow (partially tested)
- [Huawei Health](/features/settings/huawei-health) (steps, distance, active calories and workouts; not yet tested with a real account)
- [Dexcom](/features/settings/dexcom)
- [Hevy](/features/settings/hevy)
- [Liftosaur](/features/settings/liftosaur)
- [Intervals.icu](/features/settings/intervals)
- [ZeppBridge (Amazfit / Zepp)](/features/settings/zeppbridge)
- [Canadian Nutrient File (Health Canada)](/features/settings/canadian-nutrient-file)
- [Swedish Food Agency (Livsmedelsverket)](/features/settings/livsmedelsverket)
- German Nutrient Database (BLS) — section below
- [Finnish Food Database (Fineli)](/features/settings/fineli)
- [Norwegian Food Database (Matvaretabellen)](/features/settings/matvaretabellen)
- [CookTool](/features/settings/cooktool)
- [NutrientGraph](/features/settings/nutrientgraph)
- [Food Info](/features/settings/food-info)
- Swiss Food Composition Database
- OpenFoodFacts
- USDA
- Fatsecret
- Nutritionix
- Mealie
- [Valhalla routing](/features/exercises/route-generation) (route generation and Follow roads; a base URL and an optional API key)
- [Weather (Open-Meteo compatible)](/features/exercises/gps-activity-recording#weather) (adds the temperature and conditions to GPS-recorded activities; a base URL and an optional API key; nothing is looked up until you add one)
- Tandoor
- Strava (partially tested)
- [COROS](/features/settings/coros)
- [MCP tool server](/features/ai-assistant#tools-from-an-outside-mcp-server) (gives chat the tools of another MCP server; admins only, under Admin → Global Data Providers)
- NIH Dietary Supplement Label Database (fills in a supplement from its barcode; public, no key, active by default — deactivate it to turn it off). Open Food Facts is the fallback for supplement barcodes the NIH database does not have, mostly outside the US; with both off the supplement barcode scan is hidden

Recipe pictures stored on your Mealie, Tandoor or Norish instance load through your SparkyFitness server, so they also show away from home or when your recipe instance sits behind a login. When you save a food or meal from a recipe, SparkyFitness tries to keep its own copy of the picture. If that download fails, a picture stored on the instance keeps loading through your server, so it only shows while the instance is reachable and only to people who can use that recipe source. A picture a recipe links from another site (a CDN, for example) never goes through your server: it loads from that site, and keeps its link there if the copy cannot be made. This applies to recipe pictures SparkyFitness hands out from now on: foods and meals saved from a recipe before this version keep the picture address they had, and saving the same recipe again keeps the picture the food already has, so such a picture may still only show while you can reach your recipe instance directly.

## Sync from the mobile app {#sync-from-the-mobile-app}

![The Quick Actions sheet with sync buttons](/screenshots/mobile/cards/quick-actions-sync.png)

A service you connected on the website can be synced from the app's **+** menu, so you do not have to open the website after a workout. The items are off until you turn them on, and an item shows only while its service is connected.

| Control                                            | What it does                                                                                                                                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Settings → App Settings → Quick Actions → Sync** | Lists **Sync all** and one item for each connected service. Each has a switch (off by default), **Show as** (button, pair or list) and a handle to reorder. It can also be one of the four tiles |
| **Sync all**                                       | Syncs every connected service, one after another                                                                                                                                                 |
| **Sync Garmin**, **Sync Hevy** and so on           | Syncs that service. Services of the same kind, such as two Hevy accounts, sync together                                                                                                          |
| Spinner                                            | A sync is running. The sheet stays open, and a second tap does nothing until it ends                                                                                                             |
| Check badge                                        | The last sync worked. A line under the name says when, for example **Synced 2 minutes ago**. The time also counts a sync from the website or in the background                                   |
| Warning badge                                      | The sync finished with a problem, such as a Garmin phase that failed, or it did not run. A message says which                                                                                    |
| **Syncing needs a connection to your server**      | You are offline. Nothing is queued; try again when you are back                                                                                                                                  |
| **already syncing**                                | The service is already syncing, from the website or on a schedule. Wait for it to finish                                                                                                         |
| **Still syncing on the server**                    | A long sync, such as a full COROS or Garmin sync, outlasted the app's wait. It may still be running or may have stopped; check back in a minute and refresh the affected views                   |
| **This API key can only read**                     | An API key set to read-only cannot start a sync                                                                                                                                                  |

A sync of Garmin, Strava, Fitbit, Oura, Withings, Google Health, Huawei Health or COROS that you start from the website or the app covers at most 365 days (other services are not limited this way). To bring in a longer period, sync it a year at a time; the message says `Date range cannot exceed 365 days. Sync longer periods in parts.`

When a sync ends, the Diary, goals, workouts, sleep and measurements refresh. Google Health is included, and the website's **Sync all** button now covers it too. If a long Google Health sync finishes after the three-minute wait, refresh the affected views to see the newly imported data. The Quick Actions screen lists only services you have connected, and says how to connect one when there are none.

## Recipe ingredient meals {#mealie-ingredient-meals}

Mealie, Tandoor and Norish recipes can be imported as editable meals with separate ingredients. The existing option to import a recipe as a single food remains available.

1. Add an active Mealie, Tandoor or Norish provider under **Settings → Food & Exercise Data Providers**, using your instance URL and API token.
2. Open your meals library and choose **Import recipe ingredients**. Select the provider and recipe. Results use the food search and show declared nutrition per serving. For a recipe with no declared nutrition, its food details also offer **Import ingredients as a meal**. For Tandoor recipes, food-specific gram conversions reported by Tandoor are applied automatically when available.
3. Match each ingredient to a food with nutrition data. You can search manually, scan the barcode (mobile app) or request suggestions. Optional AI matching uses your configured AI service to choose from retrieved foods; review each selection before saving. The numbered rows distinguish the Mealie ingredient from its selected food and amount. Saved choices are suggestions for the same Mealie food and unit across recipes and require confirmation for this import. Use **Forget saved choice** on a row or **Manage saved choices** in the recipe browser to remove a remembered match; this does not change saved meals or diary entries. You can still select a deactivated provider to manage saved choices; activate it in Settings before searching or importing recipes.
4. Check the quantities and units for the whole recipe. For weighed portions, enter the finished weight of the entire cooked dish in grams, without the pot. Save the meal, then log the amount you ate through the normal meal diary.

Missing amounts, incompatible units and linked sub-recipes are shown for review. An amount-like note such as **1 Cup Flour** is flagged as a possible additional ingredient; review the note separately rather than assuming it is already included in the selected food. SparkyFitness does not guess a volume-to-weight conversion. Recipes containing a linked sub-recipe require its ingredients to be listed explicitly in Mealie before import. Known optional nutrient values are summed even when other ingredients leave that nutrient blank; entirely unknown totals remain unknown.

Ingredient imports support up to **100 ingredients** per recipe. Larger recipes show an import-limit message; split them into smaller recipes in Mealie before importing.

Every selected food variant needs known **calories, protein, carbohydrates and fat** before saving; a measured zero is valid. Incomplete mappings stay editable: choose a complete variant or correct the food's nutrition, then review it again. Unknown optional nutrients do not prevent import or sync and are not written as zero.

Mealie's explicit standard-unit factors are respected, including teaspoons, tablespoons and custom cups; the original amount remains visible. A reviewed conversion such as **1 cup pearl onion = 100 g** can be remembered and scaled to **2 cups = 200 g** in another recipe, even if its display text differs. No density is guessed. Changing a cooking quantity within compatible units does not teach a new unit conversion. Repeated rows with the same food/unit key require individual confirmation because they may select different variants; ambiguous keys are not learned. Existing exact-context choices remain usable, while older context-free choices need fresh review.

If saving times out or returns an uncertain server error, check the meals library before starting again. Retry is blocked within that review, but reopening starts a new import and can create another meal. Deliberate repeated imports remain supported; imports do not have an exactly-once guarantee across reopened reviews.

### Updating nutrition in Mealie (Mealie only)

Saving or editing a meal does not write to Mealie. Use **Sync nutrition to Mealie** to preview the current saved meal's nutrition against the current Mealie recipe and its serving count. The preview lists every supported nutrient, marks partial ingredient coverage, and explains fields that will be skipped. It identifies the saved meal and its save time: correcting a food in your library does not silently replace these saved ingredient values. To include a correction, replace the affected ingredient using the corrected food variant (remove and add it again), check the resulting values, then save the meal. Review the current and proposed values, then choose **Confirm nutrition sync**, or cancel without writing. Your Mealie token must permit recipe updates.

Reviewed cross-unit mappings and later edits to the saved meal do not permanently block sync. If the recipe changed in Mealie, the preview explains that change and lets you confirm its current values without importing again. If either the saved meal or the source changes while confirmation is open, refresh the preview and confirm again. Known calories, protein, carbohydrates and fat, individual saved food ingredients and a positive current Mealie serving count are required. Older clients can still explicitly sync an unchanged source; changed sources require the preview-capable client.

SparkyFitness updates only supported, known nutrition fields, calculated per current Mealie serving, and includes existing optional nutrient values to preserve them. **Avoid editing the recipe in Mealie while syncing.** Mealie's nutrition update replaces the nested nutrition object and provides no verified atomic conflict check in this integration: another client's edit between the read and write can be overwritten despite the before/after checks. Ingredient amounts and other recipe content are not sent in the update. If Mealie confirms the write but recording the receipt fails locally, check the recipe and review a fresh preview before retrying.

For a change to one cooking session, edit that diary preparation; the reusable meal and earlier diary snapshots stay separate. To change a reusable base, edit the saved meal and explicitly review any nutrition writeback. To change Mealie's ingredients as well, edit or duplicate that recipe in Mealie. Import and sync use your own provider connection and are unavailable while managing another person's profile.

If the remote result cannot be confirmed, inspect the recipe in Mealie before trying again: a timed-out update may already have reached it. Refresh the preview of the existing saved meal and explicitly confirm only if another update is needed. A confirmed remote update followed by a failed local receipt reports that partial outcome rather than success; it does not require another import. The saved SparkyFitness meal remains available even when sync fails.

::: details Android example with a test recipe

The ingredient import is available from the meals library or a Mealie food without declared nutrition. This synthetic recipe includes a blank fiber value and an ingredient with **12.5 g** of fiber; the sync preview marks that total as partial. The saved whole dish weighs **1,800 g** and contains **700 kcal**. Logging **450 g** through the normal meal flow records **175 kcal**.

![Mealie ingredients before confirming their food matches](/integrations/mealie/ingredients-before.png)

![Partial nutrient totals in the Android nutrition sync preview](/integrations/mealie/ingredients-after.png)

![A 450 g portion calculated as 175 kcal](/integrations/mealie/weighed-portion.png)

:::

## Hevy automatic sync

See the [Hevy guide](/features/settings/hevy) for automatic sync, persistent workouts, manual calorie links and sync recovery.

## Canadian Nutrient File (Health Canada)

The Canadian Nutrient File (CNF) is Health Canada's official food composition database containing ~5,700 items with complete macronutrient, micronutrient, and household portion profiles. It is completely free, public, and requires no API keys or accounts.

SparkyFitness supports both **live on-demand search** across the official Health Canada API in English and French, as well as **offline bulk catalog import** to cache the entire catalog locally.

For setup instructions, import options, and licensing information, see the [Canadian Nutrient File Documentation](/features/settings/canadian-nutrient-file).

## Swedish Food Agency (Livsmedelsverket)

The Swedish Food Agency (_Livsmedelsverket_) publishes the authoritative Swedish Food Composition Database (_Livsmedelsdatabasen_) containing ~2,600 analyzed and calculated food items with over 50 nutritional components each. It is free open data licensed under Creative Commons Attribution 4.0 (CC BY 4.0), requires no credentials or API keys, and is enabled by default.

SparkyFitness supports both **live on-demand search** across the official open data API in Swedish and English, as well as **offline bulk catalog import** to cache the entire catalog locally.

For setup instructions, import options, and licensing information, see the [Swedish Food Agency Documentation](/features/settings/livsmedelsverket).

## German Nutrient Database (BLS)

The German Nutrient Database (Bundeslebensmittelschlüssel, BLS) is Germany's national nutrient database, published by the Max Rubner-Institut: about 7,100 foods with up to 138 nutrients each, in German and English. It is free open data licensed under Creative Commons Attribution 4.0 (CC BY 4.0) and requires no account or API key.

Unlike the live-searched providers, the BLS works as an **imported catalog** (#3478): an admin imports a BLS release on the provider card (**Bulk Import / Sync**, official download or ZIP upload), and the foods are stored in their own catalog tables instead of being bulk-copied into anyone's food library. Everyone searches the catalog like any other provider — results carry a **BLS** badge — and picking a food saves your own copy, with custom nutrients matched against your own settings. Re-importing a newer release never touches diaries, meals, plans or foods you already saved. BLS starts out disabled — an imported catalog has nothing to search before data exists — and the first completed import enables it automatically. After that, the admin turns BLS on or off with the provider card's switch, like any other provider, and the server serves no BLS result while it is off. An import goes live all at once, so a failed import leaves the release that was live as it was, and **Delete BLS Catalog** removes the release and switches the provider off together.

For the import dialog, its controls and deleting the catalog, see the [German Nutrient Database guide](/features/settings/bls).

_Contains data from: Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0 — Deutsche Nährstoffdatenbank. Karlsruhe. DOI: 10.25826/Data20251217-134202-0, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Imported and reformatted by SparkyFitness (values kept as published per 100 g, except carbohydrate, where the published fibre value is added back to give total carbohydrate; float artifacts rounded). The Max Rubner-Institut does not endorse SparkyFitness._

## Finnish Food Database (Fineli)

Fineli is Finland's national food composition database, published by the Finnish Institute for Health and Welfare (THL). Like the BLS it is an **imported catalog**: an admin downloads the ZIP from Fineli's website and uploads it, and everyone then searches it like any other provider. It is free open data licensed under CC BY 4.0.

For the steps, the dialog's controls and the credit, see the [Fineli guide](/features/settings/fineli).

## Norwegian Food Database (Matvaretabellen)

Matvaretabellen is Norway's national food composition table, published by the Norwegian Food Safety Authority (Mattilsynet). Like the BLS it is an **imported catalog**: an admin starts the import once, the server downloads the table, and everyone then searches it like any other provider. It is free open data licensed under CC BY 4.0.

For the dialog's controls and the credit, see the [Matvaretabellen guide](/features/settings/matvaretabellen).

## Open Food Facts Accounts and Contributions

Open Food Facts searches work without an account. Adding both an Open Food Facts username and password lets SparkyFitness publish an individual product only after you review its exact preview and confirm the data and photo rights. This first release supports manual contributions, one product at a time.

You can configure credentials in either place:

- **Personal:** Go to **Settings → Food & Exercise Data Providers** and add or edit an active Open Food Facts provider. The contribution card lets you save the two-letter language of your product packaging. A personal account takes priority over a global account.
- **Server-wide:** An administrator can open **Administration → Global Data Providers** and enable **Allow Open Food Facts contributions on this server**. An active global Open Food Facts account is an optional fallback for users without a personal account. The server gate is disabled by default. Enabling it or saving credentials does not publish any products or provide consent for users.

Credentials are encrypted at rest. Both username and password are required for contributions, and credentialed contribution endpoints must use HTTPS. Self-hosted HTTP instances remain available for unauthenticated searches.

For sandbox testing, set the provider URL to `https://world.openfoodfacts.net`. SparkyFitness automatically supplies the staging server's documented `off:off` HTTP Basic gate. Open Food Facts production and staging accounts are separate, so the provider must use an account registered on the selected environment.

To contribute a product:

1. Create or edit your own custom food and choose **Save and preview contribution**, or open the saved food's menu and select **Contribute to Open Food Facts**. The food is saved locally before the contribution dialog opens.
2. Select a fresh photo you took of the product's front, nutrition label or packaging. Choose what the photo shows and check the two-letter product language. JPEG, PNG and WebP photos are converted to JPEG and image metadata is removed. The photo must be clear enough to read; tiny images are rejected.
3. Choose **Preview contribution**. Review the destination product link, whether the product already exists, which account will publish, the sanitized photo and every outgoing field. Open the existing public product to compare its current information.
4. Separately confirm that you entered and verified the packaging data and that you took and own the photo. Then choose **Publish this contribution**. Both confirmations start unchecked for every new preview.

SparkyFitness sends the product name, brand, barcode, serving information and eligible nutrition from the default variant. Only custom products entered locally from physical packaging are eligible. Imported data, including products downloaded from Open Food Facts or proprietary third-party databases, is excluded. A non-internal, checksum-valid barcode, product name and metric-convertible default serving are required. Unknown nutrients are not turned into zeroes. The server rechecks ownership and eligibility before publication; family delegates cannot contribute someone else's food.

The preview is valid for ten minutes. Changing the photo, photo type or language clears the preview and its confirmations. If the food, publishing account or public product changes, request and review a fresh preview. Preparing or cancelling a preview does not change Open Food Facts, and ordinary food saves, setting changes, diary entries and deletions never publish or queue contributions. There is no bulk contribution action or automatic retry in this release.

The photo is published first. If it succeeds but the structured data result cannot be confirmed, the result explicitly reports **Photo published; product data unconfirmed** with a link to inspect the public product. The data may already have been saved, for example when the response times out. The local food remains saved. Inspect the destination before starting a new contribution; an uncertain result is never retried automatically.

Submitted data is covered by the Open Food Facts Open Database License (ODbL) and Database Contents License; photos are published under CC BY-SA. Review the [Open Food Facts Contributor Terms](https://world.openfoodfacts.org/terms-of-use) before confirming a contribution. Existing food images and arbitrary image URLs are never reused automatically.

---

## Contributing Mock Data

We are constantly working to improve these integrations. If you notice data missing or incorrect, you can help by capturing what the provider actually returned and sharing it.

### Capturing a sync

This is off by default and is admin-only.

1. As an admin, go to **Admin → Global Provider Settings** and turn on **Allow Local Provider Response Capture**.
2. Open **Settings → Integrations**, press **Sync** on the provider, and pick your date range as usual.
3. Two extra checkboxes appear in that dialog. Tick **Save this sync's raw responses to a file on the server** and run the sync.
4. The capture is written to `mock_data/<provider>_raw.json` inside the server container or install directory.
5. Turn the admin setting back off when you are done.

To replay a saved capture instead of calling the provider — useful for reproducing a bug without hitting the live API — tick **Sync from the previously saved file** instead.

::: warning
The capture is stored per provider, not per user, and contains raw health data: sleep, heart rate, GPS activity and nutrition. That is why it is admin-only and off by default. Review the file before sharing it, and turn the setting off once you have what you need.
:::

Join the **CodeWithCJ** community on [Discord](https://discord.gg/vcnMT5cPEA) and reach out if you'd like to share a capture to help us improve the sync logic!

Next step: [External Providers page](/features/settings/external-providers) to carry on from here.
