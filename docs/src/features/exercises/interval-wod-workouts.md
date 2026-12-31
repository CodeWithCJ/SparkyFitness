# Interval, Circuit & WOD Workouts

![The Exercises library](/screenshots/exercises/exercises.png)

Interval workouts run on a clock instead of you counting. Pick **Tabata**, **EMOM**, **AMRAP**, **For Time** or a custom interval, and the player keeps work and rest on time, counts you in and marks each set when its interval ends.

When the workout runs, the top of the screen shows the phase, the round and the time left. Each set is marked **Completed** when its interval ends.

If the clock does not run, check that the workout is open in the live player: the interval clock starts only after you start the workout.

---

## Overview of Workout Formats

When creating a workout preset or starting an active session, you can choose from six specialized workout formats:

| Format | Focus / Style | Timer & Clock Behavior | Scoring & Logging |
| :--- | :--- | :--- | :--- |
| **Standard** | Traditional hypertrophy, powerlifting, bodybuilding | Stopwatch counting up (elapsed time) | Sets, reps, weight, RPE, rest timers between sets |
| **Tabata** | High-intensity interval rounds (e.g. 20s work / 10s rest) | Work/Rest interval clock with 3-2-1 countdown beeps | Automatic set completion at the end of each work interval |
| **EMOM** | Every Minute On the Minute | Repeating 60s (or custom) clock with start chimes | Work inside the minute; rest the remainder; tracks rounds |
| **AMRAP** | As Many Rounds/Reps As Possible within a fixed time cap | Global countdown clock down to `00:00` | Completed rounds + extra reps, Rx / Scaled status |
| **For Time** | Complete prescribed work as quickly as possible | Elapsed stopwatch counting up to an optional time cap | Finish time, time cap reached status, Rx / Scaled status |
| **Custom Interval / HIIT** | Custom intervals with unique work/rest targets per exercise | Dynamic multi-step interval clock with custom timers | Step-by-step automated set progression and completion |

---

## Straight Sets vs. Circuit & Multi-Round Training

**Straight sets** and **circuit or multi-round** workouts behave differently in the player. Pick the one that matches the way you train:

```
STRAIGHT SETS (Standard Strength)
Exercise A: Set 1  ──>  Set 2  ──>  Set 3
                          │ (Complete all sets of A first)
                          ▼
Exercise B: Set 1  ──>  Set 2  ──>  Set 3

─────────────────────────────────────────────────────────────

CIRCUIT / MULTI-ROUND (Tabata, EMOM, HIIT)
Round 1: Exercise A (Set 1)  ──>  Exercise B (Set 1)  ──>  Exercise C (Set 1)
                                                                │
Round 2: Exercise A (Set 2)  ──>  Exercise B (Set 2)  ──>  Exercise C (Set 2)
                                                                │
Round 3: Exercise A (Set 3)  ──>  Exercise B (Set 3)  ──>  Exercise C (Set 3)
```

### 1. Straight Sets (Single Exercise Focus)
In straight sets, you perform all assigned sets for a single movement before moving on to the next exercise (e.g. 3 sets of Bench Press, followed by 3 sets of Incline Dumbbell Press).
* Best suited for: **Standard** workouts.
* Logging behavior: You log weight and reps for Set 1, rest, log Set 2, rest, and complete the exercise before advancing.

### 2. Circuit & Multi-Round (Tabata, EMOM & HIIT)
In a circuit, you perform one set of each exercise in succession to complete a "Round", then repeat the entire cycle for the prescribed number of rounds.
* Best suited for: **Tabata**, **EMOM**, **AMRAP**, **For Time**, and **Custom Interval / HIIT**.
* Logging behavior: The interval HUD steps through each exercise in Round 1 (e.g. Pull-ups $\rightarrow$ Push-ups $\rightarrow$ Squats), then moves on to Round 2 (Pull-ups $\rightarrow$ Push-ups $\rightarrow$ Squats) until all rounds are finished.

---

## Active Workout HUD & Audio Engine

