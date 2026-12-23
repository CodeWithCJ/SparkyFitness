# Medications & Supplements

Scheduled and as-needed medicines, every dose logged, and how well you keep to them.

![The Medications page: adherence, checklist and calendar](/screenshots/medications/medications.png)

**Add a medication** or **Add a supplement** at the top. A supplement is a medication whose nutrients count in your daily totals.

1. Open **Medications** from the top bar.
2. Press **Add medication**, give it a name and a schedule, then press **Save**.
3. In **Log**, tick the dose in today's checklist.
4. Press **Cabinet** to see the medicine with its pens or vials, and **Symptoms** to log a side effect.

## If it does not work

If **Save** does nothing: both are needed. If a dose will not tick, the day is already closed, so pick today.

## The three tabs

The page has three tabs at the top: **Log**, **Cabinet** and **Symptoms**. **Add medication** and **Add supplement** sit beside them and work from every tab. **All**, **Meds** and **Supplements** narrow the list below the tabs, and the date arrows move the whole page to another day.

### Log

The day as it stands. It is the tab the page opens on.

![The Log tab: adherence, the checklist, the GLP-1 check-in and the calendar](/screenshots/medications/log.png)

| Block | What it shows |
| --- | --- |
| Adherence overview | **Doses today**, **14-day adherence** and **Perfect days (14d)**, the 14-day bar row, your streak and the ring |
| Today's Checklist | Every dose due today, with a percentage of the day done |
| GLP-1 daily check-in | Hunger, Food noise, Fullness and Energy on four sliders, saved with **Save today's check-in** |
| Today's medications | **Due today** and **As needed** medicines, with their times |
| Today's supplements | The same, for supplements |
| Month calendar | Each day coloured by how complete it was, with a filter and the count of doses logged that month |
| Logged today | Every dose taken or skipped that day, with **Edit** and **Delete** |

GLP-1 daily check-in appears only while a GLP-1 medicine is active. The answers are saved as a daily measurement, so they also show in Check-In and Reports.

### Cabinet

The medicines themselves, not the day. Four cards count them: **Active scripts**, **GLP-1 meds**, **Scheduled today** and **Total meds**.

Below the cards the list on the left holds every medicine and supplement with its form, strength and schedule. Pick one and the panel on the right shows its schedules, its notes, its pen or vial inventory and, for a GLP-1 medicine, its coaching tools. Until you pick one the panel says **No medication selected**.

![The Cabinet tab: the four counts and the list of medicines](/screenshots/medications/cabinet.png)

**Edit** changes a medicine, and **Delete** removes it after a confirmation.

### Symptoms

What the medicine does to you, with nothing about doses.

