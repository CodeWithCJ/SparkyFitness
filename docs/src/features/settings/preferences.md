# Preferences

This page explains how to manage preference settings in **SparkyFitness**.

---

## Energy unit (kcal or kJ)

Choose whether energy is shown in **kilocalories (kcal)** or **kilojoules (kJ)**. Change it on the web under **Settings > Profile & Account**, or in the mobile app under **Settings > Calorie Settings > Energy Unit**. It is one setting for your account, so a change on one device shows on the other.

The unit applies everywhere energy appears: the diary and dashboard, foods and meals, workouts, goals, reports, the AI assistant, and on mobile the home screen widgets, Apple Watch and Wear OS apps. Fields where you type energy, such as a custom food's calories, a workout's calories burned, the fasting calorie threshold and BMR, take the value in your unit.

SparkyFitness always stores energy in kcal and converts it for display (1 kcal = 4.184 kJ), so switching back and forth never changes your logged data.

---

## Food logging defaults

Three settings shape how you log foods and exercises. Change them on the web under **Settings > Profile & Account > Preferences**, in the **Food logging** section, or in the mobile app under **Settings > Food** (the screen is titled Food Settings). They are saved to your account, so web and mobile follow the same choice, and each change saves as soon as you make it.

**Starting quantity** is where the amount begins when you open a food to log it:

* **The serving's size** (default): the food's own serving, usually 100 g.
* **The food's labelled serving**: the serving a label names, such as "1 slice (30 g)", when the food has one. Otherwise as above.
* **The amount I logged last time**: the amount and unit you last logged for that food. A food you have never logged, one whose unit is gone, and a food from an online provider that is not saved yet start as usual.
* **Empty, I type the amount**: no amount at all. Add stays disabled until you type one above 0.

A food you are editing from the diary, a meal and a recipe import keep their own amount whatever you pick, and an amount you have already typed is never replaced.

**Share new foods publicly** and **Share new exercises publicly** decide where the share switch starts when you create a custom food or exercise. You can still change the switch for each one. A food you only log, without saving it to your database, always stays private. Existing foods and exercises are not changed.

---

## Estimated blood alcohol

Three settings control the [estimated blood alcohol](/features/diary/blood-alcohol) card: the **distribution formula** (Watson, Widmark, Seidl or Forrest; default Watson), the **elimination rate** (0.10 to 0.25 ‰/h; default 0.15 ‰/h) and the **display unit** (per mille or percent; default per mille). Change them on the web under **Settings > Profile & Account**. They are saved to your account, so web and mobile show the same estimate. The value is always a rough estimate and must never be used to judge whether you are fit to drive.

---

## Autoscaling OpenFoodFacts

The **Auto-scale OpenFoodFacts imports** option scales measurements and nutrition values from OpenFoodFacts to their **serving size**.

This allows imports to be scaled automatically without manually entering a serving size, or when the serving size is unknown.

---

### Comparison

#### Without Import Autoscaling (Default)
<img width="896" height="424" alt="b3f00535a4036a515d1be85306b3ece3" src="https://github.com/user-attachments/assets/ca771c26-b1b6-426f-ad10-ebaf583aa35b" />

#### With Import Autoscaling
<img width="896" height="424" alt="d810e2f5044afed7c81aeebb9d8de943" src="https://github.com/user-attachments/assets/cb7306a4-90a7-431b-9f4d-13f5705291be" />

---

## Complete Import Process  
### Using OpenFoodFacts Import Autoscaling

### 1. Add Food
Add food as normal via **“Online”** or **“Scan Barcode”**.

- Results are now based on the **serving size**, rather than **100g**

<img width="897" height="425" alt="07a8da919f7c561f333a4cae55b2b77f" src="https://github.com/user-attachments/assets/b90794d9-7148-406a-a554-394d4cc50772" />

---

### 2. Edit and Add

It may still be useful to keep a **gram-based Unit Variant**, especially for cases where weight-based measurements are needed.

> **Note:**  
> **“Auto-scale”** in the *Edit Food Details* dialog scales measurements **for that specific variant only**.  
> This is **not related** to OpenFoodFacts import scaling.  
> It is a SparkyFitness feature that allows users to change serving sizes while automatically adjusting nutrition values.

#### A. Duplicate the gram measurement
<img width="897" height="758" alt="9dca897ac0a85f59b13cc9c12707c4ad" src="https://github.com/user-attachments/assets/11d32341-4c31-461c-8972-2f7117a315a2" />

#### B. Edit unit type and optionally set it as the default
<img width="898" height="830" alt="714194fae6738bbc29ba96917125a706" src="https://github.com/user-attachments/assets/4ef7b52a-be74-4adc-9012-2f1ae3fc1467" />

#### C. Save the Food
Click **“Add Food”** or **“Update Food”**.

---

### 3. Using the New Entry

#### A. Defaults to your Unit Variant (no more math!)
<img width="512" height="368" alt="89d7b76d61d30524d32a260718584b11" src="https://github.com/user-attachments/assets/87e39cf9-d75f-4fe1-9036-a7287802e331" />

#### B. Referencing grams if needed
You can switch the unit back to **grams** and adjust the quantity accordingly.

<img width="513" height="369" alt="807d02e78eae51dc6cb33e47dbdd1a84" src="https://github.com/user-attachments/assets/dbd34d75-6764-4fd2-ac68-2d4a08889551" />
