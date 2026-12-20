# German Federal Food Code (BLS)

![The BLS bulk import dialog with a release imported: summary, source selection, Delete BLS Catalog, Close and Start Import](/screenshots/settings/providers/bls-import-dialog.png)

German food data: about 7,100 foods, with up to 138 nutrients each, in German and English. The Bundeslebensmittelschlüssel (BLS) is published by the Max Rubner-Institut under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It needs no account or API key.

The BLS is an **imported catalog**, not a live search. An admin imports a release once, and everyone then searches it like any other provider. Results carry a **BLS** badge. Picking a food saves your own copy. Importing a newer release later never changes diaries, meals, plans or foods you already saved.

## Import a release

Only admins see the import. Open **Settings → Food & Exercise Data Providers**, find the **German Federal Food Code (Bundeslebensmittelschlüssel)** card and choose **Bulk Import / Sync**. The dialog is **German Federal Food Code (Bundeslebensmittelschlüssel) Bulk Import**.

| Control | What it does |
| --- | --- |
| Release summary | The release that is live now: its version, how many foods it holds and when it was imported. Before the first import it says that no BLS release has been imported yet |
| Source | **Download from official source (Default)** fetches the current release from blsdb.de. **Upload local ZIP archive** imports a BLS ZIP you downloaded yourself |
| BLS ZIP archive | Appears with the upload source. Choose the ZIP from blsdb.de. Start Import stays off until a file is chosen, and a file you chose is dropped when you switch source, close the dialog or start an import |
| Start Import | Starts the import. It runs in the background, so you can follow it here or on the provider card |
| Close | Closes the dialog. It is off while an import runs, and the progress stays on the provider card |
| Delete BLS Catalog | Removes the imported release and switches the provider off (see below) |

### Import status

While an import runs, the dialog shows how many foods are processed, added and updated. It cannot show a percentage, because the number of foods is only known when the file has been read.

When it ends, the dialog shows **Last import completed successfully**, or **Last import failed** with the reason. A failed import changes nothing: the release that was live stays live, with all its foods, even when you re-imported a release with the same version.

A release goes live all at once. The foods of a running import cannot be searched until the last step, which switches to the new release and records the result together.

For a moment after an import ends, the dialog can say that **the catalog is finishing up**. Start Import and Delete stay off until it is done, and the dialog turns them on by itself.

Only one import or delete runs at a time on an instance, whichever admin started it.

### Download link

The official download needs no setting. The API also accepts another `url` for an import. The server only downloads from public addresses, and only the link without its query string or credentials is logged and stored with the release. A link that carries a private token still works, but do not rely on the stored value to find it again.

## Turn it on or off

BLS starts out **off**, because there is nothing to search before an import. The first completed import turns it on. After that, the provider card's switch turns BLS on or off for everyone on the instance, like any other provider. While it is off, BLS results are not offered anywhere, and the server returns none, however a search is made.

A re-import never changes the switch.

## Delete the catalog

**Delete BLS Catalog** asks you to confirm. The confirmation is about the release the dialog showed when you opened it. If another admin imports a different release meanwhile, the delete is refused with a message and nothing is removed. Reload the dialog and confirm again.

A delete removes the imported release and turns the provider off in one step: either both happen or neither does. Foods you saved from BLS and diary entries stay.

## Licence

*Contains data from: Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0 — Deutsche Nährstoffdatenbank. Karlsruhe. DOI: 10.25826/Data20251217-134202-0, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Imported and reformatted by SparkyFitness (values kept as published per 100 g; float artifacts rounded). The Max Rubner-Institut does not endorse SparkyFitness.*
