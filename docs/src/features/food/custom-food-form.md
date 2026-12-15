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
| **Barcode** | Optional. **Scan** reads one; standard barcodes are 8 to 14 digits |
| **Quick Add (don't save to my food list for future use)** | Logs the food once, without keeping it in your library |
| **Unit Variants** | **Serving Size**, **Unit Type**, **Default** and **Auto-Scale**, then the nutrition for that amount |
| **Nutrition per 100 g** | **Calories (kcal)**, **Protein (g)**, **Carbohydrates (g)**, **Fat (g)**, then fiber, sugars, sodium and the rest |
| **Calculate from macros** | Fills calories from your values: 4 per gram of protein and carbs, 9 per gram of fat, 7 per gram of alcohol |
| **Share this food publicly** | Lets everyone search it. It starts from your default for new foods |
| **Named portions → Add portion** | Adds a named size, such as **packet (150 g)** |
| **Notes** | Markdown notes you see each time you log the food |

**Calculate from macros** appears once a macro has a value. It changes nothing until you press it, so a label's own calorie figure stays as printed.

## Share publicly

A new food carries a **Share this food publicly** switch. It starts from your **Share new foods publicly** [default](/features/settings/preferences), and you can change it for each food. It applies to a food you save to your library; a quick-add food stays private.

## Named portions

Keep the label's reference serving and enter its nutrients. Then add a portion with a name and its size. The portion's nutrients follow from the reference: if 100 g has 120 kcal, a 150 g packet has 180 kcal. When you log the food, choose grams or the portion and type how many.

A reference in grams needs a weight portion, and a reference in millilitres needs a volume one. The app cannot convert between the two without a density.

## Notes

A note can hold up to 4,000 characters. The editor has **Write** and **Preview** modes, with buttons for bold, italic, links, code and lists.

The note shows while you edit the food, and read-only while you log it. People you share your library with can read it, and only you can change it.

A diary entry has its own note. It is never copied from the food's note, and a note follows its entry when you copy the entry to another day.

## Health score

Nutri-Score is a European label, so the badge is off by default. Turn on
**Nutri-Score** in **Settings → Features** (separately on the website and in
the mobile app) to see a grade from A to E on
foods, calculated per 100 g or 100 ml with the 2023 algorithm. Foods imported
from Open Food Facts use the grade Open Food Facts publishes when it has one
and the saved nutrients match its product; a food whose values were changed
before saving is scored from its own values. A food scored by SparkyFitness
gets no grade when it lacks calories, sugars, saturated fat or sodium
(and total fat for oils and nuts), when its serving unit has no per-100 basis
("piece", "serving"), when every one of its nutrients is zero (a zero-calorie
drink with no sugar, fat, sodium, protein or fiber), or when it is a solid whose
default serving is measured in a volume unit: only the default serving is
scored, so a gram weight on another serving does not help. Give the default
serving a mass unit.

Three optional fields feed the score:

* **Added sugars (g per serving)** — a nutrient like sugars, stored per
  serving on each serving size and in diary entries, so it also appears in
  daily totals, reports and nutrient goals. Leave it empty when the label does
  not state it; an empty value is unknown, never "no added sugar". Daily totals
  count unknown entries as 0, so the figure is a lower bound.
* **Fruit, vegetables & legumes (%)** — the share of the food made of them. An
  empty value scores as 0, as the Nutri-Score rules do.
* **Nutri-Score category** — General (the default), Beverage, Fat, oil &
  nut, Cheese or Red meat. It picks the table the score uses (Cheese always
  counts its protein, Red meat caps protein at 2 points); a drink measured in
  ml is not scored as a beverage unless you choose Beverage. Open Food Facts
  imports set it from the product's categories.

The food CSV import accepts `added_sugars` (per serving row),
`fruit_veg_legume_percent` and `nutri_score_category` columns. The category
column takes `general`, `beverage`, `fat_oil_nut`, `cheese` or `red_meat`, not
the labels shown in the form. A missing column or a blank cell is stored as
unknown, and an overwrite import keeps the stored value in that case. The grade published by Open Food Facts is never taken from
a form or CSV: only an import from Open Food Facts itself can set it.

Under **Settings → Preferences → Front-of-pack warnings** (in the mobile app,
**Settings → App Settings → Front-of-pack warnings**) you can also show a
country's "high in" warnings next to the grade: Brazil (ANVISA), Chile or
Mexico. They report whether a food crosses that country's thresholds; they do
not know whether a product is packaged or which ingredients were added, which
the regulations also take into account. The added-sugar warnings only appear
when the food has an added sugars value.

## Try it first

1. Open **Foods**, press **Add New Food**, then **Custom Food**.
2. Type the **Food Name** and the calories for 100 g, with protein, carbs and fat.
3. Press **Calculate from macros** to fill calories from the macros, or leave your own figure.
4. Press **Add Food**.

You see the food in the Foods table with a **Private** badge until you share it.

If it does not work, check the **Food Name** and the unit you entered the numbers in: the form saves nothing without a name.


Next step: [Food Search](/features/food/food-search) to carry on from here.
