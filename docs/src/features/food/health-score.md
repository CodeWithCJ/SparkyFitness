# Health Score

Nutri-Score is a European label, so the badge is off by default. Turn on **Nutri-Score** in **Settings → Features** (separately on the website and in the mobile app) to see a grade from A to E on foods, calculated per 100 g or 100 ml with the 2023 algorithm.

![Foods with their Nutri-Score grades and Brazil front-of-pack warnings](/screenshots/food/cards/health-score.png)

## Where the grade comes from

A food imported from Open Food Facts shows the grade Open Food Facts publishes, as long as the default serving still has Open Food Facts' calories, fat, saturated fat, sugars, sodium, protein and fiber, the same fruit, vegetable and legume share, and the same Nutri-Score category. Change one of those and SparkyFitness scores the food from its own values instead; other nutrients, such as cholesterol, leave the published grade alone.

SparkyFitness keeps the Open Food Facts grade only after it has checked the product with Open Food Facts when the food is saved. If that check fails (Open Food Facts is down or slow, no longer lists the product, or you have no active Open Food Facts source), the food is saved without the published grade and SparkyFitness scores it from its own values.

A food scored by SparkyFitness gets no grade when:

* it lacks calories, sugars, saturated fat or sodium (or total fat for oils and nuts);
* its default serving has no per-100 basis ("piece", "serving");
* every nutrient is zero, as in a zero-calorie drink;
* it is a solid whose default serving is in a volume unit, or a Beverage whose default serving is in a mass unit. Only the default serving is scored, so give a solid a mass unit and a drink a volume unit.

## The fields

| Field | What it does |
| --- | --- |
| **Fruit, vegetables & legumes (%)** | Share of the food made of them. Feeds the grade; empty scores as 0, as the Nutri-Score rules do |
| **Nutri-Score category** | General (default), Beverage, Fat, oil & nut, Cheese or Red meat. Picks the scoring table; a drink in ml is only scored as a beverage when you choose Beverage. Open Food Facts imports set it from the product's categories |
| **Added sugars (g per serving)** | Not part of the grade. Used by the front-of-pack warnings and shown in totals, reports and goals. Leave it empty when the label does not state it: empty means unknown, and daily totals count unknown as 0, so they are a lower bound |

The food CSV import takes `added_sugars` (per serving row), `fruit_veg_legume_percent` and `nutri_score_category` (`general`, `beverage`, `fat_oil_nut`, `cheese` or `red_meat`). A missing column or blank cell is stored as unknown, and an overwrite import keeps the stored value then. A published grade never comes from a form or a CSV.

## Front-of-pack warnings

**Settings → Preferences → Front-of-pack warnings** (mobile: **Settings → App Settings**) adds a country's "high in" warnings beside the grade: Brazil (ANVISA), Chile or Mexico. They only say whether a food crosses that country's thresholds; they cannot see whether a product is packaged or which ingredients were added. Added-sugar warnings appear only when the food has an added sugars value.

Next step: [Custom Food Form](/features/food/custom-food-form) to fill these fields in.
