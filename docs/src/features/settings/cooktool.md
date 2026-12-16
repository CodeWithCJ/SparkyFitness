# CookTool

![The Add New Data Provider form with CookTool chosen](/screenshots/settings/providers/cooktool.png)

A food API built on canonical ingredients and national food tables.

Searches return the ingredient, its household portions and its full nutrition. Answers are cached for 24 hours, so your quota lasts longer.

## Connect it

| Step | What to do |
| --- | --- |
| 1 | Make an account at [api.cooktool.org](https://api.cooktool.org/) |
| 2 | Generate an API key in the dashboard |
| 3 | Open **Settings → Food & Exercise Data Providers** and press **Add Provider** |
| 4 | Choose **CookTool** and paste the key into **CookTool API key** |
| 5 | Save, then search for a food to check it works |

The free plan allows 1,000 requests a day.

Your key stays in your account. An admin can also add CookTool once for the whole server under **Administration → Global Data Providers**.

After **Add Provider** the card shows the provider with a **Sync**, and a food search finds its results.

If it does not work, a search finds nothing. Then check **Activate this provider** is on and the key is copied in full.

## Related

- [External Providers](/features/settings/external-providers) for the full list
- [Food Search](/features/food/food-search) for how search works

## Key Capabilities

* **Extensive Ingredient Database**: Access to thousands of reference ingredients and food tables.
* **Smart Caching**: Retrieved food nutrition data is cached locally for 24 hours to conserve API quota.
* **Privacy Focused**: Uses your personal CookTool API key, keeping credential management under your control.

## Getting an API Key

1. Sign up for an account at [api.cooktool.org](https://api.cooktool.org/).
2. Navigate to your dashboard and generate an API key.
3. The free plan includes 1,000 requests per day.

## Configuration in SparkyFitness

1. In SparkyFitness, navigate to **Settings → Developer & Integrations → Food & Exercise Data Providers** (or **Administration → Global Data Providers** for an instance-wide provider).
2. Click **Add Provider** and select **CookTool**.
3. Enter your CookTool API key into the **CookTool API key** field.
4. Save the provider.

Once active, CookTool will appear in food search results throughout the web and mobile apps.

Next step: [External Providers](/features/settings/external-providers) to carry on from here.
