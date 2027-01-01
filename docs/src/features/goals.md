# Goals

Your targets for the day, the weight you are heading for, and the sets of targets you keep for later.

![The Goals page: goal weight and the daily nutrition goals](/screenshots/goals/goals.png)

**Goals** is in the top bar. It holds four blocks: **Goal Weight**, **Reset Onboarding**, the daily **Goals** themselves, **Goal Presets** and **Weekly Goal Plans**. The badge beside the title, **Cascading Goals**, means a saved preset can be applied to one date without changing your everyday targets.

## Set your daily goals

1. Open **Goals** in the top bar.
2. Type the calories, and pick **g**, **%** or **g/kg** for each macro.
3. Add the other nutrients you track, such as fibre or sodium.
4. Set **Daily Steps Goal** if you want a step target.
5. Press **Save Goals**.

You see the new target on the Diary at once: the calorie card, the macro bars and the goal progress on every nutrient.

| Field | What it does |
| --- | --- |
| Calories | The day's energy target. It starts from your profile and your goal in [Calculation Settings](/features/settings/calculation-settings) |
| Macros | Protein, carbs and fat. Each takes its own unit |
| Other nutrients | Any nutrient, fixed or custom. Which ones appear is set in [Nutrient Display](/features/settings/nutrient-display-settings) |
| Daily Steps Goal | A step target for the day. The Diary fills towards it |
| Use Garmin's daily step goal | Shown while Garmin is connected. Each day uses the step goal Garmin set for it, so an auto goal that changes every day is followed. Days without one, such as today before the first sync, use your **Daily Steps Goal** |
| Save Goals | Saves the values for today and for the days after it |

### The three macro units

| Unit | What it means                                                       |
| ---- | ------------------------------------------------------------------- |
| g    | A fixed number of grams a day                                       |
| %    | A share of the calorie goal. Three percentages must add up to 100   |
| g/kg | Grams per kilogram of body weight. Set the **Reference Weight** too |

With g/kg, a **Reference Weight** field appears. It starts from your latest weigh-in, and **Use latest weigh-in** brings it up to date. Turn on **Auto-update g/kg macro goals after weigh-ins** in [Calculation Settings](/features/settings/calculation-settings) and the targets follow every new weigh-in.

## Goal Presets

A preset is a full set of targets with a name, kept for later. Use one for a training day, a rest day, a cut or a holiday.

1. Press **Create New Preset** in the **Goal Presets** block.
2. Give it a **Preset Name**, such as `Training day`.
3. Fill the calories, the macros and the other nutrients.
4. Press **Save**.

Each preset then has its own row: its name, the calories and the three macros, and two buttons.

| Button | What it does                                                          |
| ------ | --------------------------------------------------------------------- |
| Edit   | Opens the preset with its values filled, so you can change one number |
| Delete | Removes the preset. It asks you to confirm first                      |

With no preset saved, the block reads **No goal presets defined yet. Create one to get started!**

### Apply a preset to one day

Open the Diary, press **Edit Goals** on the calorie card, and pick the preset in **Apply Preset**. Then press **Save for this Date**. Only that date changes; your usual targets stay as they are. The same dialog holds **Meal Calorie Distribution**, which splits the day's calories across your meals.

## Weekly Goal Plans

A weekly plan gives each weekday its own preset, so the week repeats by itself. The app marks the block **Weekly Goal Plans (WIP)**, so expect changes.

![The Create New Weekly Goal Plan dialog: a preset for each day](/screenshots/goals/weekly-plan.png)

1. Press **Create New Plan**.
2. Give it a **Plan Name** and a **Start Date**. An **End Date (Optional)** closes it later.
3. Pick a preset for each day of the week.
4. Leave **Active Plan** on **Yes** to start it, or on **No** to keep it for later.
5. Press **Save Weekly Plan**.

A stopped or finished plan keeps its row, with **Active** beside it, and **Edit** and **Delete** buttons.

## Diet Phases

A **diet phase** plan changes your Goal Mode by date: for example a 12-week cut, two weeks of maintenance, then another cut. Plan it under **Goals → Diet Phases** on the web or **Settings → Goals → Diet phases** in the mobile app.

![The Diet Phases section with a current maintenance phase and a later cut](/screenshots/goals/cards/diet-phases.png)

Each phase has:

