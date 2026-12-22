# Challenges

![The Challenges page](/screenshots/challenges/challenges.png)

A challenge is a friendly competition between people on the same SparkyFitness server. Everyone in it is scored by the same rules over the same periods, and the standings update as workouts and steps sync in. You can race to a step count, compare weekly effort, or work together towards one group total.

Challenges are for your own account. Someone acting on your behalf through [Family & Friends Sharing](/features/family-friends-sharing) cannot see, create, join or leave your challenges.

1. Open **Challenges** from the top bar, or from the **+** menu.
2. Press **Create** and pick a preset.
3. Set the name, the dates and the member limit, then save.
4. Press the invite code and send it to the people you want in.

::: info Needs the server switch
An admin can turn Challenges off for the whole server (**Admin → Challenges**, on by default). While it is off, the Challenges page, Dashboard card and notification are hidden and the server refuses every challenge request.
:::

## Web and mobile

|                                                    | Web                | Mobile               |
| -------------------------------------------------- | ------------------ | -------------------- |
| See your challenges and standings                  | Yes                | Yes                  |
| Join with a code or link                           | Yes                | Yes                  |
| Leave a challenge                                  | Yes                | Yes                  |
| Create a challenge from a preset or your own rules | Yes                | No                   |
| Change rules, make or remove invite codes          | Yes (host)         | No                   |
| Your place and the leader on the Diary / Dashboard | Yes (Diary widget) | Yes (Dashboard card) |
| Sunday-evening "who leads" notification            | No                 | Yes                  |

On mobile you are a member only. Hosting, rules, presets and invite codes are on the web. Open **Challenges** from the web navigation (it is also in the **+** menu; you can hide the tab in **Settings → Tabs**), or on the phone from the **Library** list or the Dashboard card.

## Creating a challenge (web)

Choose **Create** on the Challenges page and pick a starting point. Each preset fills in all the rules, and you can still change any of them.

| Preset                    | What it does                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **All-Rounder** (default) | Points for effort, steps, personal records, streaks and a weekly goal. Weekly, with each person's best 5 days of the week counting. Runs until you end it. |
| **Workweek Hustle**       | Most steps, Monday to Friday. 5 days.                                                                                                                      |
| **Weekend Warrior**       | Most steps, Saturday and Sunday. 2 days.                                                                                                                   |
| **Daily Showdown**        | Most steps in one day. 1 day.                                                                                                                              |
| **Race to 100k steps**    | First to 100,000 steps wins. 30 days.                                                                                                                      |
| **Most km this month**    | Most distance in each calendar month. Runs until you end it.                                                                                               |
| **30-day consistency**    | Most days with a workout of at least 20 minutes. 30 days.                                                                                                  |

You also set a name, the dates (a challenge can start up to 31 days in the past or a year ahead, and last up to 365 days), a member limit (50 by default, at most 200), and whether people can join after it has started. You join it as the host with a display name that other members will see.

### What can be counted

A challenge counts one **metric** per day: points, steps, active minutes, minutes in heart-rate zones, distance, workout days, active calories or elevation.

### How it is won

- **Leaderboard**: the highest total in each period wins.
- **Race**: the first to reach the target wins, and later finishers are ranked by the day they finished.
- **Hit the goal**: everyone who reaches the target wins, either every day or over the whole period.
- **Group goal**: everyone adds to one shared total, and the whole group wins when it reaches the target.

### Other rules a host can set

- Which weekdays count, and an optional time-of-day window for workouts.
- Only the best N days of each week count.
- A daily cap on what one day can add.
- Which sports count, a minimum workout length, and whether hand-logged workouts count, count up to a cap, or are ignored. A workout synced from two sources counts once by default.

## Inviting and joining

The host makes an **invite code** (a 22-character code, valid for 1 to 30 days) and shares the code or its link. The host can remove it at any time.

To join, open the link, or choose **Join** and paste the code. Pasting a whole message that contains the code works too. Pick the display name other members will see. If you are not signed in, the link remembers the invite across sign-in. A wrong or expired code, a full challenge, or too many attempts each get their own message.

