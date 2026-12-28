# Manual Backup and Restore

![The Admin tab, where backups are managed](/screenshots/settings/admin.png)

Back up the database and the uploads by hand, and put them back on the host when the app cannot do it for you.

Use this page when the server will not start, or when you move to a new machine. The owner's normal path is **Admin → Backup Settings**, where **Run Manual Backup Now** makes an archive and **Available Backups** lists them with a **Restore** button. The steps below work on the host instead.

## 1. Manual Backup

While the application provides scheduled backups, you can manually trigger a backup if needed. The in-app backup process creates a combined archive containing the PostgreSQL database dump and the `uploads` directory.

**Important Note:** This backup functionality is new and should be used with caution. While it creates a backup, it's highly recommended to create additional backups independently of this application. Always follow the 3-2-1 backup strategy (3 copies of your data, on 2 different media, with 1 copy offsite) to ensure data safety. The functionality of restore may not work properly in all scenarios, so do not rely solely on this in-app backup.

**Location of Backups:**
All backup files are stored in a Docker volume mounted to the `SparkyFitnessServer` service. The default path within the container is `/app/SparkyFitnessServer/backup`. You will need to access this volume from your Docker host.

A backup is built in the `.tmp` folder inside the backup directory and only moved into the backup directory once it is complete, so a backup that fails or is cut off never shows up as a backup. If the server is killed while a backup runs, its unfinished files stay in `.tmp`; the next backup clears anything there that is more than a day old, and you can delete the rest while no backup is running.

**How a restore from the admin page works:**

In **Backup Settings → Available Backups**, choose **Restore** next to the backup you want and confirm the file name. The server uses that archive directly. Use the **Restore Backup** upload field in Backup Settings for an archive stored on another device.

The server loads the archive beside your data: the database into a new database named after yours with `_restore_` and a random suffix added, and the uploads into a folder under `uploads/_staging`. It then brings that copy up to the running version's database schema, as a server start would. The app keeps showing your current data meanwhile, but every server instance refuses new changes (`503`, with `Retry-After`) and stops scheduled jobs from using the database until the restore is done. A request already running when the restore started can still save a change until the swap; that change stays only in the kept previous database. A refused change is not saved; make it again once the restore has finished. If the server stops during a restore, the next restore first drops the copy it left behind.

Once everything has loaded, the server closes the current database to new connections, ends the sessions still open on it, including other server instances', and renames both databases in one step: the restored copy takes your database's name, and the previous database is kept as `<name>_pre_restore_<date>_<time>` (UTC). The previous uploads are kept in `uploads/_staging/pre-restore-<date>_<time>`. Requests in that moment fail once and work again on the next try. The restored database carries a comment (`COMMENT ON DATABASE`) that marks this restore; the previous database keeps its own.

If the archive is damaged, the load fails, or the swap cannot happen, your current data is left as it was. The uploads move only after the database swap. Until they are in, the database's comment ends in `unfinished: uploads in restored-…`, and every server instance keeps refusing changes, jobs and backups. If moving them fails, or the restore loses its connection to the database first, the restore says so, and the first instance that can take over finishes it: each instance looks again every half minute while the mark is there, and when it starts. The restore is finished once the comment no longer contains `unfinished: uploads in restored-`. Only one restore runs at a time; a second one is refused until the first has finished. With more than one server instance, every instance can keep running.

