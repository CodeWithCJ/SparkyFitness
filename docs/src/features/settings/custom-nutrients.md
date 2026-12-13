# Custom Nutrients

![The Custom Nutrients section](/screenshots/settings/custom-nutrients.png)

Track a nutrient the app does not ship, such as added sugars or alcohol units.

## Add one

1. Open **Settings → Nutrition & Diet → Custom Nutrients**.
2. Type the name in **Nutrient Name** and the unit in **Unit**.
3. For each name an online database uses, type it in **Provider aliases** and press Enter.
4. Press **Add Custom Nutrient**.

It then appears in **Existing Custom Nutrients** with its unit and aliases.

### The fields

| Field | Notes |
| --- | --- |
| Nutrient Name | Required. For example **Added Sugars** |
| Unit | Required. For example **g**, **mg** or **IU** |
| Provider aliases | The exact names an online food database uses for this nutrient. Type a name and press Enter for each |

Press **Add Custom Nutrient**. A missing name or unit stops the save with **Nutrient name and unit are required.**

An alias lets an imported food fill your nutrient. On import, the provider's nutrient fields are matched to the name and its aliases, ignoring case. When you import a food, the **Nutrient fields reported by…** panel adds a provider's exact name in one press.

## Edit and delete

The **Existing Custom Nutrients** table lists each nutrient with its unit and aliases.

- The pencil edits the name, the unit and the aliases in the row. **Save** writes them, **Cancel** stops.
- The bin asks **Are you absolutely sure?** and offers **Also remove from past goals and diary entries?**
  - Ticked, the nutrient and its logged values go from your goals and diary.
  - Unticked, your diary entries and dated past goals keep their values. The nutrient still goes from your food library, your supplement definitions, your goal presets, today's and later goals, and the default goal, which has no date and can also stand for a past date.

The delete cannot be undone.

## Where a custom nutrient goes

It appears in [Nutrient Display](/features/settings/nutrient-display-settings) and in [Nutrient Goal Direction](/features/settings/nutrient-goal-direction), where it gets its own section. A food can then carry a value for it.

If it does not work, the save stops and the page says **Nutrient name and unit are required.**: fill both boxes.

Next step: [Nutrient Goal Direction](/features/settings/nutrient-goal-direction) to set whether it is a floor, a ceiling or a range.
