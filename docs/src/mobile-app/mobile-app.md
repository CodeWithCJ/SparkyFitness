# Mobile App

The Mobile App is available for both iOS and Android devices. It allows you to sync your data from Apple Health or Android Health Connect, and can write what you log in SparkyFitness back to them (see [Writing to Apple Health and Health Connect](./health-writeback.md)). It also provides a convenient way to access Sparky Fitness on the go.

**Mobile App requires HTTPS**, though support for self-signed certificates has been added. Since the app handles health data, HTTPS is required for the app to be allowed to be published on the Google Play Store. See the [Google Play Policy Center](https://support.google.com/googleplay/android-developer/answer/10144311) for more information.

## iOS

The iOS version of the Sparky Fitness app is available on the App Store.

[Get it here](https://apps.apple.com/us/app/sparkyfitness/id6757314392)

### Testflight

Join the Testflight beta program to get early access to new features and updates:

[Join Testflight](https://testflight.apple.com/join/9Yz8PzpR)

## Android

### Install APK

You can download the latest APK from our [GitHub releases page](https://github.com/CodeWithCJ/SparkyFitness/releases). Look for the latest release and download the `app-release.apk` file. Then transfer it to your android device for installation. The `wearos-release.apk` file is for watches; see [Installing the Wear OS app](/mobile-app/watch-apps#installing-the-wear-os-app).

::: warning Updating from v1.10.0 or earlier
GitHub APKs after v1.10.0 are signed with a new key, so Android won't update an older GitHub install over the top. Uninstall the app, install the new APK, and sign in again. Uninstalling removes what is stored only on the phone, including your server setup and anything not yet synced, so sync first. Google Play installs aren't affected.
:::

### Verify the APK

The phone and watch APKs on GitHub (v1.11.0 and later) are signed with a certificate whose SHA-256 fingerprint is:

```
AF:77:A8:EC:1E:35:72:34:3F:33:F7:7B:29:2C:90:7D:92:C2:52:15:2A:5F:9D:30:21:C2:5F:6B:4C:5F:72:9D
```

To check a downloaded file, run `apksigner verify --print-certs app-release.apk` (from the Android SDK build tools) and compare the `certificate SHA-256 digest` line. `apksigner` prints it in lowercase without colons:

```
af77a8ec1e3572343f33f77b292c907d92c252152a5f9d3021c25f6b4c5f729d
```

Obtainium can pin this fingerprint, so it warns you if an update is signed with a different key. AppVerifier compares it only when you run a check, so check each update you download. Google Play installs are signed by Google and show a different fingerprint.

### Google Play Beta

The Android version is available as a Google Play Store beta. You can join the beta program to get early access to new features and updates:

1. Join the [Google Play beta group](https://groups.google.com/g/sparkyfitness).
2. Opt in to closed testing using the [Google Play testing link](https://play.google.com/apps/testing/com.SparkyApps.SparkyFitnessMobile) while signed in to the same Google account that joined the group, and accept the tester invite.
3. Once opted in, [download the beta on Google Play](https://play.google.com/store/apps/details?id=com.SparkyApps.SparkyFitnessMobile).

Opening the Play Store link before accepting the tester invite returns a 404 page.

## Health imports on Android and iPhone

Choose what to import from **Health Connect** on Android or **Apple Health** on iPhone in **Settings → Health Data Sync**. Your choices stay on this phone.

**After upgrading**, if you already selected metrics, imports pause, including in the background. Open the app and check the profile, server address and list of metrics under **Send health data to this account?** The app asks again when you switch profiles or change the server address.

**Signing in again.** If your session expires or you edit proxy headers, imports pause while the app verifies the profile and server address. If both match, the app keeps your previous choice. Switching away and back or saving the connection again before verification finishes requires a new choice.

| Choice | What happens |
| --- | --- |
| **Allow imports** | The selected metrics can sync to the account shown. |
| **Turn off imports** | Imports stay off for this account. The phone keeps your selections. |
| **Dismiss** (tap outside the prompt) | Imports stay paused. The app asks again the next time you open it. |

**Resume imports.** Go to **Settings → Health Data Sync**, check your selections and tap **Review and enable imports**. Confirm the account and tap **Allow imports**. You can turn individual metrics off even when the server is unreachable. Your [export settings](./health-writeback.md) are separate.

### Health Connect sync

Overnight HRV and resting heart rate appear on sleep entries when HRV and Resting Heart Rate sync are enabled.

## Finding your way around

**Settings** is grouped under headings. Some rows show only when they apply to you.

| Group             | What it holds                                         |
| ----------------- | ----------------------------------------------------- |
| Connection & sync | Server, Offline, Health Data Sync                     |
| General           | App Settings, Notifications, Features, Family Diaries |
| Goals & nutrition | Goals, Calories & BMR, Food, Fasting                  |
| Training & health | Workout, Custom Measurements, Cycle & Pregnancy       |
| AI assistant      | AI, Coaches, Voice settings                           |
| Devices           | Watch, NFC tags                                       |
| Help & about      | What's New, View Logs, Share Diagnostic Report, About |

**App Settings** holds the look of the app, the **Dashboard**, **Diary**, **Reports**, **Quick Actions** and **App Icon Shortcuts** layouts, display units, and sound and haptics. On Android, **App Icon Shortcuts** also lets you pin any shortcut directly to your home screen.

Type in **Search settings** at the top to find a single setting. Tapping a setting opens its screen, scrolls to the setting and highlights it; tapping a screen's name just opens it.

The **Library** tab lists its pages under **Food & drink**, **Training**, **Health** and **Progress**.

The bottom bar and the title row get out of the way as you scroll down the Dashboard, Diary, Library or Settings, and return when you scroll up. Short pages keep them. They stay while a screen reader is on, and the bottom bar also stays while a workout or recording is running. With Liquid Glass on iPhone, iOS hides the header and shrinks the bottom bar, during a workout too.

## Customize the Dashboard

Open **Settings → App Settings → Dashboard** to manage your pages. Edit a page and choose **Add card** to see previews of the available cards. You can add each card once per page and give copies on different pages their own settings. The cards below use sample data in the layout editor and **Card settings**, so you can preview them offline or before logging any data. Your saved Dashboard shows your own data.

| Card | What it shows |
| --- | --- |
| Activity Heart | Steps and logged exercise against your goals |
| Body Composition | Weight, body fat, muscle mass and body water |
| Goal Progress | Your daily calories, protein or water target |
| Sleep Snapshot | The selected night's duration, score and stages |
| Training Calendar | Planned and completed sessions in a week or month |
| Next Workout | Training for the selected day and upcoming sessions, with **Start workout** for today’s ready workout |
| Weekly Training | Sessions, minutes and plan completion by sport |
| Muscle Map | Working sets by primary muscle. Tap the card to open Exercise Statistics. |
| Training Readiness | Today's recovery signals and training guidance |
| Live Workout Heart Rate | Current workout heart rate and zone |
| Daily Scores | Recovery, Strain and Sleep with a trend at larger sizes |

Use **Card settings** to change what an added card shows, including its **Show title** switch. Drag its resize handle to see more detail. The Training Calendar shows a month when it fills four columns and four rows. **Daily Scores** opens the score details for the selected day.

**Back up your layout.** Use **Export layout** to save your pages and their card settings. **Import layout** can add those pages or replace the current layout. Backups with a resized **Daily Scores** card or custom score settings use version 3 and require an app version that supports it. Other layouts export as version 1. Older apps skip individual cards they don't recognize in a version 1 backup.

## Watch apps

The mobile app has companion apps for Apple Watch and Wear OS. See [Watch Apps](/mobile-app/watch-apps).

## Screenshot (iOS)

![Mobile App](/appdashboard.png)