When you launch an interval workout on Web or Mobile, SparkyFitness activates the **Active Interval HUD**:

```
┌────────────────────────────────────────────────────────┐
│  TABATA 20/10                  ROUND 2 OF 8 (STEP 1/3) │
│                                                        │
│                    WORK PHASE                          │
│                                                        │
│                     00:16                              │
│                                                        │
│       Current: Pull-ups (Bodyweight x 10 reps)         │
│       Next: Push-ups (Bodyweight x 15 reps)            │
│                                                        │
│    [ ◀ Prev ]      [ ⏸ Pause / ▶ Resume ]     [ Next ▶ ]│
└────────────────────────────────────────────────────────┘
```

### Key HUD Features

1. **Phase Color Coding**:
   - 🟢 **Work Phase (Green)**: High-intensity effort interval. Focus on executing repetitions with clean form.
   - 🔵 **Rest Phase (Blue)**: Rest and recovery interval. Catch your breath and prepare for the upcoming exercise.
   - 🟡 **Preparation / Transition (Yellow)**: Initial countdown before the first round begins.
2. **Audio & Haptic Cues**:
   - **3-2-1 Countdown**: Short audio warning beeps play during the final 3 seconds of any work or rest interval.
   - **Phase Transition Chime**: A distinct higher-frequency chime sounds the moment a new phase begins.
   - **Workout Finish**: A celebratory finish alert plays when all rounds and sets are completed.
3. **Zero-Drift Timer Clock**:
   - The workout clock is synchronized with absolute wall-clock timestamps (`performance.now()` and epoch timestamps).
   - If your phone screen sleeps, locks, or you switch apps, the clock **does not drift or freeze**. When you reopen the app, the timer instantly resumes at the exact second.

---

## Automated Set Completion

To keep your hands free during high-intensity sessions, SparkyFitness features **Smart Auto-Completion**:

* **How it Works**: When the countdown timer for a **Work Phase** reaches `00:00`, the active set is automatically marked as **Completed** in your session draft.
* **Preserved Metrics**: The target reps, weight, or distance prescribed in your preset are preserved.
* **On-the-Fly Adjustments**: You can tap any completed set at any time during or after the workout to adjust the actual reps performed, add extra weight, or mark a set as incomplete if needed.

---

## WOD Formats: AMRAP & For Time

CrossFit and functional fitness workouts require specialized scoring parameters. SparkyFitness provides native support for **AMRAP** and **For Time** modalities.

### AMRAP (As Many Rounds / Reps As Possible)

* **Goal**: Complete as many rounds and reps of the prescribed movement circuit within a strict time limit (e.g., *20-Minute AMRAP: 5 Pull-ups, 10 Push-ups, 15 Air Squats*).
* **Clock**: A global countdown clock runs down from the time cap to zero.
* **Fast Round Logging**: A prominent `+1 Round` button allows you to tap each time you finish a full circuit without navigating between individual exercise rows.
* **Scoring Metric**: Recorded as `Rounds + Extra Reps` (e.g., `8 Rounds + 12 Reps`).

### For Time

* **Goal**: Complete all prescribed exercises and rep schemes as fast as possible (e.g., *Fran: 21-15-9 Thrusters and Pull-ups*).
* **Clock**: An elapsed stopwatch counts upward from `00:00`.
* **Optional Time Cap**: If a time cap is configured (e.g. 15 minutes) and you do not finish before time expires, the workout is scored as **Time Capped (CAP)** with remaining reps noted.
* **Scoring Metric**: Recorded as total finish time (e.g., `07:42`).

### Split clock and hybrid races

The split clock times a For Time workout part by part, so you see where the time went. Each set is one part, ended with one large button. It works in the app and on the web. Turn it on with **Split clock** at the top of the workout; it is on already for a workout made from a race template, where runs make up every other exercise.

