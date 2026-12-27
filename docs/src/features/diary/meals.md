# Meals

Each meal has its own card on the Diary: the foods you logged in it, their times, and the meal's totals.

![A meal card with its buttons](/screenshots/diary/cards/breakfast.png)

## The buttons on the card

| Button | What it does |
| --- | --- |
| **Select** | Shows checkboxes beside diary entries. In the mobile app, press and hold a row to start selecting |
| <img src="/icons/utensils.svg" width="20" height="20" alt="Fork and knife"> | Opens the food search for this meal. Its tooltip is **Add Food to**, and the dialog is titled **Add Food to Breakfast** |
| <img src="/icons/clock.svg" width="20" height="20" alt="Clock"> | Sets the time of the entries. Shown only when the meal has an entry |
| <img src="/icons/clipboard-copy.svg" width="20" height="20" alt="Clipboard"> | **Copy meal to date** copies this meal to a date and meal type you choose |
| <img src="/icons/users.svg" width="20" height="20" alt="People"> | Opens **Copy Food with Family**: **Copy From Family** pulls a family member's food in, **Copy To Family** pushes this meal out |
| <img src="/icons/history.svg" width="20" height="20" alt="History arrow"> | Copies this meal from yesterday |
| <img src="/icons/circle-plus.svg" width="20" height="20" alt="Plus circle"> | Turns the meal into a saved meal you can log again. Its tooltip is **Create Meal from Diary** |

The title shows `from 07:30` when the meal has a start time, then the calories against the meal's target.

The fork and knife opens the food search for that meal. Both steps, and every option in them, are on the [Adding Food](/features/diary/adding-food) page.

## Copy, move or delete selected entries

**Select** the rows you want. A logged meal counts as one row and includes all its ingredients.

| Action | What it does |
| --- | --- |
| **Copy** | Adds the checked rows to the date and meal you choose. The originals stay in place |
| **Now** | Sets the date to today and the eaten time to the current time. Check the suggested meal before pressing **Copy** |
| **Move** | Changes the date or meal and keeps the original eaten times |
| **Delete** | Shows the number of rows before you confirm. To undo a mistaken copy, select the new rows on the destination day |
| **Cancel** | Leaves selection mode without changing the diary |

Each successful copy clears the selection. To log more of yesterday’s breakfast later, select another set of rows and use **Now** again.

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
| **Set eaten time to the current time of day** | Uses the current clock time on the chosen date. Leave it off to keep the original times |
| **Cancel** / **Copy** | Close the dialog or add the entries. Pick a different date or meal to enable **Copy** |

The source stays in your diary. On your phone, **Several days** copies a meal to up to 31 dates. **Copy from yesterday** lets you select meals or copy the whole day.

### If a copy is interrupted

All selected meals and dates save together. The result shows how many meals were copied and how many were skipped because they were empty. If a write fails, none of the selected meals are added.

If the reply goes missing, try copying the same meal again in the same app session. Even if you select just one of the original dates, you can choose what to do.

| Choice | What it does |
| --- | --- |
| **Cancel** | Leaves your diary as it is so you can check it first |
| **Retry original copy** | Retries the full selection with its original time setting. If it already saved, you see the previous result without adding food again |
| **Start new copy** | Copies your current selection. This can add another serving |

After a page reload or an app restart, check the diary before copying again. If you see **Server update required**, nothing was sent. Whole meals need server v1.14.1 or later. Selected rows need a server that supports copying individual entries.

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

### Keeping a meal as a recipe

**Recipe book** is on by default. You can turn it off under **Settings → Features → Nutrition** separately on the website and in the mobile app. You can still edit, log, plan and share saved meals, import Mealie ingredients and use your shopping list. Turn it back on to see your recipe details again.

Any saved meal can also be a recipe. In the meal editor (web) or the meal form (mobile), the optional **Recipe** section adds:

- **Prep time** and **Cook time** in minutes. The total is shown on the meal.
- **Tags**, such as `dinner` or `vegetarian`. On the web meals library you can filter by tag, and a meal with recipe details shows a **Recipe** badge.
- A **Source link** to the page the recipe came from (it must start with `http://` or `https://`).
- **Steps** in order. Each step can have a section heading (for example **Sauce**) and a timer in minutes. Steps can be moved up and down or removed.

Nutrition still comes from the meal's ingredients, so a recipe can be logged, planned and shared like any other meal. Opening the meal shows the recipe under its ingredients. A meal without any recipe details looks and behaves exactly as before.

The meals library works as a recipe library. Each meal shows its photo, how many servings it makes, its energy and macros per serving and its total time. Filter it with the chips above the list: **Quick (20 min or less)** keeps recipes whose prep plus cook time is 20 minutes or less, **High protein** keeps recipes where protein gives at least 30% of the calories, and your most used tags follow. In the mobile app the library is under **Library → Meals**, or you can turn on the **Recipes tab** in **Settings → Features** to have it in place of the Library tab.

