# Period & Cycle Hub

The Cycle Hub is a self-hosted, privacy-first suite designed to track, calculate, and analyze menstrual health, fertility, and pregnancy. This document outlines how to utilize the period and cycle features.

## 1. Onboarding & Settings
Cycle tracking is off until you turn it on in **Settings -> Features**, on the website or in the mobile app. It is one switch for both. Finishing the website's onboarding with **Female** as your sex also turns it on, unless you had already turned it on or off; changing your gender later in your profile does not change it. The first time, it asks a few questions to set it up; turning it off later only hides it, and turning it back on brings your history back. If you open the Cycle tab's address, or the app's Cycle Hub, while it is off, you get the setup the first time, and after that a short notice with **Turn on**, so you never have to answer the setup again. While it is off, the website and the app also leave cycle out of other places: the reproductive data Apple Health and Health Connect sync (in the check-in, measurement entry, Reports and the app's Diary), the symptoms you logged in the Cycle tab or Cycle Hub (in the symptom history, calendars and the app's Symptoms card), the app's Dashboard card and + menu row, and the cycle column of the website's symptoms CSV.

To configure your cycle preferences, navigate to **Settings -> Cycle & Pregnancy**. Here you can set:
* **Current Mode**: Select between *Standard* (Period Tracking), *TTC* (Trying to Conceive), *Pregnancy*, *Postpartum*, or *Menopause*.
* **Cycle & Period Length**: Input your average cycle length (e.g. 28 days) and average period duration (e.g. 5 days) as fallbacks.
* **Birth Control Method**: Select your contraceptive method (e.g. pill, IUD, none) to calibrate the prediction engine.
* **Discreet Mode**: Toggle this option to replace all cycle hub headers, sidebar navigation labels, and icons with a neutral **"Wellness"** label and generic wellness icon.

---

## 2. Daily Log & Cycle Features
Click **"Today's Log"** on the dashboard to record daily metrics:
* **Flow Tracking (4 Levels)**: Log flow intensity across four levels (Spotting, Light, Medium, Heavy) to record period start/end dates.
* **BBT Logging & Biphasic Detection**: Record your waking temperature to the hundredths decimal place (e.g. 36.55 °C) to assist ovulation detection.
* **Ovulation & Fertile Window**: View estimated fertile days and ovulation timing calculated from logs and historical statistics.
* **40+ Symptoms, Moods, Meds, Sex Log**: 
  * *Symptoms*: Log from 43 physical and emotional symptoms (Cramps, Headache, Fatigue, Insomnia, Acne, etc.).
  * *Moods*: Log emotional states (Happy, Calm, Sensitive, Irritable, Anxious, Sad).
  * *Meds*: Track daily pills or custom medications with check-in compliance logs.
  * *Sex Log*: Record intercourse sessions, with toggles for protected or unprotected status.
* **Sleep, Water, Weight, Energy**: Track hydration, nightly sleep duration, body weight, and daily energy levels. The Daily Log panel displays a read-only glance header showing today's totals for Water (ml), Sleep (hrs), and Weight (kg).

---

## 3. Calendar & Projections
Navigate to the **Calendar** tab to view your history and projections:
* **Cycle Calendar & Predictions**: Month-grid calendar displaying period history, predicted period dates, and fertile window/ovulation days.
* **Paint Period Timelines**: Click the **Edit Periods** (pencil icon) to tap calendar blocks and instantly log or erase period intervals in bulk.
* **Cycle History & Regularity**: View historical cycles with horizontal track timelines, manage excluded outliers, or manually add older cycle logs.

---

## 4. Notifications & Reminders
* **Period & Ovulation Reminders**: *Planned Roadmap* (This feature is currently deferred to the active backlog as it requires app-wide background worker and notification dispatching infrastructure).
