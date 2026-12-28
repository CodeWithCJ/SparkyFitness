# Swedish Food Agency (Livsmedelsverket)

![The Add New Data Provider form with the Swedish Food Agency chosen](/screenshots/settings/providers/livsmedelsverket.png)

Swedish food data: about 2,600 foods, with more than 50 nutrients each.

**No account.** It is a global provider, so nothing needs setting up. Results appear in the food search under **Swedish Food Agency (Livsmedelsverket)**, in Swedish or in English.

## Import the whole catalog

The card is for admins, and it carries **Bulk Import / Sync**. The dialog is **Swedish Food Agency (Livsmedelsverket) Bulk Import**.

| Control | What it does |
| --- | --- |
| Language | Svenska or English names and units |
| Sync Mode | **Library foods only** (recommended) adds and updates library foods. **Library foods and refresh past diary entries** also recalculates logged entries |
| Test Mode | Imports 10 foods, to check before the full run |
| Start Import | Runs in batches, with progress on the card |
| Purge Library Foods | Deletes the imported foods. Your diary entries stay |

Every food is per 100 g of edible portion. It carries energy, protein, fat and fatty acids, carbohydrate, fibre, sugars, sodium, potassium, calcium, iron and vitamins A, C and D.

*Contains information published by the Swedish Food Agency (Livsmedelsverket) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*

## Features

* **Zero Configuration**: Enabled globally as a default provider with no API keys, accounts, or credentials required.
* **Bilingual Support**: Search and import items in **Swedish (Svenska)** (`sprak=1`) or **English** (`sprak=2`).
* **EuroFIR Nutrient Standards**: Mapped directly from official EuroFIR codes (Energy in kcal and kJ, Protein, Fat, Saturated/Polyunsaturated/Monounsaturated Fatty Acids, Carbohydrates, Fiber, Sugars, Sodium, Potassium, Calcium, Iron, Vitamins A, C, D, etc.).
* **Standard 100g Reference Basis**: Base profiles reference 100g edible portions.
* **Bulk Catalog Import & Sync**: Instance administrators can import the complete catalog into their personal food library for instant offline access.
* **Safe Library Purge**: A dedicated purge option lets you delete all Livsmedelsverket items from your library at any time without deleting your past food diary history.

## Default Provider Availability

The Swedish Food Agency is included as a **default global provider** on every SparkyFitness instance. All users can immediately search and log Swedish foods from both the Web and Mobile apps without any configuration.

Administrators can view and manage the provider under **Settings → Food & Exercise Data Providers**.

## Using Livsmedelsverket

Once the provider is active, Swedish Food Agency results stream in automatically when you search for foods:

* **Web**: Appears under the **Swedish Food Agency (Livsmedelsverket)** section in the food search dialog, or when selecting the provider filter.
* **Mobile**: Select **Swedish Food Agency** from the online provider filter on the food search screen.

If it does not work, a search finds nothing. Then check the provider is on.

## Bulk Catalog Import

Instance administrators can import the database into their food library:

1. Navigate to **Settings → Food & Exercise Data Providers**.
2. Locate the **Swedish Food Agency (Livsmedelsverket)** provider card.
3. Click **Bulk Import / Sync**.
4. Choose your preferred language:
   * **Svenska (Swedish)**: Official Swedish food names and nutrient labels.
   * **English**: Translated names and nutrient descriptions.
5. Select the **Sync Mode**:
   * **Library foods only (recommended)**: Inserts and updates items in your personal food library. Past diary entries are preserved untouched.
   * **Library foods and refresh past diary entries**: Also recalculates existing food diary entries logged from Livsmedelsverket foods.
6. Click **Start Import**. The background worker will stream the catalog in batches with real-time progress.

## Clearing / Purging the Library

To remove imported Swedish Food Agency items from your library:

1. Open the bulk import dialog by clicking **Bulk Import / Sync**.
2. Click **Purge Library Foods**.
3. Confirm the deletion. All library items from Livsmedelsverket will be deleted while keeping past food diary entries intact.

## Licensing and Attribution

The Swedish Food Composition Database is published by the Swedish Food Agency (*Livsmedelsverket*) under the **Creative Commons Attribution 4.0 International (CC BY 4.0)** license.

* **License**: [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)
* **Official Open Data Portal**: [Livsmedelsverket Food Composition Data](https://www.livsmedelsverket.se/en/about-us/open-data/food-composition-data/)
* **Interactive Search Portal**: [Sök näringsinnehåll](https://soknaringsinnehall.livsmedelsverket.se/)
* **Swagger API Specification**: [Livsmedelsverket Swagger Documentation](https://dataportal.livsmedelsverket.se/livsmedel/swagger/index.html)

Next step: [External Providers](/features/settings/external-providers) to carry on from here.
