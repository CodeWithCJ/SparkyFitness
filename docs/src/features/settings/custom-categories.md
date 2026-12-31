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

## Hide, show again, or delete

Pressing the bin on a category opens a dialog with **Hide (keep history)** by default so you do not lose past data by mistake:

- **Hide (keep history)** removes the category from **Check-In → Measurements** and active lists while keeping every logged entry in [Reports](/features/reports) and recent history.
- Hidden categories appear under the **Hidden** section below your active categories. Press **Show again** to bring a hidden category back to Check-In and active lists.
- **Delete including history** permanently removes the category and all of its logged measurements. Because this cannot be undone, it opens a second **Delete permanently?** confirmation before deleting. You can also press **Delete** on a row under **Hidden** to open that confirmation directly.

If it does not work, **Add Category** does nothing: the **Name** is empty or already used, and it cannot change later.

Next step: [Measurements](/features/measurements) to log a value in your new category.