**Keeping or removing the previous data:** the kept database does not accept connections. Run the commands below connected to the `postgres` maintenance database (for example `psql -d postgres`), since PostgreSQL cannot rename or drop the database you are connected to. Once you are happy with the restore, delete it with `DROP DATABASE <name>_pre_restore_<date>_<time>;` and delete the `pre-restore-*` folder. To go back to it instead, stop every server instance, then run `ALTER DATABASE <name> RENAME TO <name>_unwanted;`, `ALTER DATABASE <name>_pre_restore_<date>_<time> RENAME TO <name>;` and `ALTER DATABASE <name> WITH ALLOW_CONNECTIONS true;`, then move everything in `uploads` except `_staging` into a new folder of your own (outside `uploads`) and move the `pre-restore-*` folder's contents back into `uploads` (each entry carries a short random suffix to drop). If the restore was not finished yet (its comment contains `unfinished: uploads in restored-…`), stop every instance before you rename anything, since a running one may be finishing it, and look for the `restored-*` folder the comment names. If it is there without a `.sparkyfitness-old-uploads-set-aside` file, none of the restored uploads went in: leave what is in `uploads` where it is, move only the contents of the `pre-restore-*` folder back, if there is one, and delete the `restored-*` folder. With that file in it, go on as above and delete the folder afterwards. When the folder is gone, look for the `pre-restore-*` folder with the same time in its name: with it there, every restored upload went in and only the comment was left, so go on as above. With neither folder there, the uploads were never swapped: leave `uploads` as it is and only bring the database back.

**Requirements:** room for a second copy of the database and the uploads, and a database user (`SPARKY_FITNESS_DB_USER`) that can connect to the `postgres` maintenance database. Restoring beside your data as described above also needs a user that can create databases (`CREATEDB`) and end the sessions of every role connected to your database, including `SPARKY_FITNESS_APP_DB_USER`: a superuser, or a user granted `pg_signal_backend` (`GRANT pg_signal_backend TO <user>;`, run by a superuser). That grant does not cover a superuser's sessions, so a superuser session on the database (psql, pgAdmin) also makes the restore use the in-place way below.

**Restoring in place (without `CREATEDB`):** when the database user cannot create databases or cannot end every session, for example on an external database set up with reduced privileges, the restore replaces your data in place instead:

