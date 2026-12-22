# Custom Food Form

Build a food by hand when no provider has it: a home recipe, a local brand, a restaurant dish.

Open it with **Custom Food** in the add-food dialog, or with **Add New Food** on the Foods page. The dialog is titled **Add New Food** and the form inside it **Add Custom Food**.

## The fields

![Add Custom Food, top: name, brand, barcode, the two checkboxes and the first portion row](/screenshots/food/custom-food-top.png)

![Add Custom Food, bottom: the unit variant and the nutrition fields](/screenshots/food/custom-food-bottom.png)

*The form is long. The first picture shows the name, the barcode and **Named portions**; the second shows the **Unit Variants** row and **Nutrition per 100 g**.*

| Control | What it does |
| --- | --- |
| **Food Name** | Required. How the food is listed and searched |
| **Brand** | Optional. Shown beside the name |
| **Barcode** | Optional. **Scan** reads one; product barcodes are 8 to 14 digits; store labels such as Amazon codes can have 4 to 48 letters and digits, stored in capitals. A food with a label code cannot be offered to Open Food Facts |
| **Refresh from source** (web) / **Sync from source** (app) | Shown when you edit a food that has a provider source. Asks first, with an option to also update past diary entries, then syncs this one food right away by the same rules as [Sync from Source](/features/food/sync-from-source) and shows how many servings were updated and added. Unsaved changes in the form are discarded; the app closes the screen afterwards |
| **Quick Add (don't save to my food list for future use)** | Logs the food once, without keeping it in your library |
| **Unit Variants** | **Serving Size**, **Unit Type**, **Default** and **Auto-Scale**, then the nutrition for that amount |
| **Nutrition per 100 g** | **Calories (kcal)**, **Protein (g)**, **Carbohydrates (g)**, **Fat (g)**, then fiber, sugars, sodium and the rest |
| **Calculate from macros** | Fills calories from your values: 4 per gram of protein and carbs, 9 per gram of fat, 7 per gram of alcohol |
| **Share this food publicly** | Lets everyone search it. It starts from your default for new foods |
| **Unit Type → Use "My bottle"** | Type a unit that is not in the list, then give its size in g or ml, or press **Skip** to add it as a new unit row below, with empty nutrients to type for 1 of it. The row you typed in keeps its unit and nutrients |
| **Named portions → Add portion** | Adds a named size, such as **packet (150 g)** |
| **Notes** | Markdown notes you see each time you log the food |
| **Added sugars**, **Nutri-Score category**, **Fruit, vegetables & legumes (%)** | Inputs for the grade and warnings; see [Health Score](/features/food/health-score) |

**Calculate from macros** appears once a macro has a value. It changes nothing until you press it, so a label's own calorie figure stays as printed.

## Share publicly

A new food carries a **Share this food publicly** switch. It starts from your **Share new foods publicly** [default](/features/settings/preferences), and you can change it for each food. It applies to a food you save to your library; a quick-add food stays private.

## Named portions

Keep the label's reference serving and enter its nutrients. Then add a portion with a name and its size. The portion's nutrients follow from the reference: if 100 g has 120 kcal, a 150 g packet has 180 kcal. When you log the food, choose grams or the portion and type how many.

Typing a unit in the unit list and giving its size fills this list too. A unit name has at most 40 characters, no parentheses, and cannot repeat a unit the food already has.

A reference in grams needs a weight portion, and a reference in millilitres needs a volume one. The app cannot convert between the two without a density.

## Notes

A note can hold up to 4,000 characters. The editor has **Write** and **Preview** modes, with buttons for bold, italic, links, code and lists.

The note shows while you edit the food, and read-only while you log it. People you share your library with can read it, and only you can change it.

A diary entry has its own note. It is never copied from the food's note, and a note follows its entry when you copy the entry to another day.

## Try it first

1. Open **Foods**, press **Add New Food**, then **Custom Food**.
2. Type the **Food Name** and the calories for 100 g, with protein, carbs and fat.
3. Press **Calculate from macros** to fill calories from the macros, or leave your own figure.
4. Press **Add Food**.

You see the food in the Foods table with a **Private** badge until you share it.

If it does not work, check the **Food Name** and the unit you entered the numbers in: the form saves nothing without a name.


Next step: [Food Search](/features/food/food-search) to carry on from here.
