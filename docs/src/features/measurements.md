# Measurements

The **Measurements** tab of the [Check-In](/features/check-in) page is where you log your body metrics. Everything you log here shows up as trend charts in [Reports](/features/reports).

## Built-in fields

For **Weight**, **Height**, **Neck**, **Waist**, **Hips**, and **Body Fat %**, a **Use Last** button appears whenever the field is empty and a previous value exists, so logging daily takes seconds:

| Field | Notes |
| --- | --- |
| **Weight** | In your preferred unit (kg or lbs) |
| **Height** | In cm or inches |
| **Steps** | Your daily step count |
| **Neck**, **Waist**, **Hips** | Tape measurements |
| **Body Fat %** | Enter it directly, or press **Calculate** to estimate it from your measurements (tick **Use Recent** to have the estimate fill missing fields with your latest values) |
| **Muscle Mass** | From a body-composition analyzer |
| **Bone Mass** | From a body-composition analyzer |
| **Body Water %** | From a body-composition analyzer |
| **BMR (kcal)** | Your resting metabolic rate, if you have a measured value |

Fill in whatever you have: you don't need to complete every field. Press **Save Check-In** when you're done.

## Custom categories

The built-in fields don't cover everything you track. Create your own categories under **Settings → Wellness → Custom Categories**:

- Give each category a name, a unit, and a type (**numeric** or **text**)
- Every category then appears on the Measurements tab with its own input (and a **Use Last** button when empty if a previous value exists), except a data series (below)
- Numeric entries can carry a short note (for example, the machine or circumstances of the reading)
- Numeric custom categories get trend charts in Reports; text categories (such as Raw Stress Data) do not
- **Raw Stress Data**, which Garmin syncs create to hold each day's stress readings for the Reports stress chart, is not a field to fill in: the check-in (and the app's measurement entry) leaves it out, the recent list leaves out the synced series, and the app's Diary shows none of its rows. Older versions offered it as a field, and saving it there stored a manual copy of the series. The stress chart draws each reading once, so a copy no longer doubles it, and while a row saved by hand (a copy like that, or a value logged from the app or the chat) is among your most recent entries, **Recent Measurements** lists it as *Data series* with how many readings it holds (or just *Data series* when none can be read), so you can delete it. A category of your own whose unit is **JSON** is handled the same way on the check-in, in the app's measurement entry and Diary, and in Reports tables

## Recent measurements

Below the form, the **Recent Measurements** list shows your latest logged weight, body metrics, and custom-category entries. You can delete entries you logged by mistake.

## See your progress

- Open **Reports → Measurements** for a chart per metric, including numeric custom categories. While cycle tracking is turned off in **Settings → Features**, the reproductive categories Apple Health and Health Connect sync (menstrual flow, ovulation tests and similar) are left out of the charts, the table view and the check-in, and in the mobile app out of measurement entry, the Reports → Measurements chart and the Diary; their data is kept, and **Settings → Custom Categories** (in the app, **Settings → Custom Measurements**) still lists them. The GLP-1 daily check-in answers (hunger, food noise, fullness and energy) are left out the same way on the website or in the app where Medications is turned off
- Switch to the table view, pick **Body Measurements** (or a custom category), and use **Download (CSV)** to export the full history

> [!TIP]
> Weigh yourself on the same day and at the same time of day for the cleanest trend. Day-to-day noise is normal: the charts smooth it out over weeks.

## Related pages

- [Check-In](/features/check-in)
- [Reports](/features/reports)
- [User Settings](/features/user-settings)
- [Goals](/features/goals)
