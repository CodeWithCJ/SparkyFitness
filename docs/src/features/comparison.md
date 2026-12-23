# How SparkyFitness Compares

No picture: this page compares other products, so there is no SparkyFitness screen to show.

SparkyFitness is usually evaluated against two very different groups: **self-hosted trackers** that you run yourself, and **commercial subscription apps** that run in someone else's cloud. This page compares SparkyFitness against both, including the places where the other apps are genuinely better.

1. Find what you want to track in the cost table.
2. Compare that yearly price with **$0** for SparkyFitness.
3. Find the app you already use in the commercial table.
4. Read **Where SparkyFitness Is Not the Best Choice** before you decide.

::: info
Checked **14 August 2026**, with the SparkyFitness columns re-verified against the code on **1 December 2026**, against each project's own docs, repos and App Store listings. Seventeen apps move fast, so some of this is already wrong. [Tell us what](https://github.com/CodeWithCJ/SparkyFitness/issues) and we'll fix it. Corrections that make us look worse are welcome too; a few rows here exist because someone caught us overselling.
:::
## What the Alternatives Cost

No single commercial app covers what SparkyFitness covers, so the honest comparison is not against one subscription but against a **stack** of them. All figures below are each vendor's own published annual price.

Start with what most people actually pay. One good nutrition app is the common case. Each row shows the cheapest available combination for that coverage, through to the most expensive — so the vendors differ between the low and high ends:

| Combination | Cost per person, per year |
| --- | --- |
| Nutrition only | **$39.99 – $99.99** |
| Nutrition + strength training | **$63.98 – $129.98** |
| Nutrition + strength + fasting | **$83.98 – $199.97** |
| Nutrition + strength + fasting + cycle/pregnancy | **$143.97 – $259.96** |

At the top end, a maximal stack looks like this:

| What you want to track | Leaner pick | Premium pick |
| --- | --- | --- |
| Nutrition & macros | Cronometer Gold — $59.99 | MyFitnessPal — $99.99 |
| Strength training | Hevy Pro — $23.99 | Strong PRO — $29.99 |
| Fasting | *included in Cronometer Gold* | Zero Plus — $69.99 |
| Cycle, TTC & pregnancy | Flo Premium — $59.99 | Flo Premium — $59.99 |
| **Total per person, per year** | **$143.97** | **$259.96** |
| **SparkyFitness** | **$0** | **$0** |

These are list prices, so treat them as a ceiling. Most people don't need all four domains, promos are common, Hevy and Strong sell lifetime unlocks around $75–80, and Cronometer's free tier is fine if seven days of history is enough.

**They are per-person prices, though.** Commercial apps bill each account separately, so a couple doubles the bill and a family of four quadruples it. A household wanting nutrition and strength tracking alone is looking at **$256 – $520 a year, every year**. SparkyFitness stays free however many people use it: one instance covers your whole household at no extra cost.

## Legend

| Symbol | Meaning |
| :---: | --- |
| ⭐ | Standout — genuinely differentiating, few alternatives match it |
| ✅ | Supported |
| 🟡 | Partial, beta, indirect, or limited |
| 💰 | Supported, but only on a paid tier |
| ❌ | Not supported |
| ? | We could not verify this from a primary source — treat it as unknown |

---

## Self-Hosted: Open-Source & Source-Available Trackers

These are the projects most people compare SparkyFitness against when they want to keep their health data off someone else's servers.

