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

When calories are a target range, the ring shows the range and how much is left inside it, and the goal reads `1700–1900`.

When exercise calories are earned back, the goal shows the base plus the credit, with a line under it such as `2200 + 874 burned`.

A day moved by calorie cycling carries a badge: **High day +210** or **Low day −180**.

## Energy Burned Breakdown

The blue box lists what made up the burn:

- **Other Exercise**, or **Active Calories**, or **Steps: 8,400 = 320 kcal**, depending on what your device sends.
- **BMR**, marked **(Algorithm)** or **(Measured)**.

## Net energy and progress

**Net Energy** is what you ate minus what you burned, with the sum under it. In Device Projection mode the box shows **Projected TDEE** and **Goal Mode Target** instead, plus the source of the projection. **Daily Progress** is the share of the goal you have eaten.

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
