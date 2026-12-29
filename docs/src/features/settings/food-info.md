# Food Info

![The Add New Data Provider form with Food Info chosen](/screenshots/settings/providers/food-info.png)

A food search API that reads six national food composition databases.

Food Info answers two questions: what foods match a name, and what is in one food. Results carry the full nutrient panel, not only calories and macros. Panels are cached for 24 hours, so a repeated search does not spend your quota.

## Connect it

| Step | What to do |
| --- | --- |
| 1 | Make a free account at [food-info.org](https://food-info.org/developer) |
| 2 | Copy the API key from the developer dashboard |
| 3 | Open **Settings → Food & Exercise Data Providers** and press **Add Provider** |
| 4 | Choose **Food Info** and paste the key into **Food Info API key** |
| 5 | Save, then search for a food to check it works |

The free plan allows 10 requests a minute and 100 a day.

An admin can add the same provider once for the whole server under **Administration → Global Data Providers**. A personal key is used before the server key.

Food Info asks for a credit wherever its data is shown, so its search results, food details and foods you saved from it carry a **Nutrition data by Food Info** link.

After **Add Provider** the card shows the provider with a **Sync**, and a food search finds its results.

If it does not work, a search finds nothing. Then check **Activate this provider** is on and the key is copied in full.

## Related

- [External Providers](/features/settings/external-providers) for the full list
- [Food Search](/features/food/food-search) for how search works

## Key Capabilities

* **Reference Food Search**: Query foods across six national databases by description.
* **Full Nutrient Panels**: Retrieve complete nutrient breakdowns including proximates, vitamins, minerals, and fatty acid groups.
* **Household Portions**: Supports standard 100g base reference profiles along with item-specific serving variants.
* **Quota-Friendly Caching**: Retrieved food panels are cached locally for 24 hours to stay well within free tier limits.

## Getting an API Key

1. Sign up for a free account at [food-info.org](https://food-info.org/developer).
2. Generate an API key from the developer dashboard.
3. The free plan provides 10 requests per minute and 100 requests per day.

## Configuration in SparkyFitness

1. In SparkyFitness, navigate to **Settings → Developer & Integrations → Food & Exercise Data Providers** (or **Administration → Global Data Providers**).
2. Click **Add Provider** and select **Food Info**.
3. Enter your API key into the **Food Info API key** field.
4. Save the provider.

Once active, Food Info will appear in food search results across the web and mobile apps.

Next step: [External Providers](/features/settings/external-providers) to carry on from here.