Opening a recipe shows **Cook for** with the number of servings it makes. Use **−** and **+** to see every ingredient amount for a different number of servings, for example to double a recipe or cook a single portion. This only changes the amounts shown while you cook: the saved recipe, its nutrition per serving and what you log stay the same, and **Reset** goes back to the saved yield.

### Cook mode

A recipe with steps has **Start cooking** next to its steps (in the app on the meal's page, on the web when you view the meal). Cook mode shows one step at a time in large type, with **Previous** and **Next**, and keeps the screen on while it is open. A step with a timer, either one you saved with the step or a time written in it ("bake for 20 minutes"), has **Start timer**; several timers can run at once, and each running one shows at the top so you can jump back to its step. When a timer runs out you hear the rest-timer sound; in the app you also get a notification if you have left it. **Ingredients** lists the amounts for the number of servings you choose there, and you can tick each one off as you go. Nothing in cook mode changes the saved recipe.

### Shopping list

**Add ingredients to shopping list** on a saved meal (in the app on the meal's page, on the web when you view the meal) puts its ingredients on your shopping list at the amounts for the servings it makes. You can also type a line yourself, such as `2 l milk` or `bread`; the amount and unit are read from what you type. A line for the same food, or with the same name, in the same unit is added to the one already on the list rather than listed twice, so two recipes that both use onions give one onion line. Lines you have already ticked are left alone.

Open the list from **Library → Shopping list** in the app or **Shopping list** in the web meals library. Tick lines as you shop; ticked lines move to **In the basket**, and **Clear ticked** removes them. **Clear list** empties it. In the app the list stays readable without a connection, showing the copy last loaded. The list is yours alone: it is never shared with family members, and a list holds at most 500 lines.

Recipes imported from Mealie arrive with their steps, prep and cook times, tags and categories, and source link filled in.

### Meal planner

The meal plans area has two tabs. **Planner** plans real days, as far ahead as you like; **Repeating** holds the weekly repeating plans, which work as before.

In the planner you see a week at a time (it starts on the first day of the week from your settings) and can go back or forward a week, or jump to any date on the web. Add a saved meal or a food with its amount to a day's breakfast, lunch, dinner or any of your meal types, or, on the web, a short note such as "Eating out". On the web, **Add to plan** on a saved meal plans it on a day you choose. Each day shows the energy planned against that day's goal.

Planning logs nothing. Choose **Log** on a line, or **Log day**, to add the planned meals and foods to your diary on that day; each line can be logged only once and shows a tick after. Notes are never logged.

- **Copy last week** copies the previous week's lines into the week on screen, as plans again, not logged.
- **Fill from a repeating plan** adds each weekday's meals from one of your repeating plans to the week on screen.
- **Add week to shopping list** adds the ingredients of the week's planned meals, at the amounts planned, and the planned foods to your [shopping list](#shopping-list).

### Importing a recipe from a link, text or a photo

Choose **Import a recipe** in the meals library (web) or **Link, text or photo** on the import card of the recipe library (mobile), then:

- **Web link**: paste the address of a recipe page. Your SparkyFitness server opens the page, so the recipe site sees your server rather than your browser or phone. Most recipe sites publish their recipe as structured data (schema.org), which is read directly. A page without it is read by your AI service, if you have one set up. Addresses on a private network are refused unless you are an administrator.
- **Paste text**: paste the ingredients and steps from anywhere. Your AI service reads them.
- **Photo**: take or choose a photo of a cookbook page or recipe card (up to 10 MB). Your AI service reads it.

In the mobile app, **Add Food** and **Find food** open an **Add ingredient** sheet over the meal editor. Before you type it lists your recent foods; as you type it searches your saved foods. Pick a food, choose one of its saved servings and the amount, and choose **Add to meal**. For a line from an imported recipe the amount is filled in from the line when its unit can be converted (grams to kilograms, teaspoons to tablespoons, or a plain count as that many servings). The barcode button and **Search online sources or create a food** open the full food search. The meal editor shows energy per serving (or for the whole meal, for one serving) and a bar for each macro with its share of the energy, on the web too.

Nothing is saved yet. The meal editor opens with the name, description, servings, steps, times, tags, source link and photo filled in, and an **Ingredients to match** list holding each ingredient line from the recipe. Choose **Find food** on a line to search your foods with its name (on the web the amount from the line is filled in too); the line goes away once a food is added for it. Skip lines that need no food, such as water or salt to taste. Nutrition comes only from the foods you add, so check the amounts, then save the meal as usual.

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
