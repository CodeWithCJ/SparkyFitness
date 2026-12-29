# Food from Online Sources

Copy a food from an online food database into your own library, then log it like any other food.

![Searching a provider: the source badge, the values and Edit & Add](/screenshots/food/online-search.png)

The search asks the food providers switched on for your server. Each result carries the provider's name as a badge, and its page on that provider.

## Import one food

1. Open the search: the fork and knife on a meal card, or **+ Add New Food** on the [Foods](/features/food/food-database-manager) page.
2. Type the food name. Results appear as you type, grouped by provider.
3. Press a result.
4. Set **Quantity** and **Unit**.
5. Press **Add to Meal**.

The food is copied into your library at that point, with the provider's nutrients and portions. From then on it is yours: you can edit it, and the diary keeps the values it was logged with.

| Control | What it does |
| --- | --- |
| Ownership menu | **All**, **My Foods**, **Family** or **Public** |
| Provider menu | One provider. **All Providers** appears when you have more than one |
| **By Source** | Groups the results by provider. The app calls it **By Provider** |
| **Load more** | Asks for the next page of results from each provider |
| **Edit & Add** | Opens the [food form](/features/food/custom-food-form) with the provider's values filled, so you can correct them before saving |

## The providers

Each one is a switch in **Settings → Developer & Integrations → Food & Exercise Data Providers**. A provider that needs a key does not answer without one, and its results do not appear. Matvaretabellen is shared by everyone: an admin imports it and switches it on, as [its page](/features/settings/matvaretabellen) describes.

| Kind | Providers |
| --- | --- |
| Large branded catalogs | USDA Food Database, Open Food Facts, Nutritionix, FatSecret, YAZIO |
| National food tables | Canadian Nutrient File, Swedish Food Agency (Livsmedelsverket), Swiss Food Database, Norwegian Food Database (Matvaretabellen) |
| Food reference APIs | Food Info, NutrientGraph, CookTool |
| Recipes | Mealie, Tandoor Recipes, Norish Recipes |

The national tables need no account. See [External Providers](/features/settings/external-providers) for the general setup, and the provider's own page for its key.

## Barcode

**Scan Barcode or Label** reads a barcode, or a photo of a nutrition label. The scan checks your library first, then your default provider, then Open Food Facts.

A barcode that finds nothing offers **Other sources**: the same barcode against every other provider, each with its source, name, brand and macros. Choosing another source imports that product as a new food, even when the barcode matches one you already have.

## A photo for an older food

A food you saved without a picture, but with a barcode, shows **This food has no photo** on its page in the mobile app. **Find a photo on Open Food Facts** looks the barcode up and shows the product's picture; nothing changes until you press **Use this photo** (**No thanks** leaves the food as it is). It needs Open Food Facts switched on in your providers, and only appears on your own foods.

## If it does not work

**No foods found from the selected online provider** means that provider has no match for the words. Try the other words for the food, pick **All Providers**, or press **Custom Food** and type the values from the packet. A provider that fails is listed on its own, so it hides no other result.

Next step: [Food Search](/features/food/food-search) for the rest of the dialog.
