# Plate Calculator

Work out which plates go on each side of the bar for the weight you want to lift, using the bars and plates you actually own.

---

## Set up your plates

1. Open the **Equipment** section: on the web it is at the bottom of the **Exercises** page; in the mobile app it is **Library > Equipment > Plates & bars**.
2. Pick **Use kg plates** or **Use lb plates** to start from a standard set, so you do not have to type anything:
   - **kg:** 25, 20, 15, 10, 5, 2.5, 1.25 and 0.5, with a 20 kg bar (plus a 15 kg women's bar, an EZ bar and a trap bar).
   - **lb:** 45, 35, 25, 10, 5, 2.5 and 1.25, with a 45 lb bar (plus a 35 lb women's bar, an EZ bar and a trap bar).
3. Change how many **pairs** of each plate you have. A pair is one plate for each side. Set a size to 0 pairs to leave it unused.
4. Add odd plates, such as 1 kg plates or 0.25 kg change plates, with **Add plate**. Weights can have up to three decimals.
5. Edit the bars you own: their name and weight. **Add bar** adds one more (up to 10). Each bar needs its own name; two bars cannot share one, and a bar cannot be called Barbell, EZ bar or another built-in equipment name, since every exercise uses those as general tags. The standard bars keep their own fixed ids whatever you call them.
6. Switch on **Collars count** if the collars you use weigh something, and enter the weight of **one** collar.

Plates are measured in the unit you pick for the inventory. If your app is set to another unit, the calculator converts the target weight exactly and tells you the result in the inventory's unit.

## Using the calculator

For a barbell, EZ bar or trap bar exercise, open the **Plates** action while you log a set:

- **Mobile:** in the live workout, use **Plate calculator** in the set menu (the menu a set number opens), or **Calculator** on the keyboard bar while the weight is selected; in the set editor use the plates button next to the weight.
- **Web:** open the workout in the workout player on the Diary, then use the dumbbell button on a set's row.

You see the bar weight, the plates for **each side** (heaviest first) and the total. Pick another bar if the suggested one is not the one you are using.

If the weight cannot be built with your plates, nothing is rounded for you. The calculator shows the nearest weight you **can** load below and above the target and how far each one is from it.

The calculator finds every weight your plates can make, so it still gets it right when you own only one pair of a size, or have unusual plates. It uses the fewest plates, and the heaviest plates first when there is a choice.

## Plate-loaded machines

A [gym machine](./gym-machines.md) marked **Plate loaded** is loaded instead of a bar when the exercise is linked to it in a workout preset, or lists its name in its equipment (it is suggested in the **Equipment** field, and counts as a machine in exercise alternatives and the equipment filter). The calculator takes the weight you log as the total, subtracts the machine's starting weight and splits the plates evenly over its weight horns: 330 lb on a 150 lb leg press with 2 horns is 90 lb on each horn. With one horn every plate you own can go on it; with more, each horn gets an even share of your plates. Collars are not counted on machines.

The watch does not show plates for a machine exercise yet. Warm-up sets still follow the bar rules below.

## Which bar an exercise uses

The calculator, the plate strip in the one-exercise view, warm-up sets and the watch pick a bar from the exercise's **equipment** (unless the exercise uses a plate-loaded machine):

1. A bar you have **named** that is listed in the equipment, such as "Safety squat bar". If several are listed, the one higher in your Plates & bars list wins.
2. Otherwise your trap bar when the equipment mentions a trap or hex bar, then your EZ bar when it mentions an EZ bar.
3. Otherwise your barbell.

### Use your own bars as equipment

When you create or edit an exercise, the **Equipment** field suggests the bars you have named first. Picking one adds only that name. Exercise alternatives and the equipment filter count your named bars as a barbell (an EZ bar as an E-Z curl bar), so filtering your exercises by Barbell also lists the ones tagged with your bar.

An exercise that names one of your bars gets the plate calculator even without a Barbell tag.

### Renaming a bar

When you rename a bar and save, every one of **your own** exercises that listed the old name is updated to the new one, and the app tells you how many changed. Past workouts keep the equipment they were logged with. A workout already in progress keeps the old name until you start the next one.

## Sharing

The plate inventory is private to you: nobody you share your diary with can read or change it. Someone logging workouts on your behalf sees the calculator with the standard preset for your weight unit instead of your own plates.