| Control | What it does |
| :--- | :--- |
| **Start** | Starts the clock on the web (the app starts after its countdown); with transitions on, starts the next part once you get there |
| **Next** / **Finish** | Ends the current part and starts the next one. **Finish** ends the last part only; then select **Finish Workout** on the web or **End Workout** in the app to finish the workout |
| **Transitions on / off** | Times the move between parts on its own; on by default for eight runs and eight stations |
| **Undo last tap** | Puts the last part back on the clock |
| **−5** / **+5** | Moves five seconds from a finished part to its neighbour; the total stays the same |
| **Target time** | A goal total; the clock shows how far ahead or behind you are. On the web, enter it before you select **Start**; in the app, before the first part ends |
| **GPS ends runs** | App only, on a run with a distance: the run ends itself once your phone has measured it |

**GPS ends runs** works while the workout screen is open and needs location access. Indoors or on a treadmill, tap **Next** when the machine shows the distance.

A target is shared out like your last attempt at the same workout. With no earlier attempt, the runs share a little over half the time equally and the stations share the rest.

When you have done the same workout before (the same parts in the same order), the clock shows that total, and the summary shows how each part compares.

### Templates

**Hybrid race** (on **Workout Presets** on the web, and on the program screen beside **For runners** in the app) makes an editable preset.

| Control | What it does |
| :--- | :--- |
| **Race** | Full race (eight runs and eight stations), Half race (four of each) or Runs and one station |
| **Division** | Women open, Men open, Women pro or Men pro; sets the station weights |
| **Station** | The station to repeat, for Runs and one station |
| **Add preset** | Saves the preset to your workout presets |

The weights come from published guides, not an official rulebook. Check your event's rules and edit the preset to match.

### On a watch

Apple Watch and Wear OS show the current part's time and the total. The check button ends the part, there is no rest countdown between parts, and Finish ends the workout. The start of each transition is tapped on the phone. Heart rate measured by the watch shows for each part on the web Diary.

After the workout, the summary shows running, station and transition time, a bar for each part, how much your runs slowed and which station took longest. On the web the same summary is on the workout's card in the Diary. Build a race with one exercise per part (add **Run** again for each leg), with its distance and weight on the set.

The runs count toward your distance, but not toward records, race predictions or fitness estimates, because they are run tired.

---

## Rx vs. Scaled Scoring & Scaling Notes

Every WOD workout can be logged with competition-standard division tracking:

* **Rx (As Prescribed)**: Selected when all exercises were completed exactly as written (prescribed weights, official movement standards, and no modifications).
* **Scaled**: Selected if weights were reduced, movements were substituted (e.g., jumping pull-ups or ring rows instead of bar muscle-ups), or reps were altered.
* **Scaling Notes**: When logging a Scaled score, you can record custom notes detailing exactly what was modified (e.g., *Used 40kg barbell instead of 60kg; subbed knee push-ups*).

### Diary & History Badges

Completed interval and WOD sessions display high-visibility badges in your Daily Exercise Diary and history feeds:

* `AMRAP 20:00` • **14 + 5 Rx**
* `For Time` • **08:14 Scaled**
* `Tabata` • **8 Rounds Completed**

---

## Creating & Scheduling Interval Presets

To create an interval workout preset:

1. Navigate to **Exercises** $\rightarrow$ **Workout Presets** in the web or mobile app.
2. Click **Create Preset**.
3. Select your desired **Format** from the dropdown (*Tabata, EMOM, AMRAP, For Time, Custom Interval, or Standard*).
4. Configure the format parameters:
   - **Rounds**: Total number of circuit iterations (e.g., 8 rounds for Tabata).
   - **Work Time (seconds)**: Duration of high-intensity effort per interval.
   - **Rest Time (seconds)**: Duration of recovery between intervals.
   - **Time Cap (minutes)**: Global time limit (for AMRAP and For Time).
5. Add your exercises and target reps / weights.
6. Save the preset. You can now launch it directly from the preset menu or schedule it into your sequential or weekly **Workout Plan**. The AI assistant and MCP tools can also create format presets, inspect timers, and record WOD scores directly.

Next step: [Guided Workouts](/features/exercises/guided-workouts) to carry on from here.
