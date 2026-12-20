# NFC Tags

![The water card on the Diary](/screenshots/diary/cards/water.png)

Stick a tag on a bottle or a snack box and tap your phone on it to log the thing, without opening the app. Set it up once; after that one tap does it. NFC tags are in the mobile app only, under **Settings → NFC tags**.

A tap can log a water container (1 to 20 drinks), a food in its own serving unit, or a saved meal in servings or grams. A food or meal goes into a meal type you pick, or into the meal for the time of day.

## Set up a tag

1. Open **Settings → NFC tags** in the mobile app.
2. Tap **Set up a tag**.
3. Pick **Water**, or **Food or meal**.
4. Fill in the form, then press **Save**.
5. Hold the phone to the sticker when the app asks. The tag is ready when the app says it wrote the tag.

If the write does not finish, the app shows the error instead of **Save**. Check that the sticker is still against the phone and that NFC is on, then press **Save** again.

| Control | What it does |
| --- | --- |
| Container, Drinks per tap | For water |
| Food or meal | Opens the food search you already know, then the amount screen |
| Log to | By time of day, or one meal type |
| Name | Filled from what it logs. Up to 120 characters |
| Ask before logging | Shows a **Log** prompt on every tap |
| Allow amount adjustment on scan | Opens a picker to change the amount, or pick a preset |
| Allow custom time on scan | Food and meal tags: sets the time instead of now |
| Custom presets & tap-to-log | Up to 8 amounts, and logging at once when you tap one |

**Save** writes the link to the sticker; hold the phone to it when asked. A tag that already holds data asks before it is replaced. Editing a tag offers **Write to a tag again** for a new sticker, and **Remove this tag** stops it logging; the sticker keeps its link.

## Use a tag

Unlock the phone and hold it to the tag. The app does not need to be open.

| Result | What you see |
| --- | --- |
| Logged | **Logged 170 g Greek yogurt**, with **Tap to undo** |
| Asked first | **Log Oat milk?**, with **Log it** |
| Not yours, or its target was deleted | **This tag is not set up on your account**, with **Set up this tag**, or **Fix this tag** |
| Twice in 10 seconds | **Already logged a moment ago** |
| No connection | **Could not reach your server** |

A phone with no NFC, or NFC turned off, says so instead of the form. A food or meal tag on an older server asks you to update it.

## Good to know

- Each person keeps up to 100 tags and sets up their own. A meal tag logs the meal as it is now, so changing the meal changes what its tags log.
- The sticker holds only a random link, `https://tag.sparkyfitness.com/t/<code>`. No health data is on the sticker, and the link site stores nothing.

Next step: [Home Assistant](/features/home-assistant) to carry on from here.
