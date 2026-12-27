# Food Search

![The food search dialog](/screenshots/diary/add-food-search.png)

Find a food for a meal, from your library or from an online provider. Open it with the fork and knife button on a meal card, or with **Nothing logged yet, add food** on an empty one.

## The dialog

| Control | What it does |
| --- | --- |
| Search field | Finds a food by name, or a barcode to scan |
| Ownership filter | **All**, **My Foods**, **Family** or **Public** |
| Provider menu | One source, or **All Providers**. **All Providers** appears only when you have more than one provider |
| **Favorites**, **Recent**, **Frequent** | Saved foods, last logged, and most logged |
| **Your Foods**, **Your Meals** | Your own items, before an online search runs |
| **Top Matches**, **By Source** | Results grouped either way, with a **Load more** button. The app calls the second group **By Provider** |
| **Custom Food** | An empty [food form](/features/food/custom-food-form) |
| **Scan Barcode or Label** | A barcode, or a photo of a nutrition label |

When the provider knows more than one serving for a food, the result lists the others under its **Per …** line, such as `Other units: 1 cup, cooked · 1 oz, dry, yields`, so you can judge it before you open it. With Open Food Facts, **Auto-scale OpenFoodFacts Imports** decides which serving is the main one: the label's serving when on, 100 g or 100 ml when off. The other units of a food in your library show on its rows in the food database.

Pick a food, set **Quantity** and **Unit**, then press **Add to Meal**. A provider result is copied into your library at that point. The rest of the steps are on the [Adding Food](/features/diary/adding-food) page, and the providers themselves are on [Food from Online Sources](/features/food/import-from-online).

## Describe a meal

![The chat review card from a written meal description](/screenshots/food/describe-meal-chat.png)

Instead of searching, describe the meal in words: "half a grilled chicken breast, a handful of mixed greens, a slice of cheddar". In the mobile app, open **Food Search → Describe meal** or **+ → Describe meal**, type or dictate the description, then press **Estimate**. In the web chat, ask Sparky to estimate a meal you describe. Dictation uses your phone's speech recognition, which may send the audio to the phone maker's speech service; the estimate itself receives only the text.

The estimate opens the same review card as a photo: edit the grams, swap an ingredient to a food in your library, then log it to a meal. The card lets you review before anything reaches your diary.

## Barcode results

A scan returns a saved local food first, then the best match from your default provider and Open Food Facts fallback. When several saved foods share the barcode, custom foods come first, then the most recently updated.

A barcode that finds nothing says so. Try **Other sources**, or type the name.

A store label code with letters (an Amazon FNSKU, for example) is never sent to a provider, so it has no **Other sources**. If it finds nothing, the message says the code isn't linked to a food yet: add a food with that code in the **Barcode** field, or add it to one of your foods, and the next scan finds it. Letters are stored in capitals, so `x00157jh7r` and `X00157JH7R` are the same code.

If the result is wrong, choose **Other sources** and compare matches from the other enabled providers without scanning again. Each one shows its source, product name, brand, calories, protein, carbs and fat.

- Amounts are compared per 100 g or 100 ml where the provider gives a mass or volume serving; other servings keep their own basis, labelled.
- A missing nutrient shows as unknown.
- A provider that fails is listed on its own, so it hides no other match.
- Only viewing alternatives imports nothing.
- Saving another provider's product makes a new library food, even when the barcode matches an existing one. Saving the same product again reuses its food.
- Changing the source never replaces a custom food or a past diary entry.

## From the library page

On the [Foods](/features/food/food-database-manager) page, **+ Add New Food** opens the same search. There you can also edit, duplicate, share or delete a food.

## Try it first

1. Press the fork and knife on a meal card.
2. Type the food name, or press the barcode button and scan the pack.
3. Press a result, then set **Quantity** and **Unit**.
4. Press **Add to Meal**.

You see the food under that meal with its time.

If it does not work, the dialog lists what each provider returned. Press **Other sources** to compare the matches, and check that the provider has a key in **Settings → Developer & Integrations → Food & Exercise Data Providers**.


Next step: [Adding Food](/features/diary/adding-food) to carry on from here.
