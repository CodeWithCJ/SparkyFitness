# NutrientGraph

![The Add New Data Provider form with NutrientGraph chosen](/screenshots/settings/providers/nutrientgraph.png)

A food reference API that checks its sources. It covers USDA Foundation, SR Legacy and FNDDS foods, the French ANSES-CIQUAL table, and more than 430,000 US branded products.

Names come in English, French, German, Italian and Spanish. Panels are cached for 24 hours.

## What it adds

| Feature | Details |
| --- | --- |
| One search | USDA generic foods, CIQUAL reference foods and US branded products together |
| Names in your language | en, fr, de, it or es |
| Barcode lookup | GTIN-8, UPC-A, EAN-13 and GTIN-14 |
| Source credit | CIQUAL data from ANSES under Licence Ouverte; USDA data is public domain |

## Connect it

| Step | What to do |
| --- | --- |
| 1 | Make an account at [nutrientgraph.com](https://nutrientgraph.com/signup/) |
| 2 | Copy the API key from the dashboard |
| 3 | Open **Settings → Food & Exercise Data Providers** and press **Add Provider** |
| 4 | Choose **NutrientGraph** and paste the key into **NutrientGraph API key** |
| 5 | Save, then search or scan a barcode to check it works |

The free plan includes 2,500 units a month. An admin can add the provider once for the whole server under **Administration → Global Data Providers**.

After **Add Provider** the card shows the provider with a **Sync**, and a food search finds its results.

If it does not work, a search finds nothing. Then check **Activate this provider** is on and the key is copied in full.

## Related

- [External Providers](/features/settings/external-providers) for the full list
- [Searching](/features/searching) for barcode scans

## Key Capabilities

* **Multi-Database Coverage**: Query USDA generic foods, French CIQUAL reference foods, and US branded products in a single search.
* **Multilingual Names**: Food titles are served in your preferred language (`en`, `fr`, `de`, `it`, `es`).
* **Barcode Scanning**: Look up branded items directly by GTIN-8, UPC-A, EAN-13, or GTIN-14.
* **Smart Caching**: Food details are cached locally for 24 hours to conserve quota.
* **Source Attribution**: CIQUAL reference data is provided by ANSES under Licence Ouverte; USDA data is public domain.

## Getting an API Key

1. Sign up for an account at [nutrientgraph.com](https://nutrientgraph.com/signup/).
2. A free plan includes 2,500 monthly units.
3. Obtain your API key from the dashboard.

## Configuration in SparkyFitness

1. In SparkyFitness, navigate to **Settings → Developer & Integrations → Food & Exercise Data Providers** (or **Administration → Global Data Providers**).
2. Click **Add Provider** and select **NutrientGraph**.
3. Enter your API key into the **NutrientGraph API key** field.
4. Save the provider.

Once enabled, NutrientGraph will appear in diary search and barcode lookup across Web and Mobile.

Next step: [External Providers](/features/settings/external-providers) to carry on from here.
