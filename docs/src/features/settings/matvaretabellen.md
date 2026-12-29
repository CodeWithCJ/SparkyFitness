# Norwegian Food Database (Matvaretabellen)

Norwegian food data from the Norwegian Food Safety Authority (Mattilsynet): about 2,100 foods and dishes with household portions such as decilitre, slice and glass, in Norwegian and English. It is free ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and needs no account. An admin imports it once, and everyone then searches it like any other provider. Results carry a **Matvaretabellen** badge, and only a food you pick is saved to your own foods.

![The Matvaretabellen bulk import dialog with an edition imported](/screenshots/settings/cards/matvaretabellen.png)

**Import.** As an admin, open **Admin → Global Data Providers**, find the Matvaretabellen card and choose **Bulk Import / Sync**. There is no file to find: the server downloads the table from matvaretabellen.no (about 28 MB). A new edition comes out every January, so import again then.

| Control         | What it does                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| Release summary | The live edition: year, number of foods and import time. Before the first import it says none is there |
| Start Import    | Downloads and imports in the background. Progress shows here and on the card                           |
| Close           | Closes the dialog. It is off while an import runs                                                      |
| Delete Catalog  | Asks to confirm, then removes the edition and switches the provider off                                |
| Status panel    | **Last import completed successfully**, or **Last import failed** with the reason                      |

**An edition goes live all at once.** A failed import leaves the live edition untouched.

**On and off.** Matvaretabellen starts off, and the first completed import turns it on. After that the card's switch turns it on or off for everyone. Importing again never changes the switch, diaries, meals or foods you saved.

**Languages.** With the app in Norwegian, foods and portions show in Norwegian. In any other language they show in English. The search finds both names, whichever language you use.

![A search for brunost with the app in Norwegian](/screenshots/settings/cards/matvaretabellen-search.png)

**Credit.** Food data: [Matvaretabellen](https://www.matvaretabellen.no), Norwegian Food Safety Authority, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Adapted for SparkyFitness: fibre is added to the published available carbohydrate to give total carbohydrate. The Food Safety Authority does not guarantee that the data is correct or complete, and does not endorse SparkyFitness.