- **A type and weekly rate:** lose, maintain or gain, with the same weekly weight change you set in [Goal Mode → Weekly weight change](/features/settings/calculation-settings#weekly-weight-change) (kg, g, lb or st + lb per week, up to 2 kg). Maintenance has no rate.
- **A start date and an end:** a last day, or a number of whole weeks counted from the start day (4 weeks from Monday 5 January ends on Sunday 1 February).
- **An optional target weight (loss and gain only):** the phase ends as soon as your smoothed weight trend (the same trend the weight chart shows: the 7-day average, or the exponential smoothing you chose in Calculation Settings) reaches it, at or below the target for a loss phase, at or above it for a gain phase. A phase can also run with only a target and no end date, until the trend gets there. It ends on the day SparkyFitness sees the trend reach the target (when you log or sync a weight, or when the plan or a day's calorie target is next loaded), never earlier, so weighing in late cannot change a day you already logged.

While a phase covers a day, it **replaces your Goal Mode** for that day with **Weekly weight change** at the phase's rate. Everything else in Calculation Settings still applies as you set it: the calculation method (Adaptive or Manual), the daily calorie goal adjustment mode, the safety floor and calorie cycling. Days outside every phase, including gaps between phases, use your Goal Mode from Calculation Settings. With no phases planned, nothing changes.

**Controls** (Goals page; the mobile app has the same actions on its phase screens):

- **Add phase** opens the phase form. Fill in the type, rate, start, end and optional target weight, then press **Save**. The whole plan is checked together, and a refused save says why (overlap, no end, or a change to past days).
- **Edit** on a phase opens the same form. A phase that has started can only change its end.
- **End today** stops a running phase today. Days before today keep their targets.
- **Delete** removes a phase that has not started.

**Rules for a plan:**

- **Phases cannot overlap.** Each day belongs to at most one phase. A phase with only a target weight (no end) must be the last one.
- **Past days keep their targets.** A phase that has started can only change its end: you can end it today (or yesterday) or move its end later, but not change its type, rate or start, or delete it. New phases start today or later. This keeps every logged day on the target it was logged against, like every other calculation setting.

The Goals page shows the current phase, the days left in it and what comes next, and warns you three days before a phase starts or ends. Calculation Settings notes when a phase sets your Goal Mode today; its live preview still shows the Goal Mode chosen there, while the Diary shows today's target with the phase. The AI assistant can read your plan ("Which diet phase am I in?"), but phases are edited on the Goals page.

### How phases, weekly plans, presets and calorie cycling fit together

For each day, in this order:

1. **The day's base goal** comes from a goal set for that exact date, else from an active [weekly goal plan](#weekly-goal-plans) (its preset for that weekday), else your daily goals. Phases do not change it.
2. **Goal Mode** comes from the diet phase covering the day, else from Calculation Settings. It adjusts the base goal as described in [Goal Mode](/features/settings/calculation-settings#_4-goal-mode-caloric-deficits).
3. **Calorie cycling** then spreads the result over the week, unless a weekly plan sets the day (cycling is paused on those days).

So a weekly plan and a diet phase work together: the plan picks the numbers you start from on each weekday, and the phase picks how much to add or cut.

---

## Keeping weight off

Once your Goal Mode is maintenance (also through a diet phase), you can pick a **range to stay in**. It is offered at 3% either side of your weight trend, and you can change it. **No thanks** turns the question off.

![The weight report with the heads-up card for a trend above the range](/screenshots/goals/cards/maintenance-range.png)

You find the range on the **Goals** page, and on the web Reports → Measurements weight chart it is a light band. The mobile app shows the same card on the Dashboard and the Measurements report.

| What you see               | When                                                                                                     |
| -------------------------- | -------------------------------------------------------------------------------------------------------- |
| Pick a range to stay in    | You are maintaining and have not picked or declined a range                                              |
| A heads-up above the range | Your smoothed trend has been above it for 7 days, with at least 5 weigh-ins in the last 14               |
| A note below the range     | The same, below it. It suggests telling your doctor if you were not trying to lose                       |
| **See my last 4 weeks**    | On the heads-up above: average calories, days logged, steps and workout days, against the 4 weeks before |
| **Change my range**        | Edits both ends                                                                                          |
| **Not now**                | Hides the card for 30 days, sooner only if the trend moves another 1.5%                                  |
| In your range for N months | On the first day of a month, after a full month inside                                                   |

A single weigh-in never counts, and with too few weigh-ins nothing is said. The card stays quiet if your body fat readings show it steady or down, if you are under 18, during a pregnancy and for 12 months after one unless you save a range since. It never suggests losing weight to someone who is underweight, or towards a goal weight that would be. If you stopped a weight-loss medicine that you track, the heads-up adds that some gain is common after stopping. Your calorie target is never changed.

---

## Goal weight

The weight you are working towards. Enter it in your unit and press **Save goal weight**; **Clear** removes it. The Diary's [Weight](/features/diary/weight) card draws it as a dashed line and uses it for the projected date. On the website the goal weight, its target date and **Clear** have their own buttons. In the mobile app they are saved with the rest of your goals when you tap **Save** at the top of Settings → Goals: **Clear** empties the field and **Remove date** drops the date, and neither takes effect until you tap **Save**. The mobile Weight chart uses it for the dashed goal line and the projected goal date. To aim for a body composition instead, see [Body Fat Goal](#body-fat-goal).

The aim and the pace are separate: the weekly change is set in [Calculation Settings → Goal Mode](/features/settings/calculation-settings), and it changes the calorie target, not the saved weight.

### Target date

You can also pick an optional **target date**: the day you want to reach your goal weight (web Goals page, and Settings → Goals in the app). The date never changes your calories on its own. Instead, SparkyFitness shows:

- **The pace the date needs**, for example "lose 0.5 kg a week (about 430 kcal a day under maintenance)", worked out from your current trend weight.
- **What your current calorie goal gives.** This covers every goal mode (Cut, High cut, Weekly weight change, Manual and the rest), using the same maintenance estimate as the weekly calorie review, plus the day that pace would reach your goal.
- **Ahead or behind**: how many days you are ahead of or behind a straight path from the day you set the goal to the target date.
- **Warnings, never blocks**: the same green, yellow and red pace thresholds as Calculation Settings (for loss: above 1% and 1.5% of body weight a week; for gain: 0.25% and 0.5%). The safe minimum is your real **safety floor** from [Calculation Settings](/features/settings/calculation-settings): with **Standard**, the higher of your resting metabolic rate and the clinical minimum (1,500 kcal for men, 1,200 for women); with **Custom**, your own value; with **Disabled**, no floor. When the date would need calories under the floor, the earliest date reachable above it is shown.

When your setting is too slow, too fast, or points the wrong way, you can tap **Use … a week** to switch your calorie goal to **Weekly weight change** at that pace (or **Use High cut** when its pace is close). Nothing changes until you tap. If the pace would put calories under your safety floor, the calorie engine would raise the target back to the floor, so that pace is not offered: you see the warning and the earliest reachable date, and a **Use the fastest allowed** button for the fastest pace the floor permits. With the floor **Disabled** nothing holds the target back, so the warning is shown but the button for the pace stays. Once the date passes, you are asked to pick a new one; the date is never moved for you. When your trend reaches the goal, you are offered to switch the calorie goal to Maintain.

## Body Fat Goal

If you are doing body recomposition (losing fat while keeping or building muscle), your weight can stay flat while your body changes, so a goal weight alone does not show progress. Set a **Body Fat Goal** under **Goals**, next to Goal Weight, on the website or in the mobile app (Settings → Goals). Enter a percentage from 3% to 60%, to one decimal place. On the website it has its own **Save** and **Clear** buttons, like Goal Weight. In the mobile app it is saved with the rest of your goals when you tap **Save** at the top of the screen; empty the field and tap **Save** to remove it.

- **Charts**: the Body Fat % chart (website: Reports → Measurements; mobile: Reports → Measurements) draws the goal as a dashed line, shows your smoothed trend and weekly rate of change, and projects the date you will reach the goal at that rate. The projection uses the same smoothing and rules as the weight goal date: it needs about two weeks of readings and at least four of them, and says so when you are holding steady, moving away from the goal, or more than two years out.
- **Implied goal weight**: next to the goal, SparkyFitness estimates the weight that goal means if your lean mass stays the same: lean mass = weight × (1 − body fat %), and goal weight = lean mass ÷ (1 − goal body fat %). For example, 80 kg at 25% is 60 kg of lean mass, so a 15% goal means about 70.6 kg. It is labelled as an estimate: lean mass changes during a cut or a bulk, so treat it as a guide, not a target.
- **Measurement method**: body fat readings vary a lot between methods (smart scales, calipers, tape formulas, DEXA), and a bathroom scale can move several points from day to day with hydration. Compare readings from one method, taken the same way (for example, every morning before eating), and expect the trend, not any single reading, to tell you where you are.

The body fat goal does not change your calorie target; the weekly weight-change setting in Calculation Settings still does that. Like the goal weight, only you can change it, but someone with access to your reports sees it on your charts.

## Reset Onboarding

**Reset Onboarding** runs the setup questions again: sex, age, height, activity and goal. It ends with **Save as Goal Preset**, so the plan it works out is kept as a preset you can apply again, and it becomes your plan from that day.

## How a nutrient counts

**Settings → Nutrient Goal Direction** decides what progress means for each nutrient:

| Direction    | Shown as                                               |
| ------------ | ------------------------------------------------------ |
| Minimum      | More is better. The bar fills towards the goal         |
| Maximum      | A ceiling. Green under it, red with the amount over it |
| Target range | A band. Green inside, amber or red outside             |

## If it does not work

**Save Goals** and **Save** in a preset stay grey: a field is empty, or with percentages the three shares do not add up to 100. That is the one thing to check.

Next step: [Daily Calorie Goal](/features/diary/daily-calorie-goal) to see where the target shows on the Diary.
