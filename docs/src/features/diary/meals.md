# Meals

Each meal has its own card on the Diary: the foods you logged in it, their times, and the meal's totals.

![A meal card with its buttons](/screenshots/diary/cards/breakfast.png)

## The buttons on the card

| Button | What it does |
| --- | --- |
| <img src="/icons/utensils.svg" width="20" height="20" alt="Fork and knife"> | Opens the food search for this meal. Its tooltip is **Add Food to**, and the dialog is titled **Add Food to Breakfast** |
| <img src="/icons/clock.svg" width="20" height="20" alt="Clock"> | Sets the time of the entries. Shown only when the meal has an entry |
| <img src="/icons/clipboard-copy.svg" width="20" height="20" alt="Clipboard"> | Copies this meal's entries to another date and meal type. The tooltip says **Copy entire day to date** |
| <img src="/icons/users.svg" width="20" height="20" alt="People"> | Opens **Copy Food with Family**: **Copy From Family** pulls a family member's food in, **Copy To Family** pushes this meal out |
| <img src="/icons/history.svg" width="20" height="20" alt="History arrow"> | Copies this meal from yesterday |
| <img src="/icons/circle-plus.svg" width="20" height="20" alt="Plus circle"> | Turns the meal into a saved meal you can log again. Its tooltip is **Create Meal from Diary** |

The title shows `from 07:30` when the meal has a start time, then the calories against the meal's target.

The fork and knife opens the food search for that meal. Both steps, and every option in them, are on the [Adding Food](/features/diary/adding-food) page.

## Set the time for the meal

**The clock** opens **Set time for entries**.

![Set time for entries](/screenshots/diary/meal-set-time.png)

Tick the entries, set **Time (optional)**, then press **Apply**. **Select all** ticks every entry, **Clear** empties the time, and **Cancel** closes without change. **Apply** stays grey until you tick an entry and set or clear a time. The time places the entry on the [caffeine](/features/diary/caffeine) and [blood alcohol](/features/diary/blood-alcohol) curves.

## Copy this meal to another day

**The clipboard** opens **Copy Food Entries**.

![Copy Food Entries](/screenshots/diary/meal-copy-day.png)

| Control | What it does |
| --- | --- |
| **Copy to** | Switches the date between **Today** and **Tomorrow**. Press neither and the **Target Date** calendar sets it |
| **Target Date** | Any date. The calendar picks it |
| **Meal Type** | The meal that receives the entries. It starts at the meal you pressed |
| **Cancel** / **Copy** | Leaves without change, or writes the entries to that date and meal |

Ignore the tooltip. Only this meal moves.

## One entry

| Control | What it does |
| --- | --- |
| Picture | Opens the image viewer |
| <img src="/icons/pencil.svg" width="18" height="18" alt="Pencil"> | Changes the amount, the unit or the time |
| <img src="/icons/copy.svg" width="18" height="18" alt="Copy"> | Copies this food to another date. A logged meal has no copy button |
| <img src="/icons/trash-2.svg" width="18" height="18" alt="Bin"> | Deletes the entry |

A row also shows the brand, the serving, the time, **From Plan** for a planned meal, a **GI** badge when glycemic index is shown, and allergen badges.

## The rest of the card

The total row at the bottom of the card adds every entry, and its label carries the meal name: **Breakfast Total:**, **Lunch Total:** and so on. Which nutrients appear follows **Settings → Nutrient Display**.

An empty meal shows **Nothing logged yet, add food**; press it to open the same search.

The start time of each meal is set in **Settings → Custom Meals → Meal Categories**, and the diary picks the meal from the time you log. The eye icon there hides a meal from the Diary; its history stays.

## Suggested meal times

When you log a food, the app picks the meal whose **Default Time** is the latest one at or before the current time. That time starts the meal's window, and the window runs until the next meal's time.

With **Snacks** at 5:00 PM and **Dinner** at 7:00 PM, food logged between 5:00 PM and 6:59 PM goes to Snacks, and food logged at 7:00 PM or later goes to Dinner.

Set the times in **Settings → Custom Meals** on the web, or **Settings → Food Settings → Suggested Meal Times** in the phone app. [Custom Meals](/features/settings/custom-meals) covers the delete choices.

## Importing a recipe as a meal

**Import recipe ingredients** in your meals library turns a Mealie, Tandoor or Norish recipe into a normal editable meal. Review the ingredient-to-food matches and the amounts for the whole dish. See [recipe ingredient meals](/features/settings/external-providers#recipe-ingredient-meals) for setup, AI suggestions and Mealie nutrition sync.

A portion works by servings or by the finished cooked weight. A dish of **2,400 kcal** that weighs **1,800 g** after cooking gives **600 kcal** for a **450 g** portion. Enter the cooked weight without the pot during the import, and the grams you ate when you log it. Cooking water changes the portioning weight; the ingredients set the calories.

You can change the amounts or swap a food for the next cooking session. Past diary entries keep the nutrition they were saved with, and your local changes never rewrite the source recipe.

## Custom meals

A custom meal groups foods you already logged, so you add them together instead of one by one. Build it on [Custom Meals](/features/settings/custom-meals) and log it from the food search.

## Delete a meal category

Custom meal categories can be deleted in **Settings → Custom Meals** on the web. The four system categories (Breakfast, Lunch, Dinner, Snacks) cannot be deleted, only hidden.

A category you never used is removed at once. If something still uses it, a dialog lists what is affected (diary entries, logged meals, planned items and meal plan template items) and offers two choices:

- **Move items and delete** moves everything to a category you pick. Nutrition, dates and times stay the same, so daily totals do not change. This is the safer choice.
- **Delete everything** removes those records and their logged nutrition for good. This cannot be undone.

If someone who shares your diary has entries in that category, the delete is refused until those are cleared, because the entries are not yours to remove.

::: info
If you only want the category out of your Diary, hide it with the eye icon instead. Hiding keeps all history.
:::

## Try it first

1. Press the clock on a meal card with entries.
2. Tick the entries and set **Time (optional)**.
3. Press **Apply**.

You see the time under each entry, and the caffeine and blood alcohol curves use it.

If it does not work, check that **Apply** is dark: it stays grey until an entry is ticked and a time is set or cleared.


Next step: [Nutrition Summary](/features/diary/nutrition-summary) to carry on from here.
