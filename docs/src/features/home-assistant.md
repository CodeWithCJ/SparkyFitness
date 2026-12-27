# Home Assistant

![The API Key Management section](/screenshots/settings/api-keys.png)

Today's numbers as sensors in [Home Assistant](https://www.home-assistant.io/), plus actions that log back to your server. It uses the normal API with an API key, and it installs nothing on the server.

People use it for a notification at 8 pm when no workout is logged, a button that logs a medication, a toothbrush that records its own brushing, or a light that shows when a fast ends.

## Install

1. In SparkyFitness, open **Settings → API Key Management** and make a key. **Read-only** gives the sensors only. **Full access** also allows the actions, and every action refuses a read-only key.
2. In Home Assistant 2026.11 or later, open **Settings → Marketplace**, open its menu, choose **Custom repositories**, and add `https://github.com/CodeWithCJ/SparkyFitness` as an **Integration**. Install **SparkyFitness**. It is not in the catalog yet, so a normal search finds nothing; once it is listed you can install it by name and drop the custom repository.
3. Restart Home Assistant, then open **Settings → Devices & services → Add integration → SparkyFitness**.
4. Enter the server address, such as `https://sparky.example.com`, and the key. Both are tested before saving, and one server is allowed per Home Assistant. A key that is later refused makes Home Assistant ask for a new one.

## What it shows

A sensor reads *unknown* when the server has nothing for it or its feature is off. The other sensors keep working.

| Sensor | Shows |
| --- | --- |
| Calories eaten, remaining, burned and goal | kcal, as on the Diary |
| Protein, carbs and fat | Grams eaten. Supplement doses count |
| Water and Steps | Millilitres drunk today, and today's steps from Check-In |
| Workouts today | The count. **Last workout** is its name, with the date, length and calories as attributes. **Last workout date** and **Days since workout** sit beside it |
| Weight, Body fat, Waist, Muscle mass, Bone mass, Body water, Resting heart rate | The newest Check-In values, even from an earlier day |
| Sleep duration and Sleep score | The latest night. The score is the device's own when it gave one, else Sparky's |
| Mood | Today's mood, 10 to 100 |
| Brushes today, Brushing streak, Medications taken today | From Oral care and the medication log |
| Fast started and Fast target end | Timestamps while a fast runs |
| **Fasting** (switch) | On while a fast runs. Its start, target end and protocol are attributes |
| **Brushing goal met** (switch) | On when today's goal is reached. Unknown while oral care is off |

## Actions

| Action | Fields |
| --- | --- |
| `sparkyfitness.log_water` | `amount_ml`, 1 or more |
| `sparkyfitness.log_drink` | `container`, a water container or drink preset name or id; `drinks`, 1 to 20, 1 by default |
| `sparkyfitness.log_medication` | `medication`, a name or an id; `once_per_day`, off by default |
| `sparkyfitness.log_oral_care` | `care_type`, `brushing` by default |
| `sparkyfitness.log_weight` | `weight_kg`, 1 to 700 |
| `sparkyfitness.log_mood` | `mood_value`, 10 to 100; `notes` |
| `sparkyfitness.start_fast` | `hours`, 1 to 72, or `fasting_type` such as `16:8`. With `hours` and no type, the fast is named **Custom Fast** |
| `sparkyfitness.end_fast` | None |

**once_per_day** skips the dose when that medication is already logged today, so a button pressed twice logs one dose. Two calls in the same moment can still both log.

**Log drink.** `sparkyfitness.log_drink` logs a saved water container or quick-add drink preset (including any linked food entry and hydration factor), rather than a raw millilitre amount.

## Good to know

- It reads and writes your own account only, never a family member's. Weight goes in kilograms and shows in your unit system.
- The day is Home Assistant's, so set its time zone to match your profile. Entity ids come from the device name; check yours under **Settings → Devices & services → SparkyFitness**.
- A sensor can trail the app by one poll, and an action refreshes every sensor at once. **Configure** sets the interval, 1 to 60 minutes, 5 by default.
- **Configure → Download diagnostics** gives a file for a bug report. It lists which sources returned data, and a source that is off, empty or not allowed for your key looks the same as any other. The file holds no health data, address or key.
- Home Assistant checks the server on a timer, so a sensor can trail the app by a few minutes.

## Automation examples

Entity ids come from the device name, so yours may differ. Check them under **Settings → Devices & services → SparkyFitness**.

**Log brushing when the toothbrush finishes** (use your toothbrush's own entity):

```yaml
triggers:
  - trigger: state
    entity_id: sensor.my_toothbrush_mode
    from: brushing
actions:
  - action: sparkyfitness.log_oral_care
    data:
      care_type: brushing
```

**A button logs your medication, once a day:**

```yaml
triggers:
  - trigger: state
    entity_id: event.my_zigbee_button
actions:
  - action: sparkyfitness.log_medication
    data:
      medication: Vitamin D
      once_per_day: true
```

**Remind you at 8 pm when no workout is logged:**

```yaml
triggers:
  - trigger: time
    at: "20:00:00"
conditions:
  - condition: numeric_state
    entity_id: sensor.sparkyfitness_workouts_today
    below: 1
actions:
  - action: notify.notify
    data:
      message: No workout logged today.
```

**Tell you an hour before a fast ends:**

```yaml
triggers:
  - trigger: template
    value_template: >
      {% set end = states('sensor.sparkyfitness_fast_target_end') %}
      {{ end not in ['unknown', 'unavailable']
         and 0 < (as_timestamp(end) - now().timestamp()) < 3600 }}
actions:
  - action: notify.notify
    data:
      message: Your fast ends within the hour.
```

## If it does not work

A sensor shows **Unavailable**. Check the API key in the integration, and that the server address ends with no path. A read-only key also refuses every action, and the action then reports an error.

Next step: [NFC Tags](/features/nfc-tags) to carry on from here.

## Live workout cues

For a cue when a rest ends, create a [Home Assistant webhook trigger](https://www.home-assistant.io/docs/automation/trigger/#webhook-trigger) accepting POST with a long random ID. Keep the URL secret. Use a public HTTPS webhook URL reachable from SparkyFitness. Private and loopback addresses are blocked. Only allow remote calls if you are comfortable exposing that trigger. Limit its actions to something harmless, such as a short flash on a light that supports it.

1. In web Settings → Outbound Webhooks, add the URL and select only `workout.rest.completed` for this cue. Leave unrelated events unchecked.
2. On the phone, enable **Live workout webhooks** in Workout Settings. Start a workout and log a set with a rest before the next one.
3. Check the automation trace when the countdown ends. If using a shared endpoint, check `trigger.json.event` before acting so a test delivery does not fire the light.

The six event names are `workout.started`, `workout.set.started`, `workout.set.completed`, `workout.rest.started`, `workout.rest.completed` and `workout.completed`. The usual webhook envelope contains `data.sessionId`, `data.occurredAt` (Unix milliseconds) and, for sets and rests, `data.setId`. A rest refers to the upcoming set. Starting a set early or skipping rest cancels that timer.

These cues bypass sensor polling. They are client-reported: an authenticated client with write access to the account can submit a cue even if the phone setting is off. The server does not confirm that the workout transition occurred. A webhook signature verifies delivery from SparkyFitness; it does not verify the transition. Use cues for harmless notifications only.

Delivery is best effort. A suspended phone may miss a cue. Events more than 15 seconds from server time are dropped, so keep both clocks in sync. Offline uploads never replay cues.