You can leave a challenge at any time. If the host leaves, hosting passes to the member who joined earliest, and the old invite code stops working (the new host can make one); when the last member leaves, the challenge is deleted.

## How scoring works

### Points (All-Rounder)

Points reward effort, not time alone:

- **Effort from heart rate.** Minutes in your own heart-rate zones earn points: zones 1 and 2 pay 1 point a minute, zones 3 to 5 pay 2. Your zones come from [Heart Rate Zones](/features/exercises/heart-rate-zones), so a fit person and a beginner are compared fairly. A workout with only an average heart rate is estimated from it, and one with no heart rate pays 0.75 a minute. Lifting pays at least 1.5 a minute, because rest between sets lowers heart rate.
- **Daily minute tiers.** Your first 60 minutes of a day count in full, the next 30 at half, and anything beyond that not at all, so one very long day cannot win a week.
- **Steps.** 1 point per 1,000 steps, up to 10 points a day.
- **Personal records.** A bonus of 15 for a new lift, distance or pace record against your own history, up to 2 a day.
- **Streaks.** A bonus of 5 a day from your third active day in a row.
- **Beat your average.** A bonus of 10 on a day that beats your own recent average.
- **A self-adjusting weekly goal.** Up to 50 points, based on your own average of the last 4 weeks plus a 5% stretch. Partial progress pays part of the bonus.

Each of these numbers is part of the rules, and the host can change or turn off any of them.

### Periods

A challenge is scored in periods: a **day**, a **week** (always Monday to Sunday), a **month**, or the **whole challenge**. Each period has its own standings and its own winner, and you can step back through earlier periods. A period is frozen as final 48 hours after it ends, which leaves time for late syncs.

### Changing rules

The host can change the rules while the challenge is running. A change never rescores a period already under way: it applies **from the start of the next period** (the next day for a daily challenge, or the start date if the challenge has not started). Until then the challenge shows the rules still in force, and the change waits as pending. Every change is logged and visible to all members, with who made it and when. A host can make up to 10 rule changes a day per challenge.

## Where you see it

- **Web**: the Challenges page lists your challenges. Open one to see standings with a podium, a find box for long lists, arrows to earlier periods, a "How points work" explanation built from the challenge's own rules, and the log of rule changes.
- **Mobile**: **Challenges** shows running challenges first, then upcoming ones. Each challenge has standings, a state such as "10 days left" or "Starts in 5 days", and **Final results** once a period is frozen. Standings refresh every minute while open, and keep the last list shown if a refresh fails.
- **Diary widget (web)**: shown only while you are in a challenge. For each challenge it shows your place (for example "#2 of 2 · 295 pts") and who leads.
- **Dashboard card (mobile)**: shows up to three current challenges with your place and the leader. Upcoming ones say when they start. It shows nothing when you are in no challenge, and is on by default.
- **Sunday-night notification (mobile)**: for each running weekly challenge, a notification at 8 PM on the week's last day, in the challenge's time zone, says who leads and your place. Turn it off under **Settings → Notifications → Challenges**. It is built from the standings the app last read, so it is as fresh as the last time you opened the app.

## Privacy

Joining a challenge shares a limited slice of your data with that challenge's members, not your diary:

- Your **display name** (chosen when you join; the web suggests your first name, never your email).
- Your **scores and rank** in each period.
- **Workout summaries** that feed the score.

Nothing else is shared. Food, weight, sleep and the rest of your diary stay private. Members can see the host's rules and the log of rule changes, and who made each one.

See also [Family & Friends Sharing](/features/family-friends-sharing#_1-tier-1-strictly-private-data) for how challenges are treated when someone manages your account.

## Related

- [Heart Rate Zones](/features/exercises/heart-rate-zones)
- [Family & Friends Sharing](/features/family-friends-sharing)
- [Feature Comparison](/features/comparison)

Next step: [Reports](/features/reports) to carry on from here.
