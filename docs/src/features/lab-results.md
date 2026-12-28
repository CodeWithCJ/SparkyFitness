# Lab Results

Your blood work in one place, each marker over time and against its range.

![The Lab results page](/screenshots/lab-results/lab-results.png)

**A marker** is one thing the lab measured: HbA1c, LDL, vitamin D. Built-in markers carry a unit and an adult reference range. You can add your own. A built-in marker appears once it has a result; your own markers always appear.

## Add a result

1. Open **Lab results** from the top bar.
2. Press **Add lab result**.
3. Pick a marker, or type a new name.
4. Enter the date, the value, the unit and, if your report prints one, the range.
5. Press **Save**. The result joins the marker's history.

If **Save** stays grey, the date or the value is empty. That is the one thing to check.

The unit and range start from your last result for that marker, or from the built-in default. Labs differ, so use the range printed on your report: it is saved with that result.

Each result keeps its own unit and range, and is judged against the range it came with. Units are never converted, so a result in another unit is listed but not drawn on the chart.

## Import a report

**Import data** opens a menu: **From a report (PDF / image)** takes a PDF, a photo or a screenshot, and **From C-CDA (XML / zip)** takes a clinical document. A file may be up to 14 MB and a photo up to 6 MB. Your active AI provider reads it and returns the rows for review.

- Each row is matched to a built-in marker, one of yours, or a new one, and says which: **Built-in**, **Your marker** or **New marker**.
- Check or correct each value, and untick the rows you do not want.
- Tap a row's name to pick another marker or correct its unit and range, then press **Done**. On the web, click the name, use **Change** to pick the marker and press **Apply**, or **Cancel** to leave the row as it was: a correction still open when you press **Save** is not saved. A row read as "Fasting Glucose (飯前血糖)" can go to the built-in Fasting Glucose this way. The unit and range printed on the report stay; the marker's own range fills in only when the report printed none, and not once you clear the unit. A unit can be up to 40 characters.
- Two results for the same marker in one report are blocked. Picking another marker for one of them unblocks it.
- A name longer than 120 characters cannot become a new marker: pick a marker for it, or add it under a shorter name.
- A unit that differs from earlier results shows a warning.

Nothing is saved until you confirm, and the report file itself is not kept. A report saves in one step: if it fails, none of it is stored. If the connection drops while saving, the review locks and **Save** again sends the same report, which is stored once. Opening or scanning the report again starts a new import, so check the list before you import it twice. AI import needs a provider in **Settings → AI Service**.

A C-CDA record works the same way: the extracted labs are previewed, matched to the built-in markers and imported with their own dates and ranges.

**More actions** holds **Delete imported results**, which removes a whole import at once, and any of your markers it leaves empty. Results you typed are kept.

## Delete

Delete one result from a marker's history, or press **Delete marker and all results** to remove a built-in marker's whole history, or your own marker with its results.

## Privacy

Lab results belong to your account and follow the same sharing rules as check-in data. See [Family & Friends Sharing](/features/family-friends-sharing).

## Turning it off

**Settings → Features** hides the tab, the Add menu entry, the Library row and the Dashboard card. Your results stay and come back when you turn it on again.

Next step: [Reports](/features/reports) to carry on from here.
