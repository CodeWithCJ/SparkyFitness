# Nutrition Summary

Your totals for the day against your goals, with a short trend under them.

![The Nutrition Summary card](/screenshots/diary/cards/nutrition.png)

<img src="/videos/nutrition-details.webp" alt="Press Details, then press a nutrient row to see the foods that added to it" style="display:block;margin:0 auto;width:793px;max-width:100%">

*Press **Details**, then press a nutrient to see the foods behind it, largest first.*

## The card buttons

| Button | What it does |
| --- | --- |
| <img src="/icons/list-filter.svg" width="20" height="20" alt="Details"> | **Details** opens **Daily Nutrient Breakdown** for the day, your custom nutrients included |
| <img src="/icons/clipboard-copy.svg" width="20" height="20" alt="Copy day"> | **Copy entire day to date**: pick a date, then every meal is copied to it |
| <img src="/icons/history.svg" width="20" height="20" alt="Copy yesterday"> | **Copy all from yesterday** adds the previous day’s meals to the date you are viewing |
| **Edit Goals** | Changes the goals for that date only |

Choose a different date to copy a whole day. All populated meals save together. For a single meal or help with an interrupted copy, see [Meals](/features/diary/meals#if-a-copy-is-interrupted).

## Reading a value

Each tile shows a total, a unit, one line of context and the nutrient name under it.

| You see | It means |
| --- | --- |
| **of 150g** | The goal is 150 g |
| **120–150g** | A target range. You want to land inside it |
| **5g over** | A maximum was passed |
| **left of 150g** | How much is left to reach a goal |
| A green tick | You are inside a maximum or inside a range |

The bar fills as you approach the goal. It turns red when a maximum is passed, and amber when a range is missed.

**Click a tile** to switch it between eaten, left and both. The choice is kept on your account.

## Details

**Daily Nutrient Breakdown** lists one row per nutrient, with the amount, the goal and a bar. Press a nutrient to see the foods that added to it, largest first. A nutrient with no food behind it says **No logged foods contributed to this nutrient today**.

## The trend

The small charts under the tiles show the last 14 days for each nutrient. To hide a nutrient, use [Nutrient Display](/features/settings/nutrient-display-settings).

## In the mobile app

The **Nutrients** card on the Dashboard is the app's version of this card.

| Control | What it does |
| --- | --- |
| **Details** | Opens **Nutrition Details** for the day |
| A nutrient | Opens that nutrient for the day on the Dashboard: the total, the goal and its **Top Sources**. Logged supplement doses are one source, **Supplements**. Foods are named until the rest is at most 10%, which shows as **Other**. At least three foods are always named, and a single food left over is named rather than shown as **Other** |
| A meal, under **Top Sources** | Narrows the sources to that meal |
| A food, under **Top Sources** | Opens the entries that make it up |
| An entry in an opened food | Opens that entry in the Diary |
| **7d**, **30d**, **90d** | Beside the day on that page: the chart and averages over a longer period |

**Choose the nutrients** in **Settings → App Settings → Dashboard → Dashboard Nutrients**. Every built-in nutrient has a switch, your custom ones follow, and the card shows exactly what is on. To change the order, drag them in [Nutrient Display](/features/settings/nutrient-display-settings) under **Mobile → Summary**.

**Salt** is worked out from sodium (sodium × 2.5) and shown in grams, as on European labels. Its goal is your sodium goal converted the same way, so there is nothing extra to log.

## Try it first

1. Press **Details** on the Nutrition Summary card.
2. Press a nutrient row in **Daily Nutrient Breakdown**.

You see the foods that added to that nutrient, largest first.

If it does not work, the row may be a nutrient no logged food reported: the panel then says **No logged foods contributed to this nutrient today**.


Next step: [Daily Calorie Goal](/features/diary/daily-calorie-goal) for the ring and the burn breakdown beside these tiles.
