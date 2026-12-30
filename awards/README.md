# Limited-time awards

Each `.md` file here is one event. SparkyFitness servers read the list from this
folder on `main` a few times a day, so a new event reaches every self-hosted
server without an update. A person who reaches the goal between the two dates
keeps the badge for good; after that it can no longer be earned. Events give a
badge, never XP.

## Add an event

1. Copy an existing file and name it `<id>.md`.
2. Fill in the settings and write one or two plain sentences below them.
3. Run `pnpm run awards:build` in `shared/` and commit everything it changes.
4. Merge it at least three days before it starts.

| Setting          | What it is                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `id`             | Lowercase words and numbers joined by `-`. Never reuse one.                                                               |
| `active`         | `false` stops new awards. Badges already earned stay.                                                                     |
| `title`          | Up to 60 characters.                                                                                                      |
| `starts`, `ends` | First and last day, each person's own calendar day. At most 62 days.                                                      |
| `goal`           | `active_days`, `workouts`, `days_logged`, `sleep_nights`, `active_minutes`, `distance_km` or `steps`.                     |
| `target`         | A whole number. An event longer than a week has to leave a rest day in every seven.                                       |
| `icon`           | `star`, `gift`, `sparkles`, `snowflake`, `sun`, `flower`, `leaf`, `heart`, `trophy`, `medal`, `mountain` or `footprints`. |
| `color`          | `blue`, `green`, `orange`, `purple`, `red` or `teal`.                                                                     |

Once an event has started anywhere in the world, servers keep the version they
have and only follow a change of `active`. There is no goal for weight, eating
less or fasting, on purpose.
