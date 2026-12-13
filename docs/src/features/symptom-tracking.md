# Symptom & Episode Tracking

SparkyFitness provides a comprehensive, generic symptom and episode tracking engine. It is designed to handle migraines, headaches, chronic pain, digestive issues, allergies, skin flare-ups, mental health episodes, and general ailments with zero vendor lock-in and complete data privacy.

Symptoms are on by default. To hide them, turn them off in **Settings → Features**: the website and the mobile app each have their own switch. Turning it off only hides them: the Check-In **Symptoms** tab, the Medications page's **Symptoms** tab and the **Symptoms** report on the website, and the **+** menu's **Symptoms & Health** row and the Dashboard card in the app. Opening the Check-In tab or the report anyway (a saved link) shows that Symptoms is turned off, with a button to turn it back on. Once you have turned it off, the symptoms you logged also leave the medication calendar and the parts of the Medications report built from them, and Custom reports leave the symptom metrics out of their metric list. In the app, the "Episode still active?" reminders of ongoing episodes stop while it is off; when you turn it on again, each episode still running gets its reminder back if its time is still ahead. Your symptoms, episodes, photos and symptom library are kept, and the AI assistant can still log and read them. Symptoms logged in the Cycle tab belong to cycle tracking and follow its switch instead. With a server that does not have **Settings → Features** yet, symptoms stay on and the switch asks you to update the server.

---

## 1. Core Capabilities

* **Generic Engine**: Works for any symptom type with customizable templates (*Headache*, *Pain*, *GI*, *Respiratory*, *Skin*, *Mental*, *Generic*).
* **Episode Lifecycle**: Track start time, ongoing status, peak severity, severity timeline evolution, and end time.
* **Quick Logs**: Log quick single-point occurrences in seconds.
* **Symptom-Free Days**: Record days without symptoms to establish true baseline correlations.
* **Visual Location Maps**: Tappable SVG head and body maps with multi-region selection and chip fallbacks.
* **Triggers & Relief**: Track custom and built-in triggers, relief methods, and medication effectiveness (*Helped*, *Partly*, *Didn't help*). On the website the form offers medications to link only while Medications is turned on in **Settings → Features**; an entry that already has one keeps it.
* **Auto-Correlated Context**: Automatically surfaces day-before (D-1) and day-of (D0) food names, water, sleep, exercise, medication logs, and cycle phase without duplicate entry.
* **Reports & Clinician Export**: View monthly symptom days, acute-medication days with overuse cautions, episode comparison tables, and doctor-ready exports. The CSV export writes anything a spreadsheet would read as a formula, such as a food or trigger name starting with `=`, `+`, `-` or `@` (a single number is left as it is), with an apostrophe in front, so it opens as text; some programs, such as LibreOffice, show that apostrophe.

---

## 2. Managing Symptoms & Customization

Navigate to **Check-in -> Symptoms -> Manage Symptoms** to configure your tracking setup:
* **Templates**: Choose section bundles tailored to specific conditions (e.g. Migraine with aura phases vs. Lower Back Pain with body regions).
* **Hide Symptoms**: Hide the symptoms you never track. Hidden symptoms are left out of the log form on the web and in the mobile app, and you can show them again from the **Hidden** list.
* **Severity Scales**: Configure scales per symptom (`1-5`, `1-10`, `none-severe`, `count`, `text`).
* **Custom Fields**: Add typed custom fields per symptom (e.g., *Blood glucose*, *Inhaler puffs*, *Rash diameter cm*).
* **Option Lists**: Customize, reorder, or add custom locations, qualities, associated symptoms, triggers, and relief methods.

---

## 3. Privacy & Family Delegation

* **Self-Hosted Privacy**: All health data remains securely stored in your local PostgreSQL database.
* **Family Access**: Granular `symptoms` permission allows sharing symptom logs with family members or caregivers without exposing private cycle data.
* **Feature switch**: someone acting for you on the website sees Symptoms as their permissions allow, even while you have it turned off.
