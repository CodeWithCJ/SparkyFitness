# Home Assistant

The SparkyFitness integration puts today's numbers into [Home Assistant](https://www.home-assistant.io/) as sensors and lets your automations log things back. It talks to your server's normal API with an API key; nothing runs on the server and nothing needs to be installed there.

What people use it for: a notification at 8 pm when no workout is logged, a physical button that logs a medication, a toothbrush that records its own brushing, a light that shows when a fast ends.

## Install

1. In SparkyFitness, open **Settings → API Key Management** and generate a key. Choose **Read-only** if you only want sensors, or **Full access** if you also want Home Assistant to log things. A read-only key is refused by every action.
2. In Home Assistant (2026.11 or later), open **Settings → Marketplace**, open the menu and choose **Custom repositories**, add `https://github.com/CodeWithCJ/SparkyFitness` with type **Integration**, then install **SparkyFitness**. The integration is not in the Marketplace catalog yet, so it won't appear in a normal search: use the custom repository until it is added to the catalog, after which you can find it by name and the custom repository entry is no longer needed.
3. Restart Home Assistant, then go to **Settings → Devices & services → Add integration → SparkyFitness**.
4. Enter your server address (for example `https://sparky.example.com`) and the API key. The integration tests them before saving.

If the server later rejects the key (you revoked it, or it expired), Home Assistant asks you for a new one. **Configure** on the integration sets how often it checks the server (1 to 60 minutes, 5 by default).

## Sensors

All values are for today unless noted. A sensor shows _unknown_ when the server has nothing for it, or when that feature is switched off or not allowed for your key; the others keep working.

| Sensor                                                                         | Shows                                                                     |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Calories eaten, remaining, burned, Calorie goal                                | kcal, the same numbers as the Dashboard                                   |
| Protein, Carbs, Fat                                                            | grams eaten                                                               |
| Water                                                                          | millilitres                                                               |
| Workouts today                                                                 | how many sessions are logged                                              |
| Last workout                                                                   | its name; the date, duration and calories are attributes                  |
| Last workout date, Days since last workout                                     | for "no workout in 3 days"                                                |
| Weight, Body fat, Waist, Muscle mass, Bone mass, Body water, Resting heart rate | your newest Check-In values, even when they were logged on an earlier day |
| Steps                                                                          | from today's Check-In                                                     |
| Sleep duration, Sleep score                                                    | your latest night                                                         |
| Mood                                                                           | today's mood, 10 to 100                                                   |
| Brushing today, Brushing streak, Brushing goal met                             | from Oral care                                                            |
| Medications taken today                                                        | doses logged as taken                                                     |
| Fasting, Fast started, Fast target end                                         | on while a fast runs; the two times are timestamps                        |

## Actions

Actions need a **Full access** key.

| Action           | Fields                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------- |
| `sparkyfitness.log_water`      | `amount_ml`                                                              |
| `sparkyfitness.log_medication` | `medication` (name or id), `once_per_day` (optional, off by default)      |
| `sparkyfitness.log_oral_care`  | `care_type` (default `brushing`)                                          |
| `sparkyfitness.log_weight`     | `weight_kg`                                                              |
| `sparkyfitness.log_mood`       | `mood_value` (10 to 100), `notes` (optional)                              |
| `sparkyfitness.start_fast`     | `hours` or `fasting_type` (for example `16:8`, the 16 is the length); sets the end goal |
| `sparkyfitness.end_fast`       | none; ends the running fast                                              |

`once_per_day` skips the dose when that medication is already logged as taken today, so a button pressed twice usually logs one dose (two calls at the very same moment can still both log).

## Automation examples

Entity ids come from the device name, so yours may differ slightly; check them under **Settings → Devices & services → SparkyFitness**.

**Log brushing when the toothbrush finishes** (replace the trigger with your toothbrush's entity):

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

## Things to know

- The integration reads and writes your own account only; it does not act for a family member.
- Weight is sent in kilograms and shown in your Home Assistant unit system.
- The calendar day is Home Assistant's, so set Home Assistant's time zone to match your SparkyFitness profile.
- Home Assistant checks the server on a timer (5 minutes by default), so a sensor can be a few minutes behind the app; an action refreshes the sensors straight away.
- **Configure → Download diagnostics** gives a file for a bug report that lists which sources returned data (a source that is off, empty or not allowed for your key looks the same) and contains no health data, address or key.
