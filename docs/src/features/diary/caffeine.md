# Caffeine

How much caffeine is still in your body, and when it drops low enough for sleep.

![The Caffeine card with the curve for the day](/screenshots/diary/cards/caffeine.png)

The card is titled **Active Caffeine**. A day with no caffeine says **No caffeine logged for this day** and keeps its place in the layout.

## The three tiles

| Tile | What it shows |
| --- | --- |
| Active Now | The milligrams in your body now, with the half-life used, such as `5h half-life` |
| At Bedtime (22:30) | The milligrams left at your target bedtime, with a badge: **Minimal**, **Low**, **Moderate** or **High sleep impact** |
| Last Coffee By | The latest time another dose still fits under your threshold, or **Too late for another**, **Already over for tonight** or **Any time**. Under it: `For a 100mg dose`, or `Already past 100mg at bedtime` |

## The curve

Each dose adds to the curve, and the curve falls as your body clears the caffeine. A dashed line marks your threshold, a second one marks bedtime, and a marker shows the cutoff.

An **Estimated times** badge appears when a drink had no time and the card worked one out.

## Drinks counted

The chips under the curve list each drink with its time and its milligrams. Remove the drink on the meal card and the curve updates.

Caffeine that another app writes to Apple Health on its own, with no food or other nutrient, counts here and in the day's caffeine total. It is not listed on the meal cards and is not copied with a day, so it cannot be removed from the Diary. An entry you wrote a note on stays on its meal card like any other food.

## Settings

The half-life, the target bedtime and the threshold are in [Preferences](/features/settings/preferences).

This is an estimate from the numbers you log. It does not measure your body.

## Try it first

1. Log a coffee as a food, and set its **Time**.
2. Open the Diary and find the **Active Caffeine** card.
3. Hover the curve to read the level at a given hour.

You see **Active Now** and **At Bedtime** change as you log or remove a drink.

If it does not work, check the time on the entry: a drink with no time gets an assumed one, marked by the **Estimated times** badge, so the curve can sit in the wrong place.


Next step: [Water Intake](/features/diary/water-intake) to carry on from here.
