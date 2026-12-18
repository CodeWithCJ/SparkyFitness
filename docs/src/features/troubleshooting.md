# Troubleshooting

![The Diary](/screenshots/diary/diary-overview.png)

The five cases people meet most, with the fix for each.

1. Find the symptom you see.
2. Do the one fix under it.
3. If it still fails, open the dialog's **Troubleshooting** section and copy the detail into a bug report.

## A provider saves but never syncs

**Symptom:** the provider card is there, and no data arrives.

**Fix:** open the card and check two things. **Activate this provider** must be on, and **Sync Frequency** must be what you want; it starts at **Manual**, which waits for your press. Press **Sync**.

## A button stays grey

**Symptom:** a button is pale and does nothing.

**Fix:** each one waits for its input. **Apply** in **Set time for entries** needs a ticked entry and a time. **Add to Meal** needs a **Quantity**. **Save Entry** is grey while the entry saves.

## An entry is missing after an import

**Symptom:** a workout or a weight did not arrive.

**Fix:** open the provider card and press **Sync**. For an older date, open **Sync {{provider}} Data** and pick a range, such as **Last 30 Days**, or set **Start Date** and **End Date**. The card's **Last Sync** tells you when it last ran.

## A barcode finds nothing

**Symptom:** the scan returns no food.

**Fix:** press **Other sources** to compare the other providers, or type the name in the search. If the product is new, press **Add New Food** and type the label. A provider must be set in **Settings → Developer & Integrations → Food & Exercise Data Providers** before it can answer.

## A sync failed

**Symptom:** the import stops and the card shows an error.

**Fix:** press **Sync** to try again. A large first import can time out; use **Sync {{provider}} Data** and a shorter range, then a second range for the rest. The dialog's **Troubleshooting** section holds the detail to send with a bug report.

Next step: [External Providers](/features/settings/external-providers) for the provider list and what each one brings.
