# Sharing

![The Data Export block, with its CSV delimiters and button](/screenshots/settings/data-export.png)

Three ways to share: with people, with apps, and as a file you keep.

## With people

**Family & friends** lets someone read or log data for you. Each invitation carries its own permissions, from reports only to the whole diary. Set them in **Settings → Family Access**; the [permission table](/features/family-friends-sharing) shows what each one opens.

**Challenges** share your display name, your scores and the workouts behind them, and nothing else. See [Challenges](/features/challenges).

**The Achievements leaderboard**, once you join it, shows the name you chose, your level and your XP. See [Achievements](/features/achievements).

**A copy of a meal** goes to anyone you send its link: they add their own copy, foods included, and can change it without touching yours. See [Meals](/features/food/meals#share-a-copy-with-someone).

**Public foods and exercises** are visible to everyone using the server.

| Where | The control |
| --- | --- |
| [Food Database Manager](/features/food/food-database-manager) | A row's **...** menu, then **Share with public** or **Make private** |
| [Exercise Database Manager](/features/exercises/exercise-database-manager) | The row menu, then **Share Public** or **Make Private** |

A public item appears in search under the **Public** filter and in the meal builders.

## With apps

**Settings → Developer & Integrations → API Key Management** makes keys for other apps and for AI assistants.

1. Open that section and press **Generate New Key**.
2. Give the key a name, an **Expires In** and an **Access** level.
3. Copy the key at once; the section shows it one time only.
4. Paste it into the other app. The key's row then shows its last use.

If it does not work, the other app replies 401, so the key was deleted, has expired or is read-only and the app tried to write. Check the row's badge, and make a key with **Full access** if the app writes.

| Control | What it does |
| --- | --- |
| **Generate New Key** | Names the key and shows it once |
| **Expires In** | Never, 7 days, 30 days, 90 days or 1 year |
| **Access** | **Full access** reads and writes; **Read-only** refuses every write |
| The key list | Scope badge, created date, expiry and last use, with disable and delete |

Use a read-only key for a dashboard or an assistant that only reads. A key is the credential for the [MCP Server](/features/mcp-server).

## As a file

**Settings → Profile & Account → Data Management** has **Data Export**. Pick a comma or a semicolon, then press **Export my diary (CSV)**. The file holds the diary entries, and for each day a summary with the totals, the goals and the exercise calories. Two limits: the file takes its days from your food entries, so a day with water or workouts and no food gets no summary row; and it reads the entries 500 at a time, so a single day that fills a page and carries on into the next can lose its summary row. It is not the whole account: [Backups](/features/settings/admin/backups) make the full copy, and the library, your profile and your settings are not in the file. A cell that a spreadsheet would run as a formula gets an apostrophe in front, so a food name starting with `=` opens as text. LibreOffice shows that apostrophe.

Every table in [Reports](/features/reports) has its own **Download (CSV)**. The Prescriber-Ready card adds **Print / Save PDF Report** for an appointment.

To bring data in instead, use the importers in the same area: a food database or a food diary from CSV, a workout history, or a health record. See [Importing your data](/features/data-import).

Next step: [Family & Friends Sharing](/features/family-friends-sharing) to carry on from here.
