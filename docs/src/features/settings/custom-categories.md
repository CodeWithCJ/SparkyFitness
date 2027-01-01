# Custom Categories

![The Custom Categories section](/screenshots/settings/custom-categories.png)

Measurement types of your own, for anything the app does not track out of the box.

## Add one

1. Open **Settings → Wellness → Custom Categories**, then press **Add Category**.
2. Type the **Name**, and a **Display Name** if you want another one on screen.
3. Type the **Measurement Type**, or press one of the unit chips.
4. Pick the **Data Type** and the **Frequency**.
5. Press **Add Category**.

The new category then shows in the list, and its input appears on **Check-In → Measurements**.

## The fields

| Field                                       | What it does                                                                      |
| ------------------------------------------- | --------------------------------------------------------------------------------- |
| Name (max 50 characters)                    | The internal name, such as `Blood Sugar`. It is the identifier used for syncing   |
| Display Name (optional, max 100 characters) | The name the app shows, such as `Morning Blood Sugar Level`                       |
| Measurement Type (max 50 characters)        | The unit, such as `mg/dL`. Chips fill common ones                                 |
| Data Type                                   | **Numeric** or **Text**. A number category gets a chart; text stays a note        |
| Frequency                                   | **All (unlimited entries)**, **Daily (one per day)** or **Hourly (one per hour)** |

**Add Category** saves it. With no categories the section says **No custom categories yet. Add one to get started!**

## Units

The chips above **Measurement Type** are **kcal**, **mmHg**, **bpm**, **g**, **km**, **miles**, **%**, **°C** and **°F**. Any other text works too. A standard unit gives charts better precision.

## After you save

Each row shows the display name, the internal name in brackets, and the unit, frequency and data type. The pencil opens the same form, and the bin opens options to hide or permanently delete the category.

Two fields are fixed once the category exists: **Name** is greyed out in the edit form, and **Data Type** cannot be changed. **Update Category** saves the rest.

The category then appears in **Check-In → Measurements** with its own input, and a numeric one gets a chart in [Reports](/features/reports). Values you already logged stay when you edit the name that is shown.

## Changing a category's unit

When you edit **Measurement Type** on a numeric category that already has logged readings:

- **Compatible units** (mass: `kg`/`g`/`lb`/`oz`, length/distance: `mm`/`cm`/`m`/`km`/`in`/`ft`/`yd`/`mi`/`miles`, volume: `ml`/`L`, temperature: `°C`/`°F`) automatically convert past readings and future synced imports to the new unit.
- **Custom or unknown labels** (such as `rep` → `reps`) and case-only fixes (such as `mmhg` → `mmHg`) relabel the category without changing stored numbers. Legacy web labels (`lbs`/`st_lbs` → `kg`, `inches`/`ft_in` → `cm`) also relabel without converting because their stored values are already metric.
- **Refused changes:** unit edits are refused while readings exist when switching between incompatible unit families (such as `kg` → `cm`), converting directly from a legacy imperial alias (`lbs` → `lb`, `inches` → `in`), or switching from an unknown label to `lbs`/`st_lbs`/`inches`/`ft_in` (which store canonical metric values). Built-in health calculation categories (`basal_body_temperature` and `Skin Temperature Variation`) require Celsius (`°C`); if one was previously changed to another unit such as `°F`, you can switch it back to `°C` to relabel it without converting stored readings.

## Hide, show again, or delete

Pressing the bin on a category opens a dialog with **Hide (keep history)** by default so you do not lose past data by mistake:

- **Hide (keep history)** removes the category from **Check-In → Measurements** and active lists while keeping every logged entry in [Reports](/features/reports) and recent history.
- Hidden categories appear under the **Hidden** section below your active categories. Press **Show again** to bring a hidden category back to Check-In and active lists.
- **Delete including history** permanently removes the category and all of its logged measurements. Because this cannot be undone, it opens a second **Delete permanently?** confirmation before deleting. You can also press **Delete** on a row under **Hidden** to open that confirmation directly.

If it does not work, **Add Category** does nothing: the **Name** is empty or already used, and it cannot change later.

Next step: [Measurements](/features/measurements) to log a value in your new category.
