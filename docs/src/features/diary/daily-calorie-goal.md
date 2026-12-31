# Daily Calorie Goal

This card shows how many calories you have left today, and where the goal comes from.

![The Daily Energy Goal card](/screenshots/diary/cards/energy.png)

## The ring

The ring shows the calories left, and three numbers sit under it.

| Number | What it means |
| --- | --- |
| eaten | Everything you logged today |
| burned | Resting burn plus activity. Hover it for the split |
| goal | The target for the day |

Under the ring, a line shows what's left to maintenance, such as `1950 kcal left to maintenance`, so you can see both while cutting. Maintenance is your burn for the whole day: resting burn for the whole day, workouts so far, and everyday activity so far or your usual amount, whichever is more. Your usual amount is the median of the last four weeks, or comes from your **Activity Level** until there's a week of it. With the Adaptive method and a settled Adaptive TDEE, maintenance is that TDEE. Past maintenance the line reads `320 kcal over maintenance`, and a finished day reads `under maintenance`. The **info** icon beside it says where the figure came from.

When calories are a target range, the ring shows the range and how much is left inside it, and the goal reads `1700–1900`.

When exercise calories are earned back, the goal shows the base plus the credit, with a line under it such as `2200 + 874 burned`.

With [Workout refuel](/features/settings/calculation-settings#workout-refuel) on, a line such as **+200 kcal from your workouts** shows what the day's workouts added to the goal.

A day moved by calorie cycling carries a badge: **High day +210** or **Low day −180**. With the [weekly calorie budget](/features/settings/calculation-settings#weekly-calorie-budget) on, a **Weekly budget** box shows what the week has used and why today's target moved, and the target steps below include it.

## Energy Burned Breakdown

The blue box lists what made up the burn:

- **Other Exercise**, or **Active Calories**, or **Steps: 8,400 = 320 kcal**, depending on what your device sends.
- **BMR**, marked **(Algorithm)** or **(Measured)**.

## Net energy and progress

**Net Energy** is what you ate minus what you burned, with the sum under it. In Device Projection mode the box shows **Projected TDEE** and **Goal Mode Target** instead. For today it also shows how the projection was built: resting burn for the whole day (from your device, or your BMR), workouts so far, and everyday activity (so far, or your usual amount if that's more). A line appears when your device has already counted more, since that is used instead. Earlier days show the projection's source. **Daily Progress** is the share of the goal you have eaten.

## Estimated fat change

When you have logged food and your burn is known, a line shows the day's estimated deficit and the body fat it roughly equals, such as `Estimated deficit: 320 kcal · ≈ 53 g body fat`. It includes resting burn. For today the line is a full-day estimate assuming you eat nothing more that day; a day with more food than burn shows only the estimated surplus. The estimate uses the same burn as maintenance, so the deficit matches what's left to maintenance. It uses 6,000 kcal per kg, the same value as the app's other weight-change estimates. Hover or focus the **info** icon beside the line (tap it in the app) for these details. It is a rough estimate, not medical advice. The line is hidden on a day with no logged food.

## How today's target is calculated

Press **How today's target is calculated** to see the work in steps. Each step shows a tag and a value, and opens to show its numbers.

| Step | What it shows |
| --- | --- |
| 1. Resting metabolism (BMR) | The formula, the values it used, and the result |
| 2. Body fat percentage | The method, the formula and the result. **No measurement** when you have none |
| 3. Adaptive TDEE (expenditure) | Only when the method is adaptive: the measured burn and its confidence |
| Daily calorie goal | The baseline, the goal adjustment, and the safety floors |

The safety floors stop a goal from going too low: your resting metabolism, a clinical absolute floor, and an effective floor. The last step gives the target for the day.

## When the profile is incomplete

A red **Profile Incomplete** box appears when the resting burn cannot be worked out. It names what is missing and offers **Update Profile**, or **Enter Measurements** when the formula needs your body fat.

## Changing the goal

**Edit Goals** on the [Nutrition Summary](/features/diary/nutrition-summary) card changes the goal for today only.

The goal follows [Calculation Settings](/features/settings/calculation-settings). With calorie cycling on, an active weekly plan replaces the baseline for that day.

A goal that looks too high or too low comes from those settings. The safety floor there raises a target that is too low, so a cut can look like it did nothing.

## Try it first

1. Open the **Diary** and find the **Daily Energy Goal** card.
2. Press **How today's target is calculated**.
3. Open a step, such as **1. Resting metabolism (BMR)**.

You see the numbers behind the goal, and the last step gives today's target.

If it does not work, look for the red **Profile Incomplete** box: it names the missing value and offers **Update Profile**, or **Enter Measurements** when the formula needs your body fat.


Next step: [Calculation Settings](/features/settings/calculation-settings) to carry on from here.
