# Estimated Blood Alcohol

A rough curve of the alcohol you logged, for one day. It is a curiosity card: it shows how the alcohol rises and falls over time, never when you are fit to drive.

![The Estimated Blood Alcohol card with the curve for the day](/screenshots/diary/cards/blood-alcohol.png)

## The tiles

| Tile | What it shows |
| --- | --- |
| Estimated now | The level at this moment. Shown only on today |
| Estimated peak | The day's highest level, with the time it happened |

An **Estimated times** badge appears when a drink had no time and the card worked one out.

## The curve

Each drink is a dot on the curve. A hollow dot is a drink whose time was assumed. The legend names the line and the dots: **Estimated BAC**, **Now**, **Logged drink**, **Assumed time**.

**Drinks counted** under the curve lists each drink with its grams of alcohol.

## What it uses

- **Your drinks.** Every food or drink in the diary with an alcohol amount, at the time you logged it. An entry with no time of its own uses its meal's default time, or 12:00 when the meal has none, and the card marks those drinks as assumed. A drink from up to 72 hours before the selected day counts too while its level is above zero, so a late drink still shows the next morning.
- **Your body.** Sex, weight, height and age, as far as the chosen formula needs them.

## The formula

| Formula | Needs | How it works |
| --- | --- | --- |
| Watson (default) | Sex, weight, height, and age for men | Total body water from your body, turned into the distribution factor. [Watson et al. 1980](https://doi.org/10.1093/ajcn/33.1.27) |
| Widmark | Sex, weight | Fixed factors: 0.68 for men, 0.55 for women. [Overview: Posey & Mozayani 2007](https://doi.org/10.1385/FSMP:3:1:33) |
| Seidl | Sex, weight, height | A factor fitted from height and weight. [Seidl et al. 2000](https://doi.org/10.1007/s004140000154) |
| Forrest | Sex, weight, height | A factor from your body mass index. [Forrest 1986](https://doi.org/10.1016/S0015-7368(86)72491-2) |

The alcohol spreads through the water in your body, and the liver removes a fixed amount each hour, so the curve falls in a straight line. A formula that uses height and weight fits most people better than Widmark's fixed numbers, and none of them knows your body composition.

**Elimination rate** is how much the liver clears each hour, in per mille per hour (‰/h). 0.15 ‰/h is the default, and you can set any value from 0.10 to 0.25. Only change it if you have a reason to: a higher value does not make the estimate safer.

**Display unit.** The value shows in **Per mille (‰)** by default, the grams of alcohol per kilogram of blood used in Europe, or in **Percent (%)**, used in the United States, where 0.5 ‰ shows as 0.05 %. The value is always stored in per mille, so the unit only changes the display.

## What it needs

Your sex and date of birth in [User Settings](/features/user-settings), and your weight and height in [Check-In](/features/check-in).

When a value is missing, the card names it and offers **Set your … in your profile** or **Log weight and height in Check-In**. It never guesses. A weight and height that do not fit a real body give **Check measurements** instead of a number.

When the chosen formula does not fit your measurements, the card says so and uses Watson.

## Settings

The formula, the elimination rate and the unit (‰ or %) are in [Preferences](/features/settings/preferences).

::: danger Rough estimate only
The value comes from averages, not from your blood. Your real level can differ by 20% or more in either direction, because of food in your stomach, medication, liver function, how fast you drank and other factors.

Never use it to decide whether you are fit to drive, operate machinery or do anything else that needs you to be sober. For this reason SparkyFitness never predicts a time for your alcohol level. If you have been drinking, do not drive.
:::

## Show or hide it

By default, the card appears at the bottom of the website Diary and after the caffeine card on the app's Dashboard. On the website, **Customize layout** hides the **Estimated Blood Alcohol** widget. In the app, go to **Settings → App Settings → Dashboard → Dashboard pages** and tap the page you want to edit. Select **Blood Alcohol Estimate**, choose **Remove from page** and confirm. Tap **Done** to save. Keep at least one card on each page.

**Private.** Only you see this card. It does not show when you open someone else's diary. The **AI assistant and MCP server** can read it for you, with the same warning, and they never name a time when you reach zero.

**Health apps.** Only drinks logged in SparkyFitness count. Health Connect on Android has no alcohol data.

## Try it first

1. Log a drink as a food and set its **Time**.
2. Open the **Diary** and find the **Estimated Blood Alcohol** card.
3. Read **Estimated now** and **Estimated peak**.

You see a dot for the drink on the curve and the level rise at the time you set.

If it does not work, the card names what it needs: **Log weight and height in Check-In** or **Set your … in your profile**. Your sex and date of birth live in [User Settings](/features/user-settings).


Next step: [Caffeine](/features/diary/caffeine) to carry on from here.
