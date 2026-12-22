# Backups

![The Backup Settings section with its schedule and restore form](/screenshots/settings/admin/backups.png)

A copy of the whole database and the uploads, made on a schedule or by hand. It is the fastest way back after a bad change.

## Make a backup

1. Open **Admin**, then **Backup Settings**.
2. Turn **Enable Scheduled Backups** on, pick the days, the time and how long to keep each file, then press **Save Settings**.
3. To make one now, press **Run Manual Backup Now**. **Last Backup Status** tells you when it last worked.

| Control | Effect |
| --- | --- |
| Enable Scheduled Backups | The schedule runs without you |
| Backup Days | The days of the week that get a backup |
| Backup Time (timezone) | The hour it runs, in the server's time zone |
| Keep backups for (days) | Older files are deleted after this many days |
| Backup Location | The folder on the server. In Docker it is the container path |
| Last Backup Status | The result of the latest run, or **N/A** |
| Run Manual Backup Now | Writes a file at once |
| Available Backups | Opens the list, which shows **File Name**, **Started**, **Completed** and **Size**, with **Download** and **Restore** on each row |

## Restore a backup

Press **Restore** on a row, or **Choose File** under **Restore Backup**, then confirm. The server replaces all current data with the file, signs you out, and you must restart the server by hand.

When the database user cannot create databases (common on an external database) or cannot end every connection to the live database, the restore replaces the data in place, and the server first backs up your current data; that backup then appears in **Available Backups**, so you can go back to it.

**Restore replaces every account, entry and setting.** Keep a second copy that this app never touches, and use the 3-2-1 rule: three copies, on two kinds of media, with one away from the machine.

A restore only runs SQL and data from the backup: it uses the database tools in a restricted mode that refuses commands that would run programs on the server. A backup is still run as the database owner, so restore only backups you made yourself. A backup that holds a link (a shortcut to another folder) inside the uploads is refused, and the message names the entry. Restore needs recent PostgreSQL client tools (13.22, 14.19, 15.14, 16.10, 17.6, 18 or newer); the Docker image has them, and a manual install is told to update them.

To restore when the server will not start, use the steps in [Manual Backup and Restore](/administration/manual_backup_restore).

If it does not work, **Last Backup Status** shows the error from the run, and **Available Backups** stays empty. Check that the server can write to the **Backup Location**, and that the time is a valid `HH:MM`.

Next step: [User Management](/features/settings/admin/users) to reset a password or remove an account.
