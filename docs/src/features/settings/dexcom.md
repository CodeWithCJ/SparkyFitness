# Dexcom

Syncs glucose readings from your Dexcom account and shows them on the glucose timeline.

## Connect

1. At [developer.dexcom.com](https://developer.dexcom.com/) register your own app. SparkyFitness does not ship a shared one. Set its **Redirect URI** to the one shown on the provider form in SparkyFitness.
2. In SparkyFitness go to **Settings → Developer & Integrations → Food & Exercise Data Providers**, press **Add New Data Provider** and pick **Dexcom**. Paste the app's **Client ID** and **Client Secret**, and choose your **Region**. An account can have one Dexcom provider; to change its app or region, edit it and press **Connect** again, because the old sign-in no longer fits.
3. Give it a **Provider Name**, turn on **Activate this provider** and press **Add Provider**. The Dexcom sign-in opens; allow access. If it did not finish, press **Connect** on the card.
4. New connections sync only when you press **Sync**. To import readings automatically, edit the provider, set **Sync Frequency** to **Hourly** (or **Daily**) and save.

If the approval fails, check that the **Redirect URI** in your Dexcom app matches the one on the form.

## Region

Choose the region your Dexcom account belongs to:

- **United States** (the default)
- **Europe**
- **Japan**
- **Sandbox**, which uses Dexcom's test data and no real account

Dexcom runs a separate service for each region. If sign-in fails with a correct client ID and secret, check the region first.

## What syncs

Readings are stored as blood glucose samples, each time you press **Sync** or on the schedule you set under **Sync Frequency**. They show on the glucose timeline in **Reports → Measurements**, the same chart described in [Glucose readings](/features/cgm). Press **Sync** on the card to fetch a date range now.

## Limits

Dexcom's API holds readings back. It runs one hour behind in the United States and three hours behind elsewhere. This is a history view. It is not a live monitor and it raises no alarms. Keep using the Dexcom app for live readings and alerts.

Dexcom refresh tokens can be used only once. If another tool is signed in with the same Dexcom app, each refresh signs the other out. Use a separate Dexcom app for each tool.

## Disconnect

Press **Disconnect** on the Dexcom card. SparkyFitness deletes its tokens. Readings already synced stay in your reports.

Next step: [Glucose readings](/features/cgm) to see the timeline.