1. It first takes a regular backup of your current data and uploads, after new changes have stopped. It shows up under **Available Backups** like any other, so going back is a restore of that backup. If that backup fails, nothing is changed.
2. It then loads the backup into your database in a single transaction: it ends the other sessions of the database user on your database (other server instances' included, which reconnect on their own), drops everything the database user owns there and loads the backup in its place. If anything fails, including a backup file that is cut short, the transaction is undone and your data is left exactly as it was.
3. Finally it brings the restored data up to the running version's schema, as a server start would, and swaps in the uploads as described above. Until both are done, the restore counts as unfinished, as above: changes stay refused, and if the upgrade fails or the restore loses its connection, the server finishes it on its own, retrying every half minute and at every start. If the upgrade keeps failing, the server log says why; to go back, restore the backup it took first by hand, as described under [Manual Restore](#_2-manual-restore-disaster-recovery), clearing the database the way that works without `CREATEDB`.

While the backup loads, the app waits instead of showing data: every request that reads the database pauses until the load is done. If a table stays busy for more than 15 seconds when the restore starts (a long report, or a session left open in a transaction), the restore stops and nothing is changed; try again later. The restore also refuses up front, changing nothing, when something in the database belongs to another database role, or when the database user holds privileges on other databases, tablespaces or server settings that one of its own roles granted, because dropping what the user owns would also revoke those. Privileges a superuser or another role granted it stay as they are. Very large databases can exceed PostgreSQL's lock table in a single transaction (`out of shared memory`, with a hint to raise `max_locks_per_transaction`); that also changes nothing.

A restore sets the database's comment (`COMMENT ON DATABASE`) to mark it as restored, replacing any comment you gave it.

## 2. Manual Restore (Disaster Recovery)

This process is for situations where the SparkyFitness application or its Docker containers are not functioning correctly, or if you need to restore to a completely new environment.

**WARNING:** This process will **permanently delete all existing data** in your PostgreSQL database and `uploads` directory before restoring from the backup. Ensure you have chosen the correct backup file.

### Prerequisites:

*   Access to your Docker host machine.
*   The `docker-compose.yml` file used to deploy SparkyFitness.
*   The full backup archive (`sparkyfitness_full_backup_YYYYMMDD_HHMMSS.tar.gz`) you wish to restore.
*   `docker` and `docker-compose` (or `docker compose`) installed on your host.
*   `psql` and `tar` utilities available on your host or within a temporary container.

### Steps:

1.  **Stop SparkyFitness Services:**
    Navigate to the directory containing your `docker-compose.yml` file and stop the server and the frontend. The database keeps running, since the steps below connect to it.

    ```bash
    docker compose stop sparkyfitness-server sparkyfitness-frontend
    ```

2.  **Identify and Access the Backup Volume:**
    Find the Docker volume associated with the `SparkyFitnessServer`'s backup directory. You can inspect your `docker-compose.yml` for volume definitions or use `docker volume ls` and `docker volume inspect <volume_name>`.
    The volume will likely be mounted to a path like `/var/lib/docker/volumes/<volume_name>/_data` on Linux hosts.

    Let's assume your backup volume is named `sparkyfitness_server_backup_data` and it's mounted to `/var/lib/docker/volumes/sparkyfitness_server_backup_data/_data`.

3.  **Prepare the Backup File:**
    Copy your chosen `sparkyfitness_full_backup_YYYYMMDD_HHMMSS.tar.gz` file into the backup volume's data directory on your host.

    ```bash
    cp /path/to/your/backup/sparkyfitness_full_backup_YYYYMMDD_HHMMSS.tar.gz /var/lib/docker/volumes/sparkyfitness_server_backup_data/_data/
    ```
    Replace `/path/to/your/backup/` with the actual path to your backup file.

4.  **Extract the Backup Archive:**
    You'll need to extract the combined archive to get the database dump and uploads archive. You can do this directly on the host if `tar` is available, or use a temporary Docker container.

    **Option A: Using host `tar` (if available):**

    ```bash
    cd /var/lib/docker/volumes/sparkyfitness_server_backup_data/_data/
    tar -xzf sparkyfitness_full_backup_YYYYMMDD_HHMMSS.tar.gz
    ```

    **Option B: Using a temporary Docker container:**

    ```bash
    docker run --rm -v sparkyfitness_server_backup_data:/backup_volume ubuntu:latest tar -xzf /backup_volume/sparkyfitness_full_backup_YYYYMMDD_HHMMSS.tar.gz -C /backup_volume
    ```
    This will extract `sparkyfitness_db_backup_YYYYMMDD_HHMMSS.sql.gz` and `sparkyfitness_uploads_backup_YYYYMMDD_HHMMSS.tar.gz` into the backup volume.

5.  **Clear Existing Database and Uploads Data:**
    **This step is destructive.** Ensure you have stopped the services and are confident in your backup. Clear the database first: its checks can stop you before anything is changed.

    *   **Clear PostgreSQL Database:**
        You need to drop and recreate the database. You can use a temporary PostgreSQL client container.
        First, get the database connection details from your `docker-compose.yml` or `.env` file (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME). The client container joins the Compose network so it can reach `sparkyfitness-db` by name: find it with `docker network ls`, usually `<folder>_sparkyfitness-network`, named after the folder holding `docker-compose.yml`. For an external database, set `DB_HOST` to its address and leave out `--network ${DB_NETWORK}` in the commands below.

        ```bash
        # Example: Replace with your actual DB details
        DB_NETWORK="sparkyfitness_sparkyfitness-network"
        DB_HOST="sparkyfitness-db"
        DB_PORT="5432"
        DB_USER="sparkyfitness"
        DB_PASSWORD="your_db_password"
        DB_NAME="sparkyfitness"

        # Drop database
        docker run --rm --network ${DB_NETWORK} -e PGPASSWORD=${DB_PASSWORD} postgres:latest dropdb -h ${DB_HOST} -p ${DB_PORT} -U ${DB_USER} ${DB_NAME}

        # Create database
        docker run --rm --network ${DB_NETWORK} -e PGPASSWORD=${DB_PASSWORD} postgres:latest createdb -h ${DB_HOST} -p ${DB_PORT} -U ${DB_USER} ${DB_NAME}
        ```
        **Without `CREATEDB`** (an external database set up with reduced privileges), the database user cannot drop and recreate the database. Clear what it owns in it instead. That leaves in place whatever another role owns in the database (outside extensions), which would then outlast the restore. It also revokes privileges on other databases, tablespaces or settings that one of the user's own roles granted it (those a superuser granted stay), and reloading the backup does not bring them back. First list both; on PostgreSQL 14 or older, leave out the last `UNION ALL` part:

        ```bash
        docker run --rm --network ${DB_NETWORK} -e PGPASSWORD=${DB_PASSWORD} postgres:latest psql -h ${DB_HOST} -p ${DB_PORT} -U ${DB_USER} -d ${DB_NAME} -c "
          SELECT 'database ' || d.datname FROM pg_database d, aclexplode(d.datacl) a
           WHERE a.grantee = to_regrole(current_user) AND d.datdba <> to_regrole(current_user)
             AND pg_has_role(current_user, a.grantor, 'USAGE')
          UNION ALL
          SELECT 'tablespace ' || t.spcname FROM pg_tablespace t, aclexplode(t.spcacl) a
           WHERE a.grantee = to_regrole(current_user) AND t.spcowner <> to_regrole(current_user)
             AND pg_has_role(current_user, a.grantor, 'USAGE')
          UNION ALL
          SELECT o.kind || ' ' || o.name FROM (
            SELECT 'schema' AS kind, n.nspname::text AS name, n.nspowner AS owner, 'pg_namespace'::regclass AS cls, n.oid
              FROM pg_namespace n WHERE n.nspname NOT IN ('public', 'information_schema') AND n.nspname NOT LIKE 'pg\_%'
            UNION ALL
            SELECT 'relation', c.oid::regclass::text, c.relowner, 'pg_class'::regclass, c.oid
              FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE c.relkind NOT IN ('i', 'I', 't') AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\_%'
            UNION ALL
            SELECT 'function', p.oid::regprocedure::text, p.proowner, 'pg_proc'::regclass, p.oid
              FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\_%'
            UNION ALL
            SELECT 'type', t.oid::regtype::text, t.typowner, 'pg_type'::regclass, t.oid
              FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
             WHERE t.typtype IN ('e', 'd', 'r', 'm') AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\_%'
            UNION ALL
            SELECT 'collation', c.oid::regcollation::text, c.collowner, 'pg_collation'::regclass, c.oid
              FROM pg_collation c JOIN pg_namespace n ON n.oid = c.collnamespace
             WHERE n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\_%'
            UNION ALL
            SELECT 'object', pg_describe_object(d.classid, d.objid, d.objsubid), d.refobjid, d.classid, d.objid
              FROM pg_shdepend d
             WHERE d.deptype = 'o' AND d.dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
               AND d.classid NOT IN ('pg_namespace'::regclass, 'pg_class'::regclass, 'pg_proc'::regclass, 'pg_type'::regclass, 'pg_collation'::regclass)
          ) o
           WHERE o.owner <> to_regrole(current_user)
             AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = o.cls AND e.objid = o.oid AND e.deptype = 'e')
          UNION ALL
          SELECT 'setting ' || p.parname FROM pg_parameter_acl p, aclexplode(p.paracl) a
           WHERE a.grantee = to_regrole(current_user)
             AND pg_has_role(current_user, a.grantor, 'USAGE')"
        ```

        Ask your database administrator not to change this user's privileges until the load has finished: the check covers only the moment it runs. If it lists anything, stop here and ask your database administrator to restore the backup, or to remove the listed objects and grant the listed privileges again afterwards. If it lists nothing, clear the database:

        ```bash
        docker run --rm --network ${DB_NETWORK} -e PGPASSWORD=${DB_PASSWORD} postgres:latest psql -h ${DB_HOST} -p ${DB_PORT} -U ${DB_USER} -d ${DB_NAME} -c 'DROP OWNED BY CURRENT_USER'
        ```

    *   **Set the current uploads aside:**
        Only once the database is cleared, so a check above that stops you leaves the files in place. Identify the Docker volume for your `SparkyFitnessServer`'s `uploads` directory (e.g., `sparkyfitness_server_uploads_data`) and move its contents into a `_previous` folder in it, which you delete once the restore works (step 9). The command marks the folder once everything is in it. Run again, for example when you repeat from step 5, it leaves a marked folder as it is and moves in only what is left otherwise. If it ends with an error, something could not be moved: fix that and run it again before going on.
        ```bash
        # Example: Assuming uploads volume is sparkyfitness_server_uploads_data
        docker run --rm -v sparkyfitness_server_uploads_data:/uploads_volume ubuntu:latest sh -c 'cd /uploads_volume && [ -e _previous/.set-aside-done ] || { mkdir -p _previous && find . -mindepth 1 -maxdepth 1 ! -name _previous -exec mv {} _previous/ \; ; [ -z "$(find . -mindepth 1 -maxdepth 1 ! -name _previous)" ] && touch _previous/.set-aside-done; }'
        ```

6.  **Restore Database from Dump:**
    Use the `psql` command to restore the database from the extracted `.sql.gz` file.

    ```bash
    # Example: Replace with your actual DB details and backup file name
    DB_NETWORK="sparkyfitness_sparkyfitness-network"
    DB_HOST="sparkyfitness-db"
    DB_PORT="5432"
    DB_USER="sparkyfitness"
    DB_PASSWORD="your_db_password"
    DB_NAME="sparkyfitness"
    DB_DUMP_FILE="/var/lib/docker/volumes/sparkyfitness_server_backup_data/_data/sparkyfitness_db_backup_YYYYMMDD_HHMMSS.sql.gz" # read on the host by gunzip

    gunzip -c ${DB_DUMP_FILE} | docker run --rm -i --network ${DB_NETWORK} -e PGPASSWORD=${DB_PASSWORD} postgres:latest psql -h ${DB_HOST} -p ${DB_PORT} -U ${DB_USER} -d ${DB_NAME}
    ```

    The load carries on past a failed statement, since a backup holds a few that only a superuser may run. Without `CREATEDB`, add `--echo-errors` to the `psql` command, so each error shows the statement that failed, and read them before going on: failures of ownership changes (`ALTER … OWNER TO`), of `GRANT` and `REVOKE` for roles the user cannot act for or that do not exist here, and of `COMMENT ON SCHEMA public`, `CREATE EXTENSION IF NOT EXISTS pg_stat_statements` and `COMMENT ON EXTENSION` are expected. Any other error, such as on a `CREATE TABLE`, `COPY` or `ADD CONSTRAINT`, means the data is incomplete: restore no uploads and delete nothing, fix the cause and repeat from step 5.

7.  **Restore Uploads Directory:**
    Extract the `uploads` tar archive into the `SparkyFitnessServer`'s `uploads` volume.

    ```bash
    # Example: Assuming uploads volume is sparkyfitness_server_uploads_data.
    # The archive is read from the backup volume, mounted beside the uploads one.
    docker run --rm -v sparkyfitness_server_backup_data:/backup_volume -v sparkyfitness_server_uploads_data:/uploads_volume ubuntu:latest tar -xzf /backup_volume/sparkyfitness_uploads_backup_YYYYMMDD_HHMMSS.tar.gz -C /uploads_volume
    ```

8.  **Clean Up Temporary Files:**
    Remove the extracted database dump and uploads tar files from your backup volume.

    ```bash
    cd /var/lib/docker/volumes/sparkyfitness_server_backup_data/_data/
    rm sparkyfitness_db_backup_YYYYMMDD_HHMMSS.sql.gz
    rm sparkyfitness_uploads_backup_YYYYMMDD_HHMMSS.tar.gz
    rm sparkyfitness_full_backup_YYYYMMDD_HHMMSS.tar.gz
    ```

9.  **Start SparkyFitness Services:**

    ```bash
    docker compose up -d
    ```

    Once the app shows the restored data and pictures, delete the uploads you set aside in step 5:

    ```bash
    docker run --rm -v sparkyfitness_server_uploads_data:/uploads_volume ubuntu:latest rm -rf /uploads_volume/_previous
    ```

Your SparkyFitness instance should now be restored to the state of your chosen backup. Open the app and check that your diary shows the expected day.

If the app starts but shows a database error, check three things: the dump file you extracted is the one you meant to use, the database was created with the same name as `DB_NAME`, and the uploads volume is the one the server mounts.

Next step: [Admin Settings](/features/settings/admin) to carry on from here.
