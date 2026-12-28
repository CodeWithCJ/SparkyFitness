# Finnish Food Database (Fineli)

Finnish food data from the Finnish Institute for Health and Welfare (THL): about 4,200 foods and dishes with household portions such as decilitre, spoon and piece, in Finnish, Swedish and English. It is free ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and needs no account. An admin imports it once, and everyone then searches it like any other provider. Results carry a **Fineli** badge, and only a food you pick is saved to your own foods.

![The Fineli bulk import dialog with a release imported](/screenshots/settings/cards/fineli.png)

**Get the file.** Fineli does not allow servers to download it, so you download it yourself:

1. Open the [Fineli open data page](https://fineli.fi/fineli/en/avoin-data).
2. Download **Basic package 2** (ZIP, 1.9 MB). Don't unpack it.

**Import.** As an admin, open **Admin → Global Data Providers**, find the Fineli card and choose **Bulk Import / Sync**.

| Control               | What it does                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| Release summary       | The live release: version, number of foods and import time. Before the first import it says none is there   |
| Open Fineli website   | Opens the open data page in a new tab                                                                       |
| Fineli ZIP archive    | The ZIP you downloaded. **Basic package 1** also works, but has 19 fewer nutrients                          |
| Start Import          | Runs the import in the background. Progress shows here and on the card                                      |
| Close                 | Closes the dialog. It is off while an import runs                                                           |
| Delete Fineli Catalog | Asks to confirm, then removes the release and switches the provider off                                     |
| Status panel          | **Last import completed successfully**, or **Last import failed** with the reason                           |

**A release goes live all at once.** A failed import leaves the live release untouched. Fineli's package of ingredients for the food industry is refused, since it holds only part of the foods.

**On and off.** Fineli starts off, and the first completed import turns it on. After that the card's switch turns it on or off for everyone. Importing again never changes the switch, diaries, meals or foods you saved.

**Credit.** Food data: Finnish Institute for Health and Welfare (THL), [Fineli](https://fineli.fi), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Adapted for SparkyFitness: energy is converted from kJ to kcal, fibre is added to the published available carbohydrate to give total carbohydrate, and names in capitals are shown in sentence case. THL is not responsible for errors in the data and does not endorse SparkyFitness.
