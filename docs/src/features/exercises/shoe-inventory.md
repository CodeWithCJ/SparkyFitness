# Shoe Inventory

![The Add shoe dialog](/screenshots/exercises/equipment/shoe-dialog.png)

Keep a list of your running shoes and see how many kilometres (or miles) each pair has done, so you know when it is time to replace them.

---

## Adding a pair

1. Open the **Equipment** section: on the web it is at the bottom of the **Exercises** page; in the mobile app it is **Library > Equipment**.
2. Tap **Add shoe** and fill in the details:
   - **Name** is the only required field. Brand, model and a nickname are optional.
   - **Starting mileage** is for a pair that already has some distance on it when you add it.
   - **Retire at** is the distance after which the pair counts as worn out. It starts at 800 km (about 500 mi).
   - **Purchase date** and **Price** are optional.
3. Switch on **Use as my default pair** to have every new run linked to that pair: runs recorded in the mobile app (outdoor or indoor), synced from Health Connect, Apple Health, Garmin, Strava or another connected service, or logged in the diary. Only runs dated on or after the pair's purchase date are linked (or, without a purchase date, on or after the day you added the pair), so importing your history doesn't add old runs to it. Only one pair can be the default; choosing another one replaces it.

Distances follow your distance unit (kilometres or miles). They are stored in kilometres, so changing the unit later converts them.

## Linking a run to a pair

- **Web:** open a cardio entry (a run, walk or ride) from your diary, pick the shoe under **Shoe**, and save.
- **Mobile:** open the run from your diary (or from **Exercise Statistics**) and use **Shoe**. A new run is saved with your default pair automatically; change it from the session screen if you wore a different one.

A shoe you change or remove on a run stays that way when the run syncs again. Garmin is the exception: a Garmin sync replaces its runs, so a change you made to a Garmin run's shoe is lost on its next sync.

A pair's mileage is its starting mileage plus the distance of every run linked to it. Changing or removing the link, editing the distance, or deleting the run updates the total.

## Linking a pair to Garmin gear

If you keep your shoes as gear in Garmin Connect, link the pair so Garmin runs land on it by themselves. On the web, open the pair in **Equipment**, pick the gear under **Garmin gear** and save (the picker appears when a Garmin account is linked and has gear).

- A Garmin run that used that gear is linked to the pair when it syncs, ahead of your default pair, so a re-sync puts the shoe back too.
- Garmin runs already in your diary that used the gear and have no shoe yet are linked when you save. A shoe you set on a run yourself is never replaced.
- A piece of gear can belong to one pair only. Linking it to a second pair is refused.
- Only the account owner can read the Garmin gear list; family members acting on your behalf don't see the picker.

## Wear and retirement

Each card shows a progress bar, the number of runs and the date of the last run. Once the total reaches the **Retire at** distance the card shows a **Worn out** badge and asks whether to retire the pair, with a one-tap **Retire** button.

**Retire** moves a pair to the retired list and clears its default flag. Its past runs keep their link, so the mileage history stays intact, and you can **Reactivate** it later. A retired pair no longer appears in the shoe picker unless a run is already linked to it.

**Delete** removes the pair. Runs logged with it stay in your diary but are no longer linked to a shoe.

## If it does not work

A new run shows no shoe. Check the pair's **Use as my default pair** switch: one pair holds it at a time, and a pair retired or added after the run does not take the earlier runs.

## Family access

Shoes are part of the exercise diary. A family member with **Manage Diary** access can add pairs and link runs on your behalf; **View Reports** access can see them.

Next step: [Running Trends](/features/exercises/running-trends) to carry on from here.
