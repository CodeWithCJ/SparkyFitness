# German Nutrient Database (BLS)

![The BLS bulk import dialog with a release imported](/screenshots/settings/cards/bls.png)

German food data: about 7,100 foods with up to 138 nutrients each, in German and English. It is free ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and needs no account. An admin imports a release once, and everyone then searches it like any other provider. Results carry a **BLS** badge, and importing a newer release never changes diaries, meals, plans or foods you saved.

**Import.** As an admin, open **Admin → Global Data Providers**, find the BLS card and choose **Bulk Import / Sync**.

| Control            | What it does                                                                                                                                                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release summary    | The live release: version, number of foods and import time. Before the first import it says none has been imported                                                                                                                                                                        |
| Source             | **Download from official source (Default)** fetches the fixed BLS 4.0 (2025) release from blsdb.de and does not look for newer ones. **Upload local ZIP archive** imports a BLS ZIP you downloaded yourself (the dialog links the official file), which is how you import another release |
| BLS ZIP archive    | Shown with the upload source. A file you chose is dropped when you switch source, close the dialog or start an import                                                                                                                                                                     |
| Start Import       | Runs the import in the background. Progress shows here and on the card                                                                                                                                                                                                                    |
| Close              | Closes the dialog. It is off while an import runs                                                                                                                                                                                                                                         |
| Delete BLS Catalog | Asks to confirm, then removes the release and switches the provider off in one step                                                                                                                                                                                                       |
| Status panel       | **Last import completed successfully**, or **Last import failed** with the reason                                                                                                                                                                                                         |

**A release goes live all at once.** Its foods cannot be searched until the last step, and a failed import leaves the release that was live untouched, even when it has the same version. Only one import or delete runs at a time on an instance. For a moment after an import, **the catalog is finishing up** and Start Import and Delete stay off.

**On and off.** BLS starts off, and the first completed import turns it on. After that the card's switch turns it on or off for everyone, and while it is off the server returns no BLS result. A re-import never changes the switch.

**Delete.** The confirmation covers the release shown when you press **Delete BLS Catalog**. If another admin replaces the release after that, the delete is refused and nothing is removed. Reload the dialog and confirm again. Saved foods and diary entries stay.

The attribution for the data is on [External Providers](/features/settings/external-providers#german-nutrient-database-bls).
