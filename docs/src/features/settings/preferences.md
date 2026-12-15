# Preferences

Units, formats and the defaults that shape how you log.

![The Settings page and its four tabs](/screenshots/settings/settings.png)

## Change a setting

1. Open **Settings → Profile & Account → Preferences**.
2. Change the rows you need.
3. Press **Save Preferences**.

The app then uses the new units and formats everywhere: the Diary, foods, workouts, goals and reports. The **Food logging** block saves as soon as you change it.

| Setting | What it does |
| --- | --- |
| Weight unit | Kilograms, pounds, or stone and pounds |
| Measurement unit | Centimetres or inches, with the number of decimal places |
| Distance unit | Kilometres or miles |
| Energy unit | kcal or kJ. Stored as kcal and converted for display, so switching never changes your data |
| Glucose unit | mg/dL or mmol/L |
| Temperature unit | Celsius or Fahrenheit |
| Date format | Six layouts, such as 25/12/2024 or Dec 25, 2024 |
| Time format | 24-hour (14:30) or 12-hour |
| First day of the week | Sets the weeks in reports and challenges |
| Timezone | Used for every day boundary |
| Chart scale | Point or time spacing |
| Weight trend smoothing | 7-day average (default) or exponential, with a strength slider. Charts only; calorie targets are unaffected |
| Target bedtime | Draws the sleep target and sets the caffeine cutoff on the Diary |
| Item display limit | How many rows a list shows before it stops |
| Minimum logging level | How much the app logs, for support |
| Language | The interface language |
| Auto-scale OpenFoodFacts imports | Converts an imported product from per 100 g to its serving size |
| Auto-scale foods by default | The **Auto-Scale** box is already ticked when you edit a food |

## Food logging

These save at once.

| Setting | What it does |
| --- | --- |
| Starting quantity when logging a food | The serving's size (usually 100 g), the food's labelled serving, the amount you logged last time, or empty |
| Nutrient totals on the Diary | Eaten so far, left for today, or both |
| Share new foods publicly by default | The share switch on a new food starts on |
| Share new exercises publicly by default | The share switch on a new exercise starts on |

An amount you already typed is never replaced, and a food you edit from the diary keeps its own amount.

## Energy unit in detail

The unit applies everywhere energy appears: the diary and dashboard, foods and meals, workouts, goals, reports, the AI assistant, and on the phone the widgets and the watch apps. Fields where you type energy, such as a custom food's calories, a workout's calories burned, the fasting calorie threshold and BMR, take the value in your unit.

SparkyFitness always stores energy in kcal and converts it for display (1 kcal = 4.184 kJ). Switching back and forth never changes your logged data.

## Starting quantity, in full

| Choice | Where the amount begins |
| --- | --- |
| The serving's size | The food's own serving, usually 100 g |
| The food's labelled serving | The serving the label names, such as "1 slice (30 g)" or "cup, cooked", when the food has one |
| The amount I logged last time | The amount and unit you last used for that food. A food you never logged, one whose unit is gone, and an online food not saved yet start as usual |
| Empty, I type the amount | No amount at all. **Add** stays disabled until you type one above 0 |

A food you edit from the diary, a meal and a recipe import keep their own amount whatever you pick.

**The food's labelled serving** skips the 100 g or 100 ml reference and picks a serving with a real name, such as "slice (30 g)", "cup, cooked" or "oz, dry, yields". A serving with no name, such as "quantity not specified", does not count, and the food then starts from its usual serving.

**Share new foods publicly** and **Share new exercises publicly** set where the share switch starts. You can still change the switch for each item. A food you only log, without saving it to your library, always stays private, and existing items are not changed.

## Autoscaling Open Food Facts

**Auto-scale OpenFoodFacts imports** turns a product's per-100 g values into values for its labelled serving, so an imported product arrives ready to log. Leave it off and the product keeps 100 g as its base.

It is not the same as the **Auto-Scale** box in **Edit Food Details**. That box rescales one unit variant while you edit it, and it works on any food.

## Estimated blood alcohol

Three settings feed the [blood alcohol card](/features/diary/blood-alcohol): the distribution formula (Watson by default, also Widmark, Seidl, Forrest), the elimination rate (0.15 ‰/h by default, from 0.10 to 0.25) and the display unit (per mille, or percent). The card is always a rough estimate. Never use it to judge whether you are fit to drive.

If it does not work, a row goes back to its old value when you leave the section: press **Save Preferences** again, and remember that the **Food logging** rows save without it.

Next step: [Calculation Settings](/features/settings/calculation-settings) to turn your profile and these units into a calorie target.