::: warning
**One thing to get straight first: SparkyFitness is source-available, not open source.** Our [licence](https://github.com/CodeWithCJ/SparkyFitness/blob/main/LICENSE) is free for personal and self-hosted use but restricts commercial hosting — [here's why](/faq#general-project-questions). Everything else in this table is properly OSI-licensed. If that matters to you, it matters more than any row below.
:::
| | **SparkyFitness** | wger | OpenNutriTracker | Waistline | FoodYou | FitTrackee |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Ownership & Licensing** | | | | | | |
| Self-hostable server | ✅ | ✅ | 🟡 food-DB backend only | ❌ | ❌ | ✅ |
| Licence | Source-available, non-commercial | AGPL-3.0 | GPL-3.0 | GPL-3.0 | GPL-3.0 | AGPL-3.0 |
| OSI-approved open source | ❌ [why](/faq#general-project-questions) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Usable with no account at all | ❌ | ❌ | ✅ | ✅ | ✅ | ❌ |
| Free of subscription fees | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| First-party telemetry documented | None found | None found | None found | None found | None found | None found |
| **Nutrition** | | | | | | |
| Food logging & diary | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Searchable food & recipe providers | ⭐ 13 providers | Open Food Facts | Open Food Facts, FoodData Central | Open Food Facts, USDA | Open Food Facts, USDA, Swiss | ❌ |
| Barcode scanning | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Micronutrient tracking | ✅ | ✅ | 🟡 | 🟡 | ✅ | ❌ |
| Custom foods & composed meals | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| User-defined custom nutrients | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Meal plan templates | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Custom meal types & default meal times | ✅ | 🟡 | ❌ | ❌ | 🟡 | ❌ |
| Recipe management | ✅ meals with steps, times and tags, import from a web page, text, a photo, Mealie or Tandoor | ✅ | ❌ | 🟡 | ✅ | ❌ |
| Allergen preferences | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Goals** | | | | | | |
| Per-nutrient goal direction (min / max / range) | ✅ | ❌ | ❌ | 🟡 | 🟡 | ❌ |
| Saved goal presets | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Weekly goal plans (different targets per weekday) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Calorie cycling (training vs rest days, same weekly total) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Multiple BMR formulas | ✅ 5 formulas | 🟡 | 🟡 | 🟡 | ❌ | ❌ |
| Adaptive TDEE from intake & weight trend | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Fitness** | | | | | | |
| Exercise & workout logging | ✅ | ✅ | 🟡 | ❌ | ❌ | ✅ |
| Structured routines with progression | ✅ | ⭐ | ❌ | ❌ | ❌ | ❌ |
| Workout presets & plan templates | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| GPS activity tracking with route maps | ✅ phone & watch recording, saved routes, GPX & FIT import | ❌ | ❌ | ❌ | ❌ | ⭐ GPX & more |
| Lap splits & activity telemetry | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Race-date training plan that rebuilds itself after missed weeks | ✅ | ? | ? | ? | ? | ? |
| Personal records & 1RM progression | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Muscle-group recovery & variety scoring | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Health & Body** | | | | | | |
| Weight & body measurements | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ |
| Custom measurement categories | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Water intake with custom containers | ✅ | ✅ | ✅ | 🟡 | ✅ | ❌ |
| Sleep tracking | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Imports sleep stages, HRV, respiration, body battery | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Fasting tracking | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Mood tracking | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Blood glucose logging | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Medication & GLP-1 tracking | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Cycle, TTC & pregnancy tracking | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Progress & check-in photos | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| **Data Portability** | | | | | | |
| CSV import (foods, exercises, diary, health data) | ✅ broad coverage | 🟡 | ❌ | ✅ | ✅ | 🟡 |
| Data export | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Scheduled server backups & restore | ✅ | 🟡 | ❌ | ❌ | ❌ | 🟡 |
| **Platform & Integrations** | | | | | | |
| Web application | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ |
| Native iOS app | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Native Android app | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Offline logging on mobile | 🟡 workouts, food, water and health logs ([details](/features/exercises/offline-workouts)) | ✅ | ✅ | ✅ | ✅ | ❌ |
| Home-screen widget | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |
| Wearable & health-platform sync | ✅ 8+ services | ❌ | 🟡 Health Connect | ❌ | ❌ | 🟡 |
| Writes data back to Apple Health / Health Connect | ✅ workouts, nutrition, water, body measurements, toothbrushing (iOS) ([details](/mobile-app/health-writeback)) | ❌ | ❌ | ❌ | ❌ | ❌ |
| Customizable dashboard layout | ✅ | ❌ | ✅ | ❌ | ✅ | ❌ |
| Multi-user server | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ |
| Granular family & caregiver sharing | ⭐ 7 permissions | ❌ | ❌ | ❌ | ❌ | 🟡 |
| Row-Level Security enforced in the database | ⭐ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Admin console & user management | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ |
| SSO (OIDC) / social login | ✅ multiple providers | ✅ | ❌ | ❌ | ❌ | 🟡 |
| Passkeys / WebAuthn | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| TOTP two-factor authentication | ✅ | ✅ | ❌ | ❌ | ❌ | 🟡 |
| REST API + scoped API keys | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ |
| OpenAPI / Swagger documentation | 🟡 beta | ✅ | ❌ | ❌ | ❌ | ✅ |
| MCP server for AI assistants | ✅ built in | 🟡 separate WIP service | ❌ | ❌ | ❌ | ❌ |
| AI assistant (chat + food photo logging) | 🟡 beta | ❌ | ❌ | ❌ | ❌ | ❌ |
| Bring your own LLM provider | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Interface languages | 35 on web, 16 in the mobile app | Many | 🟡 | 🟡 | 🟡 | Many |

---

## Commercial Apps

These are cloud services. You do not run them, and you do not control where your health data lives.

They are split into three groups, because comparing a fasting timer against a food database on the same axis is meaningless. Each app below leads its own category. The point is not that any one of them is worse than SparkyFitness. It is that **covering what SparkyFitness covers means subscribing to three or four of them at once**, and still getting no unified report across them.

### Nutrition & Calorie Trackers

| | **SparkyFitness** | MyFitnessPal | Cronometer | MacroFactor | Lose It! | YAZIO |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| Comparable to SparkyFitness? | — | High | High | High | High | High |
| **Ownership & Cost** | | | | | | |
| Self-hostable | ⭐ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Your data stays on your infrastructure | ⭐ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Source code available to inspect | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Core functionality without a subscription | ✅ | 🟡 | 🟡 | ❌ | 🟡 | 🟡 |
| Paid tier | None | Premium / Premium+ | Gold | Subscription | Premium | PRO |
| Advertising | None | Yes on free tier | None | None | Yes on free tier | Yes on free tier |
| First-party telemetry documented | None found | Yes | Yes | Yes | Yes | Yes |
| **Nutrition** | | | | | | |
| Food database breadth & restaurant coverage | 🟡 | ⭐ | ✅ | ✅ | ✅ | ✅ |
| Choice of food database provider | ✅ 13 providers | ❌ | ❌ | ❌ | ❌ | ❌ |
| Barcode scanning | ✅ | 💰 | ✅ | ✅ | ✅ | ✅ |
| Micronutrient depth | ✅ | 🟡 | ⭐ 95 nutrients | 🟡 | 🟡 | 🟡 |
| Per-meal macro breakdown in the diary | ✅ | 💰 | ✅ | ✅ | ? | ? |
| User-defined custom nutrients | ✅ | ❌ | 💰 custom biometrics | ❌ | ❌ | ❌ |
| Verified / curated database entries | ❌ | 🟡 | ⭐ | ✅ | 🟡 | ✅ |
| Recipe library | ✅ your own, plus Mealie / Tandoor import | 💰 | 🟡 import is Gold | ✅ | ✅ | ⭐ 3,000+ |
| Meal planning | ✅ | 💰 Premium+ | ✅ | ✅ | ✅ | ? |
| Food photo recognition | ✅ | 💰 | 💰 | ✅ | ✅ | ✅ |
| **Goals & Reporting** | | | | | | |
| Custom calorie & macro goals | ✅ | 💰 | ✅ | ✅ | ? | ? |
| Different goals per day of the week | ✅ | 💰 | 💰 macro scheduler | ✅ | ❌ | ❌ |
| Saved goal presets | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Full history & custom date-range trends | ✅ free | 💰 | 💰 free tier limited to 7 days | ✅ | ? | ? |
| Adaptive expenditure & target adjustment | ✅ Adaptive TDEE | 🟡 | 🟡 | ⭐ Adaptive coaching | 🟡 | 🟡 |
| Customizable dashboard layout | ✅ | 🟡 | 💰 custom charts | ✅ | ? | 🟡 |
| **Beyond Nutrition** | | | | | | |
| Strength training & set logging | ✅ | 🟡 | 🟡 | ✅ | 🟡 | 🟡 |
| GPS activity with route maps | ✅ | 🟡 | 🟡 | ❌ | 🟡 | ❌ |
| Fasting tracking | ✅ | ❌ | 💰 Gold timer | 🟡 | ? | ✅ |
| Imports sleep stages & HRV | ✅ | 🟡 | ✅ | ❌ | 🟡 | 🟡 |
| Blood glucose logging | ✅ | ❌ | ✅ | ❌ | ? | ❌ |
| Medication & GLP-1 tracking | ✅ | ❌ | ❌ | ❌ | ? | ❌ |
| Cycle, TTC & pregnancy tracking | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Data & Platform** | | | | | | |
| CSV import of your existing history | ✅ | 🟡 | ✅ | ✅ | ? | ? |
| Data export | ✅ free | 💰 | ✅ | ✅ | ? | ? |
| Web application | ✅ | ✅ | ✅ | ❌ mobile only | ✅ | 🟡 |
| Native iOS & Android apps | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Wearable & health-platform sync | ✅ 8+ services | ✅ | ⭐ | ✅ | ✅ | ✅ |
| Multi-user household on one account | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Granular family & caregiver sharing | ⭐ 7 permissions | ❌ | 🟡 professional/client accounts | ❌ | ❌ | ❌ |
| SSO (OIDC), passkeys, TOTP | ✅ | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 |
| Open REST API + API keys | ✅ | 🟡 partner only | 🟡 partner only | ❌ | 🟡 partner only | 🟡 partner only |
| MCP server + bring your own LLM | ⭐ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Social feed & challenges | 🟡 [challenges](/features/challenges), no feed | ✅ | 🟡 | ❌ | ✅ | ✅ |

### Specialist Apps

Each of these is best-in-class for one domain. SparkyFitness covers all of those domains in one place, but does not beat any of them at their own game.

| | **SparkyFitness** | Hevy | Strong | Zero | Flo |
| --- | :---: | :---: | :---: | :---: | :---: |
| Primary domain | Everything | Strength training | Strength training | Fasting | Reproductive health |
| Comparable to SparkyFitness? | — | Partial | Partial | Partial | Partial |
| Self-hostable | ⭐ | ❌ | ❌ | ❌ | ❌ |
| Core functionality without a subscription | ✅ | 🟡 | 🟡 | ❌ | ❌ |
| Paid tier | None | Pro | PRO | Paid | Premium |
| First-party telemetry documented | None found | Yes | Yes | Yes | Yes |
| **Strength Training** | | | | | |
| Set logging, supersets, rest timers | ✅ | ⭐ | ⭐ | ❌ | ❌ |
| Personal records & 1RM progression | ✅ | ⭐ | 💰 | ❌ | ❌ |
| Muscle-group recovery & variety scoring | ✅ | 🟡 | 🟡 muscle heat map | ❌ | ❌ |
| Workout presets & plan templates | ✅ | ✅ | ✅ | ❌ | ❌ |
| Smartwatch app with offline logging | 🟡 Apple Watch & Wear OS apps ([details](/mobile-app/watch-apps)); actions queue when the phone is unreachable | ⭐ | ⭐ | 🟡 | ❌ |
| Workout social feed & following | ❌ | ⭐ | ❌ | 🟡 | 🟡 |
| **Fasting** | | | | | |
| Fasting timer & protocols | ✅ | ❌ | ❌ | ⭐ | ❌ |
| Fasting reports & streaks | ✅ | ❌ | ❌ | ⭐ | ❌ |
| Fasting reminders & notifications | ✅ goal and pre-end alerts on mobile | ❌ | ❌ | ⭐ | ❌ |
| **Reproductive Health** | | | | | |
| Cycle & ovulation tracking | ✅ | ❌ | ❌ | ❌ | ⭐ |
| Trying-to-conceive tools (BBT, OPK, DPO) | ✅ | ❌ | ❌ | ❌ | ⭐ |
| Pregnancy mode (kick counter, contractions) | ✅ | ❌ | ❌ | ❌ | ⭐ |
| Postpartum & menopause modes | 🟡 selectable modes only; no dedicated trackers ([details](/features/cycle-hub/modes-comparison)) | ❌ | ❌ | ❌ | ⭐ |
| Dedicated content & community ecosystem | ❌ | 🟡 | ❌ | 🟡 | ⭐ |
| **Everything Else** | | | | | |
| Food logging & barcode scanning | ✅ | ❌ | ❌ | 🟡 photo only | ❌ |
| Imports sleep stages & HRV | ✅ | ❌ | ❌ | 🟡 | 🟡 |
| Medication & GLP-1 tracking | ✅ | ❌ | ❌ | ❌ | ❌ |
| CSV import & free data export | ✅ | ✅ | ✅ | 🟡 | 🟡 |
| Web application | ✅ | ✅ | ❌ mobile only | ❌ mobile only | ❌ mobile only |
| Granular family & caregiver sharing | ⭐ | ❌ | ❌ | ❌ | ❌ |
| MCP server + bring your own LLM | ⭐ | ❌ | ❌ | ❌ | ❌ |

### Device & Platform Ecosystems

These are the dashboards that ship with your phone or watch. They are already installed, nothing beats them at reading their own sensors, and they are increasingly moving into nutrition. Samsung added barcode scanning, and Garmin launched full food logging for Connect+ subscribers in January 2026. Apple is the only one that splits the job across two apps — Fitness holds workouts and rings, Health holds everything else — so we treat them as one column. The catch is the same in every case: the good parts are gated behind their hardware, and your data lives in their cloud.

SparkyFitness is less a rival here than a destination: it **ingests from all of them**, so you can keep the hardware you like and still own the data.

| | **SparkyFitness** | Apple Health & Fitness | Samsung Health | Garmin Connect | Google Health / Fitbit |
| --- | :---: | :---: | :---: | :---: | :---: |
| Comparable to SparkyFitness? | — | Partial | Partial | Partial | Partial |
| Works without buying their hardware | ✅ | ❌ iPhone required | ✅ any Android or iPhone | ❌ Garmin device required | 🟡 limited without a device |
| Self-hostable | ⭐ | ❌ | ❌ | ❌ | ❌ |
| Base cost | Free | Free | Free | Free | Free |
| Paid tier | None | Fitness+ — videos, not tracking | None | Connect+ | Premium |
| First-party telemetry documented | None found | Opt-in | Yes | Yes | Yes |
| **Tracking** | | | | | |
| Food logging with a database & barcode | ✅ | ❌ third-party only | 🟡 smaller database, regional | 💰 Connect+ | 🟡 reduced since the rebrand |
| Food photo recognition | ✅ | ❌ | ❌ | 💰 Connect+ | ❌ |
| Nutrition goals & macro reporting | ✅ | ❌ | 🟡 | 💰 Connect+ | 🟡 calorie budget retired in 2026 |
| GPS activities, laps & route maps | ✅ | ✅ | ✅ | ⭐ | ✅ |
| Strength training & set logging | ✅ | 🟡 workouts, not sets/reps | 🟡 | ✅ | ✅ |
| Structured running programs | ✅ 16 built in, incl. a [Zone 2 base](/features/exercises/zone-2-program) | ? | ? | ✅ Garmin Coach (5K, 10K, half marathon) | ? |
| Measures sleep stages, HRV, respiration | ❌ imports only | ⭐ own sensors | ⭐ own sensors | ⭐ own sensors | ✅ own sensors |
| Fasting tracking | ✅ | ❌ | ❌ | ❌ | ❌ |
| Cycle & pregnancy tracking | ✅ | ✅ | ✅ | 🟡 | ✅ |
| Mood & mental-health logging | ✅ | ⭐ clinical assessments | 🟡 stress tracking | ❌ | 🟡 |
| Medication tracking | ✅ GLP-1 titration | ✅ with reminders | ✅ with reminders | ❌ | 🟡 |
| Medical records | ❌ | ⭐ | ✅ | ❌ | ⭐ |
| AI health coach | 🟡 beta | ❌ | 🟡 | 🟡 | 💰 Gemini coach |
| **Ownership** | | | | | |
| Data stays on your infrastructure | ⭐ | ❌ on-device + iCloud | ❌ | ❌ | ❌ |
| Aggregates data from other vendors | ✅ 8+ services | ✅ via HealthKit | ✅ via Health Connect | 🟡 | ✅ via Health Connect |
| Full database backup & restore | ✅ | 🟡 XML export | ❌ | ❌ | ❌ |
| CSV import of your existing history | ✅ | ❌ | ❌ | 🟡 | ❌ |
| Granular family & caregiver sharing | ⭐ 7 permissions | 🟡 Health Sharing | ? | 🟡 | 🟡 |
| Web application | ✅ | ❌ | ❌ | ✅ | 🟡 |
| Open REST API + API keys | ✅ | ❌ on-device SDK only | 🟡 partner only | 🟡 partner only | 🟡 partner only |
| MCP server + bring your own LLM | ⭐ | ❌ | ❌ | ❌ | ❌ |
| Social feed & challenges | 🟡 [challenges](/features/challenges), no feed | ✅ Activity sharing | ✅ Together | ⭐ | 🟡 |

---

## Pricing Snapshot

US list prices, before tax, on 14 August 2026. Taken from each app's own App Store listing, except Google Health, which is [Google's own announced price](https://blog.google/products-and-platforms/products/google-health/google-health-coach/). They vary by country and promotion, and they change often, so check the vendor before relying on them.

| App | Free tier | Paid tier | Monthly | **Annual** |
| --- | :---: | --- | --- | --- |
| SparkyFitness | Full | — | — | **Free** |
| wger | Full | — | — | **Free** |
| MyFitnessPal | 🟡 ad-supported | Premium / Premium+ | $24.99 | **$99.99** |
| Google Health | 🟡 | Premium | $9.99 | **$99.00**; needs a Fitbit or Pixel Watch |
| MacroFactor | ❌ trial only | Subscription | $11.99 | **$71.99**; bundle $89.99 |
| Zero | ❌ trial only | Zero Plus | $9.99 | **$69.99** |
| Cronometer | 🟡 strong | Gold | $10.99 | **$59.99** |
| Flo | ❌ | Premium | $7.49 – $14.99 | **$59.99** |
| YAZIO | 🟡 ad-supported | PRO | $11.90 | **$47.90** |
| Lose It! | 🟡 ad-supported | Premium | $9.99 | **$39.99**; lifetime $49.99 – $59.99 |
| Strong | 🟡 free forever | PRO | $4.99 | **$29.99**; lifetime $79.99 |
| Hevy | 🟡 generous | Pro | $2.99 – $3.99 | **$23.99**; lifetime $74.99 |
| Garmin Connect | Full | Connect+ | $6.99 | **$69.99**; base app free |
| Apple Health & Fitness | Full | Fitness+ (workout videos) | $9.99 | **$79.99**; all tracking is free |
| Samsung Health | Full | — | — | **Free** |

---

## Where SparkyFitness Stands Out

- **You own the whole stack.** Postgres, API, web app, and mobile apps all run on hardware you control, with no telemetry we are aware of and no vendor able to change the terms on you.
- **Nothing is behind a paywall.** The features commercial apps charge for are included: per-meal macro breakdowns, custom nutrient dashboards, wide-range and custom date reports, macro goals that differ by weekday, food photo logging, and data export. MyFitnessPal gates most of that behind a $99.99/year subscription.
- **Breadth of health data in one place.** Nutrition, strength training, GPS activities, water, sleep, fasting, mood, blood glucose, medication and GLP-1 tracking, body measurements, and cycle, TTC and pregnancy tracking live in a single database. Matching that commercially means three or four subscriptions at once, something like Cronometer plus Hevy plus Flo, and still getting no unified report across them.
- **Real household support.** [Family & Friends Sharing](/features/family-friends-sharing) grants seven independent permissions to a partner, parent, trainer, or coach, with an access end date revoked automatically at the database level. The boundaries are enforced by PostgreSQL Row-Level Security, not by application code that can be bypassed.
- **Goals that bend to you.** Per-nutrient direction (minimum, maximum, or target range), saved goal presets you can switch between, weekly plans with different targets per weekday, user-defined custom nutrients, five BMR formulas, and Adaptive TDEE that regresses intake against your weight trend.
- **Deep analytics without a subscription.** Sleep staging, HRV, respiration and body battery; muscle-group recovery and exercise-variety scoring; personal-record and 1RM progression; lap splits and GPS route maps; fasting and medication reports; correlation analysis across measurements. Much of the underlying device data is imported rather than measured by SparkyFitness, but the analysis on top of it is yours, and free.
- **Provider choice instead of provider lock-in.** Thirteen food and recipe providers (plus legacy Nutritionix where it is already configured): Open Food Facts, USDA, FatSecret, Mealie, Tandoor, YAZIO, Norish, the Swiss Food Database, the Canadian Nutrient File, the Swedish Food Agency, CookTool, NutrientGraph and food-info.org; health data from Garmin, Fitbit, Google Health, Oura, Polar, Strava, Withings, COROS, or Hevy; plus Apple Health and Health Connect through the mobile apps.
- **Bring your history with you.** CSV import covers foods, exercises, exercise history, the food diary, and health data, so switching in does not mean starting from zero.
- **An MCP server, and your choice of AI provider.** Point Claude, Cursor, or any MCP-capable assistant at your own health data over an RLS-scoped API key. See [MCP Server](/features/mcp-server). AI features can run against OpenAI, Anthropic, Google, Mistral, Groq, OpenRouter, any OpenAI-compatible endpoint, or a fully local Ollama model, so they need not mean sending your food diary to a third party.

## Where SparkyFitness Is Not the Best Choice

We would rather you pick the right tool than the one on this page.

- **Choose wger** if OSI-licensed open source, structured workout programming, offline mobile logging, or gym-management features are your priority. wger is AGPL-3.0 and accepts contributions on standard terms; SparkyFitness does not.
- **Choose Cronometer** if curated micronutrient accuracy is your priority: roughly 95 tracked nutrients against a lab-verified database, on one of the best free tiers in the category.
- **Choose MacroFactor** if adaptive nutrition coaching is your priority. Its expenditure model and continuous target adjustment are the product, refined over years. SparkyFitness's Adaptive TDEE is a calculation, not a coaching system.
- **Choose MyFitnessPal** if restaurant and packaged-goods coverage matters most, particularly in the US, or if you want a large social community.
- **Choose Hevy** if strength-training UX, smartwatch logging, and a large social feed of shared routines are your priority. SparkyFitness [integrates with Hevy](/features/settings/external-providers) rather than competing with it.
- **Choose Strong** if you want serious strength tracking without a social layer. Its muscle heat map, RPE tracking, Apple Watch app, and free CSV export are excellent.
- **Choose Zero** if fasting is your primary use case. Protocol guidance and streaks are its whole product. SparkyFitness has a fasting timer, reports, and goal and pre-end alerts on mobile, but fasting is one feature among many.
- **Choose Flo** if reproductive health is your primary use case. Its dedicated content ecosystem and community go well beyond [Cycle Hub](/features/cycle-hub/), and postpartum and menopause are only selectable modes here, without dedicated trackers.
- **Choose YAZIO** if you want a large curated recipe library with fasting bundled in. SparkyFitness [reads food data from YAZIO](/features/settings/external-providers) rather than replacing it.
- **Choose Apple Health & Fitness** if you are all-in on iPhone and want zero setup. It is free, already installed, holds your medical records, and logs medications *with reminders*. SparkyFitness also has [medication reminders](/features/medications) in the mobile app, with Taken / Skip / Snooze on the notification, but Apple's are built into the system. Its mental-health assessments are also more thorough than our mood tracking. It does not log a meal, and it holds your data where you do not control it.
- **Choose Samsung Health** if you are on Android and want everything in one free app with no setup. It reads its own sensors, holds medical records, and now scans barcodes. The food database is thin compared to a dedicated tracker, but it costs nothing.
- **Choose Garmin Connect+** if you own a Garmin and want one place for everything. Body Battery, HRV status, training load and race predictions come straight from the sensors, and since January 2026 Connect+ also does full food logging with a global database, barcode scanning and AI photo recognition. At $69.99/year it is now a genuine nutrition competitor, not only a watch dashboard, though it still assumes you bought the watch. Keep it either way and [sync it into SparkyFitness](/features/settings/external-providers).
- **Choose Google Health** if you want one hub for clinical records alongside fitness data. It [replaced the Fitbit app](/features/settings/google-health) in May 2026, aggregates hundreds of sources through Health Connect, and adds a Gemini coach that SparkyFitness has no equivalent to.
- **Choose FitTrackee** if GPS activities are your focus: it ingests GPX and several other formats, and is built around that. SparkyFitness [records GPS activities](/features/exercises/gps-activity-recording) on the phone and watch, imports `.fit` and GPX, and can [generate routes](/features/exercises/route-generation), but supports fewer formats.
- **Choose Waistline, FoodYou, or OpenNutriTracker** if you want a simple offline calorie counter on one phone. Running a Postgres instance for that is the wrong trade.

## Known Limitations

Being straight about the gaps:

- **AI assistant, Family & Friends sharing, and API documentation are beta.** Expect rough edges.
- **Some integrations are less tested than others.** Strava is marked partially tested and YAZIO uses an unofficial API; write-back to Apple Health and Health Connect is a recent addition still being iterated on.
- **Device metrics are imported, not measured.** Sleep stages, HRV, respiration, body battery, GPS traces, and blood glucose come from your watch, phone, or meter. SparkyFitness stores, analyses, and charts them; it does not generate them.
- **The recipe book is new.** Saved meals carry steps, times, tags and a source link, scale to another number of servings and can be imported from a web page, text or a photo, but there is no cook mode or shopping list yet.
- **Only a small social layer.** There is no feed and no following. [Challenges](/features/challenges) give friends on the same server a leaderboard or group goal, and sharing is otherwise delegated caregiver access, not a community.
- **No grocery or shopping lists**, and no macro/carb cycling scheduling.
- **No server-side reminders.** Medication and check-in reminders are local notifications from the mobile app; there is no background notification service, so cycle and ovulation reminders remain on the roadmap.
- **Offline use on mobile is partial.** Workouts, food, water, medications, mood, measurements and symptoms can be logged without a connection and are uploaded later ([Offline Use](/features/exercises/offline-workouts)); most other screens need your server. wger and the local-first Android trackers beat us here.
- **Postpartum and menopause cycle modes are selectable but have no dedicated trackers** such as lochia, breastfeeding or HRT logs ([Cycle Hub modes](/features/cycle-hub/modes-comparison)).
- **The food database is only as good as your provider.** There is no SparkyFitness-curated, verified database behind it.
- **The docs you are reading are incomplete.** Several feature pages are still stubs.
- **Breaking changes happen between releases.** Read the release notes before upgrading, and do not auto-update containers.

---

## If it does not work

A price or a row here looks wrong. Open the vendor's own page that week, because plans change without notice, and tell us in an issue so the row gets fixed.

Next step: [Getting Started](/features/getting-started) to set up your own instance.

*Wrong about something? A price that changed, a feature we missed, a ⭐ we didn't earn? [Open an issue](https://github.com/CodeWithCJ/SparkyFitness/issues).*