![The Symptoms tab: today's answer, the log, the GI sub-tracker and the calendar](/screenshots/medications/symptoms.png)

- **Any symptoms on today?** answers **No symptoms**, or repeats one you logged before under **LOG AGAIN**.
- **Log a symptom:** **Quick log** for one entry, **Episode** for something that lasts, and **New symptom** for another one. Each takes a severity (**1 mild** to **10 worst**), a start (**Now**, **−15 min**, **−1 h**, **−3 h** or **Pick…**), **Still ongoing**, and **Where** on the body.
- **GI sub-tracker:** **Nausea / wk**, **Vomiting / wk**, **Reflux / wk** and **Avg Bristol** over the last 30 days.
- **Symptom Activity Calendar:** the last 30 days, shaded from **Mild (1-3)** to **Severe (7-10)**.
- **Recent symptoms:** the newest entries, and **Manage** to change them.

There is no **All**, **Meds** or **Supplements** filter on this tab, because it holds no medicines.

While Symptoms is turned off on the website (**Settings → Features**), this tab leaves the page.

## Doses

A **scheduled** medication carries a schedule: daily, weekly, every N days, monthly, cyclic or a taper. Its dose appears in the day's checklist, where you **take**, **skip** or **undo** it.

An **as-needed** medicine has no time. Log it whenever you take it.

A **GLP-1 injection** is logged as an injection, so the pen inventory stays correct.

A dose logged from an API key, a shortcut, the AI assistant or an MCP client can name its slot with `schedule_id`; a dose that names none fills the nearest open one. A medicine taken twice a day keeps its other slot open.

An **All**, **Meds** or **Supplements** filter narrows every view.

## Stock

The **Stock** card on a medicine or supplement (in **Cabinet** on the web, on the medicine's page in the app) tracks what you have left. A GLP-1 injection keeps its pen and vial inventory instead.

![The Stock card: what is left, days left, Refill and Edit stock](/screenshots/medications/cards/stock.png)

| Control | What it does |
| --- | --- |
| **Track stock** / **Edit stock** | **On hand** is what you have now. **Used per dose** appears when the dose is a weight or volume (500 mg) and you count tablets; empty means 1 |
| **Low at or below** | Marks the medicine **Low stock** at this amount |
| **Low when days left reach** | Marks it **Low stock** when the schedule covers only this many days |
| **Refill** | Adds what you bought to what is left |
| **Stop tracking** | Removes the count and the warning levels |

Every dose taken after the count is subtracted, however it was logged, and skipping or deleting it puts it back. Doses dated before the count are ignored. **About N days left** comes from the schedule, so an as-needed medicine has none.

The list shows **Low stock** or **Out of stock**. The phone app also sends one reminder, at 9:00 on the day a medicine is expected to run low, while medication reminders are on.

## Adherence

**Doses today** counts what you took out of what was due.

**14-day adherence** is the share of due doses you took. As-needed doses count up to the number of scheduled doses due, and a day with only as-needed doses counts as complete. A skipped dose never counts.

**Perfect days** are the days in that window where everything due was taken. The ring turns green at 90%, amber at 70%, red below.

**The bar row** gives one bar per day: green for all taken, amber for part, orange for most missed, red for none, grey when nothing was due. Your streak of perfect days sits beside it. A day still running does not break the streak; a skipped dose does.

## Month calendar

Each day is coloured by how complete it was: every dose taken, partly taken, mostly skipped, all skipped, or snoozed only. A badge counts the doses on a busy day.

A dot marks a day with a side-effect symptom or a general symptom. Symptom dots appear only when you may see symptoms, and cycle and pregnancy symptoms never show here. While Symptoms is turned off in **Settings → Features**, the dots leave the calendar there; each platform has its own switch, and someone acting for you on the website still sees them as their permissions allow.

A filter narrows the month to all medications or one of them, and the header counts the doses logged that month. Pick a day and the checklist, the adherence window and the day log follow it.

## Day log

**Logged today** (or **Logged on …** for another day) lists every dose taken or skipped that day, with its time and a **Taken** or **Skipped** chip.

**Edit** changes the time, the status (taken, skipped, snoozed) and the notes, and for an injection the site too. **Delete** asks first, and deleting an injection credits the dose back to its pen or vial.

A change refreshes the dashboard card, the checklist, the adherence numbers and the calendar together.

## On the phone

Open the Dashboard card (**View all**) or **Library → Medications**, then **Adherence & log**. The screen holds the overview, the checklist, today's medicines, the month calendar and the day log. Pull down to refresh, and choose **Back to today** after another day. The GLP-1 daily check-in opens from the medicine itself.

## Apple Health medications

On an iPhone with iOS 26 or later, turn on **Medications** in **Health Sync**. SparkyFitness copies the medicines in Apple Health, their stopped state and every logged dose. A dose taken on an as-needed medicine is logged as needed.

The copy is one way. Apple Health shares no schedule times, so an imported medicine starts with **No schedule. Doses are logged as needed**; add times in SparkyFitness if you want them in the checklist. A change in SparkyFitness does not go back to Apple Health. A dose you also logged by hand within 10 minutes is not counted twice, and it stays yours if you undo it in Apple Health. Deleting an imported medicine also deletes its SparkyFitness schedules and notes; the next sync adds the medicine back without them.

An imported medicine shows an **Apple Health** chip. To fill history, use **Import Full History** in Health Sync.

## Privacy

Medications are your own data. Acting for someone else needs the medications permission, and symptom dots need the symptom permission or **View Reports**, or they stay off. Cycle and pregnancy data never appears in a medication view. See [Family & Friends Sharing](/features/family-friends-sharing).

## Turning it off

**Settings → Features** hides medications, supplements and GLP-1 tracking together: the tab, the Add menu entry and the report on the website, the Library row, the dashboard card and the reminder settings in the app. Nothing is deleted, supplement nutrients still count, and the AI assistant can still read and log them. In the app, medication reminders stop while it is off. Each platform has its own switch. On the watch, the Medications page leaves and the Wear OS tile and complication say it is off; if it was the only page shown, Goals appears. A server without **Settings → Features** keeps medications on and asks you to update. See [User Settings](/features/user-settings).

Next step: [Check-In](/features/check-in) to carry on from here.

The mobile app can log these with no connection to your server. See [Offline Use](/features/exercises/offline-workouts#medications-mood-journal-measurements-and-symptoms).
