# Searching

![The same search box on the Exercises page, with its filters](/screenshots/exercises/search-results.png)

The same search finds food and exercise in several places: a meal, the exercise log, and the two libraries.

1. Open the search: the fork and knife on a meal, **Add Exercise**, or the **Foods** or **Exercises** page.
2. Type a few letters. Results appear as you type.
3. Narrow it with the ownership filter and the provider menu.
4. Pick the row, set the amount, then press **Add to Meal** or **Save**.

If the search finds nothing, press **Other sources** to ask the other providers, or check **Settings → Developer & Integrations → Food & Exercise Data Providers** for one active provider.

## Where it appears

| Place | What you search for |
| --- | --- |
| Meal → the fork and knife button | Your foods, online providers, or a barcode |
| Diary → **Add Exercise** | Your exercises and online providers |
| Foods and Exercises pages | Your whole library |
| Meal builders, water containers, medications | Foods and exercises to link |

## The parts of a search

| Control | What it does |
| --- | --- |
| Search field | Typing starts the search; results appear as you type |
| Ownership filter | **All**, **My Foods**, **Family** or **Public**. The Foods page adds **Needs Review** |
| Provider menu | One source, or **All Providers** to search every source at once |
| **Favorites**, **Recent**, **Frequent** | Your starred items, your last items, and the ones you log most |
| **Load more** | Reads the next page of results |
| **Custom Food** | Opens an empty [food form](/features/food/custom-food-form) |
| **Scan Barcode or Label** | Reads a barcode, or a nutrition label, from the camera or a picture |

A search reads two places: your own library with what family shares, and the providers set up in [External Providers](/features/settings/external-providers). A food you add from a provider is saved to your library.

## Barcode and label

Point the camera at the product. On a computer without a camera, press **Upload barcode image**, drop a file on the window, or paste a screenshot with Ctrl+V (Cmd+V on a Mac). The picture is read in your browser and is not uploaded. EAN-13, EAN-8, UPC-A, UPC-E, Code 128 and Code 39 are recognized. Store labels with letters, such as an Amazon FNSKU (`X00157JH7R`), are found only among your own foods: link one once by saving a food with that code, and the next scan finds it. A Code 128 label made of 8 to 14 digits counts as a product barcode and goes to the providers like any other.

The lookup uses the **Default Barcode Provider**. With none set, the first provider that reads barcodes is used.

The **Nutrition label** tab builds a food from a photo of the Nutrition Facts panel. Check the values, add a name if none was read, then save. For an alcoholic drink, the strength on the label (such as 5% vol) and the serving size give the grams of alcohol, so have both in the photo. Caffeine printed per 100 ml is converted to the serving, and the water in a drink is worked out from its volume. This needs an AI service that reads images, set under **Settings → AI Service**. See [AI Assistant](/features/ai-assistant) when a label scan fails.

## Library or provider

Every search reads two places. **Your library** holds the foods and exercises you saved, plus anything family shared with you and anything shared publicly. **Providers** are the online sources you set up in [External Providers](/features/settings/external-providers); picking one, or **All Providers** for foods, searches it live, and a result you add is saved to your library.

Search shares the same ingredients in each place: the search field, the ownership filter, the provider menu, favourites, recents and frequent items. A barcode result depends on the provider's coverage, so a miss means a text search or a [custom food](/features/food/custom-food-form).

## Related pages

- [Food Search](/features/food/food-search)
- [Exercise Search](/features/exercises/exercise-search)
- [Food Database Manager](/features/food/food-database-manager)
- [Exercise Database Manager](/features/exercises/exercise-database-manager)
- [Canadian Nutrient File](/features/settings/canadian-nutrient-file)

Next step: [Food Search](/features/food/food-search) to carry on from here.
