# Polar Flow

![The Add New Data Provider form with Polar Flow chosen](/screenshots/settings/providers/polar.png)

Syncs workouts, weight and daily activity from your Polar account.

## Connect

1. At [admin.polaraccesslink.com](https://admin.polaraccesslink.com/) make a client. Set its **Callback URL** to the one shown on the provider form in SparkyFitness.
2. In SparkyFitness go to **Settings → Developer & Integrations → Food & Exercise Data Providers**, press **Add New Data Provider**, pick **Polar** and paste the **Client ID** and **Client Secret**. Give it a **Provider Name** and turn on **Activate this provider**.
3. Press **Add Provider**. The Polar sign-in opens at once; allow access. If the sign-in did not finish, press **Connect** on the card.

After you approve access the card shows Polar and a sync starts.

If the approval fails, check the **Callback URL** matches the one on the form.

## What syncs

| Data | Where it lands |
| --- | --- |
| Workouts | Exercise entries, with duration, calories and sport |
| Weight and height | Your profile and check-in measurements |
| Steps, distance | Reports and the step log |
| Active and total calories | The energy goal; the two totals are also custom measurements |
| Resting heart rate and VO2 max | Daily Wearable Health Summary card |
| All-day heart rate | Heart rate samples, when continuous heart rate is on in the device |

## Limits

Workouts come over only when they were uploaded to Polar **after** you connected. Daily activity and heart rate go back up to 365 days: press **Sync** on the card and pick the dates. A scheduled sync reads the last 3 days of heart rate, so after a longer gap sync those dates yourself.

## Setup Instructions

To connect Polar Flow, follow these steps:

1.  **Register as a Developer**: Visit the [Polar AccessLink Admin](https://admin.polaraccesslink.com/) portal and create a new client.
2.  **Configure Callback URL**: In the Polar Admin portal, set your **Callback URL** to:
    Directly get from External Providers page in SparkyFitness
3.  **Enter Credentials**: In SparkyFitness Settings, navigate to **External Providers** and add a new "Polar" provider.
4.  **Enter Client ID and Client Secret**: Copy these from your Polar Admin dashboard into the SparkyFitness form.
5.  **Authorize**: Click "Connect" and you will be redirected to Polar to authorize the connection.

## Data Synchronized

SparkyFitness pulls the following data from Polar:

*   **Workouts (Exercises)**: Automatically logs cardio training sessions into your Diary, including duration, calories burned, and sport type.
*   **Physical Info**: Syncs your latest **Weight** and **Height** from your Polar profile.
*   **Daily Activity**: Syncs your daily **Steps**, **Distance**, **Active Calories**, and **Total Calories**. Steps appear in **Reports → Daily Steps** and the Daily Step Log, and count towards your Diary energy goal. Active and total calories are kept as custom measurements.
*   **Daily Health Summary**: Steps, distance, calories, overnight resting heart rate (from Nightly Recharge), and VO2 max feed the **Daily Wearable Health Summary** card in your Diary.

## Important Limitations

::: warning
**Polar API Restrictions**:
*   **No Workout Backfill**: Polar only gives workouts uploaded **after** you have authorized the SparkyFitness integration. Workouts recorded before you linked your account will not sync. Daily activity and heart rate are available for the past 365 days.
*   **Manual Exercises**: Manually added exercises in Polar Flow may have limited support or availability depending on the Polar API version.
:::

## Contributing Mock Data

We are constantly working to improve these integrations. If you notice data missing or incorrect, you can help by providing anonymized mock data.

Join the **CodeWithCJ** community on [Discord](https://discord.gg/vcnMT5cPEA) and reach out if you'd like to share your Polar mock data to help us improve the sync logic!

Next step: [External Providers](/features/settings/external-providers) to carry on from here.
