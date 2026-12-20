package expo.modules.ondevicenutrition

import org.junit.Assert.assertEquals
import org.junit.Test

class OcrLayoutFormatterTest {
  @Test
  fun emptyAndBlankInputReturnsEmptyString() {
    assertEquals("", OcrLayoutFormatter.format(emptyList()))
    assertEquals(
      "",
      OcrLayoutFormatter.format(
        listOf(
          OcrLineBox("   ", 0, 0, 100, 30),
          OcrLineBox("\n\t ", 0, 40, 100, 70)
        )
      )
    )
  }

  @Test
  fun singleColumnPreservesTopToBottomOrder() {
    val lines =
      listOf(
        OcrLineBox("Protein 12g", 10, 140, 200, 170),
        OcrLineBox("Nutrition Facts", 10, 10, 240, 45),
        OcrLineBox("Serving size 55g", 10, 60, 220, 90),
        OcrLineBox("Calories 230", 10, 100, 210, 130)
      )

    val expected =
      listOf(
        "Nutrition Facts",
        "Serving size 55g",
        "Calories 230",
        "Protein 12g"
      ).joinToString("\n")

    assertEquals(expected, OcrLayoutFormatter.format(lines))
  }

  @Test
  fun twoColumnUsNutritionFactsMergesColumnsIncludingLargeCaloriesValue() {
    // Simulates ML Kit returning the left column block first, then the right
    // column block, with a tall bold "230" aligned beside "Calories" right
    // underneath "Amount per serving".
    val lines =
      listOf(
        // Left column block
        OcrLineBox("Serving size", 10, 20, 180, 48),
        OcrLineBox("Amount per serving", 10, 65, 220, 85),
        OcrLineBox("Calories", 10, 95, 160, 125),
        OcrLineBox("Total Fat 8g", 10, 150, 190, 178),
        OcrLineBox("Sodium 160mg", 10, 188, 200, 216),
        OcrLineBox("Total Carbohydrate 37g", 10, 226, 260, 254),
        OcrLineBox("Dietary Fiber 4g", 24, 264, 220, 292),
        OcrLineBox("Protein 3g", 10, 302, 160, 330),
        // Right column block
        OcrLineBox("2/3 cup (55g)", 290, 20, 460, 48),
        OcrLineBox("230", 350, 80, 460, 135),
        OcrLineBox("10%", 400, 150, 460, 178),
        OcrLineBox("7%", 410, 188, 460, 216),
        OcrLineBox("13%", 400, 226, 460, 254),
        OcrLineBox("14%", 400, 264, 460, 292)
      )

    val expected =
      listOf(
        "Serving size 2/3 cup (55g)",
        "Amount per serving",
        "Calories 230",
        "Total Fat 8g 10%",
        "Sodium 160mg 7%",
        "Total Carbohydrate 37g 13%",
        "Dietary Fiber 4g 14%",
        "Protein 3g"
      ).joinToString("\n")

    assertEquals(expected, OcrLayoutFormatter.format(lines))
  }

  @Test
  fun dualColumnEuPer100gAndPerServingStaysAlignedLeftToRight() {
    val lines =
      listOf(
        // Column 1 (labels)
        OcrLineBox("Typical values", 10, 10, 180, 38),
        OcrLineBox("Energy", 10, 50, 120, 78),
        OcrLineBox("Fat", 10, 90, 80, 118),
        OcrLineBox("Carbohydrate", 10, 130, 170, 158),
        OcrLineBox("Protein", 10, 170, 120, 198),
        // Column 2 (per 100g)
        OcrLineBox("Per 100g", 220, 10, 330, 38),
        OcrLineBox("358 kcal", 220, 50, 330, 78),
        OcrLineBox("12g", 220, 90, 290, 118),
        OcrLineBox("48g", 220, 130, 290, 158),
        OcrLineBox("14g", 220, 170, 290, 198),
        // Column 3 (per serving)
        OcrLineBox("Per serving (30g)", 370, 10, 560, 38),
        OcrLineBox("107 kcal", 370, 50, 480, 78),
        OcrLineBox("3.6g", 370, 90, 440, 118),
        OcrLineBox("14.4g", 370, 130, 450, 158),
        OcrLineBox("4.2g", 370, 170, 440, 198)
      )

    val expected =
      listOf(
        "Typical values Per 100g Per serving (30g)",
        "Energy 358 kcal 107 kcal",
        "Fat 12g 3.6g",
        "Carbohydrate 48g 14.4g",
        "Protein 14g 4.2g"
      ).joinToString("\n")

    assertEquals(expected, OcrLayoutFormatter.format(lines))
  }

  @Test
  fun supplementFactsTableKeepsIngredientAmountAndDailyValueOnSameRow() {
    val lines =
      listOf(
        OcrLineBox("Serving Size 2 Capsules", 10, 10, 290, 38),
        OcrLineBox("Vitamin C (as ascorbic acid)", 10, 60, 290, 88),
        OcrLineBox("Vitamin D3", 10, 100, 170, 128),
        OcrLineBox("Zinc (as zinc picolinate)", 10, 140, 270, 168),
        OcrLineBox("500 mg", 320, 60, 410, 88),
        OcrLineBox("50 mcg", 320, 100, 410, 128),
        OcrLineBox("15 mg", 320, 140, 400, 168),
        OcrLineBox("556%", 450, 60, 520, 88),
        OcrLineBox("250%", 450, 100, 520, 128),
        OcrLineBox("136%", 450, 140, 520, 168)
      )

    val expected =
      listOf(
        "Serving Size 2 Capsules",
        "Vitamin C (as ascorbic acid) 500 mg 556%",
        "Vitamin D3 50 mcg 250%",
        "Zinc (as zinc picolinate) 15 mg 136%"
      ).joinToString("\n")

    assertEquals(expected, OcrLayoutFormatter.format(lines))
  }

  @Test
  fun slightVerticalSkewStillClustersColumnsWithoutMergingAdjacentRows() {
    // Photo tilted slightly downward to the right (+10px across columns) with
    // tightly spaced consecutive rows (36px row pitch for 30px tall text).
    val lines =
      listOf(
        OcrLineBox("Total Carbohydrate 37g", 10, 100, 260, 130),
        OcrLineBox("13%", 380, 110, 440, 140),
        OcrLineBox("Dietary Fiber 4g", 20, 136, 230, 166),
        OcrLineBox("14%", 380, 146, 440, 176),
        OcrLineBox("Total Sugars 12g", 20, 172, 230, 202),
        OcrLineBox("Protein 3g", 10, 208, 160, 238)
      )

    val expected =
      listOf(
        "Total Carbohydrate 37g 13%",
        "Dietary Fiber 4g 14%",
        "Total Sugars 12g",
        "Protein 3g"
      ).joinToString("\n")

    assertEquals(expected, OcrLayoutFormatter.format(lines))
  }

  @Test
  fun normalizesOcrZeroConfusionInNumericAndUnitTokens() {
    assertEquals("Sodium 60mg 3%", OcrLayoutFormatter.normalizeOcrZeros("Sodium 6Omg 3%"))
    assertEquals("Trans Fat 0g", OcrLayoutFormatter.normalizeOcrZeros("Trans Fat Og"))
    assertEquals("Dietary Fiber 0g 0%", OcrLayoutFormatter.normalizeOcrZeros("Dietary Fiber Og 0%"))
    assertEquals(
      "Incl. 0g Added Sugars 0%",
      OcrLayoutFormatter.normalizeOcrZeros("Incl. Og Added Sugars 0%")
    )
    assertEquals(
      "Vit. D 0mcg 0% Calcium 180mg 15%",
      OcrLayoutFormatter.normalizeOcrZeros("Vit. D Omcg 0% Calcium 180mg 15%")
    )
    assertEquals("Potassium 100mg 0%", OcrLayoutFormatter.normalizeOcrZeros("Potassium 1OOmg O%"))
    assertEquals("Iron 0.5mg 10%", OcrLayoutFormatter.normalizeOcrZeros("Iron O.5mg 1O%"))
    assertEquals("Calories 120", OcrLayoutFormatter.normalizeOcrZeros("Calories 12O"))
    assertEquals("Vitamin C 0 mg", OcrLayoutFormatter.normalizeOcrZeros("Vitamin C O mg"))
    assertEquals("Serving size (170g)", OcrLayoutFormatter.normalizeOcrZeros("Serving size (17Og)"))
  }

  @Test
  fun preservesNormalWordsDuringZeroNormalization() {
    val untouched =
      listOf(
        "Total Carbohydrate 7g",
        "Sodium 60mg",
        "Organic Oat Milk",
        "Protein 15g",
        "Potassium 240mg",
        "Cholesterol 15mg",
        "Calories 120",
        "Log to go no oz Oz OZ",
        "H2O and CO2",
        "Fett og sukker"
      )
    for (line in untouched) {
      assertEquals(line, OcrLayoutFormatter.normalizeOcrZeros(line))
    }
  }

  @Test
  fun formatsRealLabelWithOcrZeroNormalizationApplied() {
    val lines =
      listOf(
        OcrLineBox("Trans Fat Og", 10, 10, 180, 38),
        OcrLineBox("Sodium 6Omg", 10, 50, 180, 78),
        OcrLineBox("3%", 360, 50, 410, 78),
        OcrLineBox("Dietary Fiber Og", 10, 90, 220, 118),
        OcrLineBox("O%", 360, 90, 410, 118),
        OcrLineBox("Vit. D Omcg 0%", 10, 130, 220, 158)
      )

    val expected =
      listOf(
        "Trans Fat 0g",
        "Sodium 60mg 3%",
        "Dietary Fiber 0g 0%",
        "Vit. D 0mcg 0%"
      ).joinToString("\n")

    assertEquals(expected, OcrLayoutFormatter.format(lines))
  }

  @Test
  fun normalizesOcrMogToMcgOnlyAfterDigits() {
    assertEquals("Iodine 150 mcg 100%", OcrLayoutFormatter.normalizeOcrUnits("Iodine 150 mog 100%"))
    assertEquals("Selenium 55 mcg 100%", OcrLayoutFormatter.normalizeOcrUnits("Selenium 55 mog 100%"))
    assertEquals("Vitamin B12 624 mcg 260%", OcrLayoutFormatter.normalizeOcrUnits("Vitamin B12 624 mog 260%"))
    assertEquals("Biotin 43mcg 143%", OcrLayoutFormatter.normalizeOcrUnits("Biotin 43mog 143%"))
    assertEquals("Folate 400 mcg", OcrLayoutFormatter.normalizeOcrUnits("Folate 400 MOG"))

    // Preserve normal words
    assertEquals("smog and Mogul", OcrLayoutFormatter.normalizeOcrUnits("smog and Mogul"))
    assertEquals("150 mogul", OcrLayoutFormatter.normalizeOcrUnits("150 mogul"))
    assertEquals("mog", OcrLayoutFormatter.normalizeOcrUnits("mog"))
  }

  @Test
  fun formatsSupplementRowsWithMogToMcgNormalization() {
    val lines =
      listOf(
        OcrLineBox("Iodine", 10, 10, 120, 38),
        OcrLineBox("150 mog", 200, 10, 310, 38),
        OcrLineBox("100%", 360, 10, 430, 38),
        OcrLineBox("Selenium 55 mog 100%", 10, 50, 320, 78)
      )

    val expected =
      listOf(
        "Iodine 150 mcg 100%",
        "Selenium 55 mcg 100%"
      ).joinToString("\n")

    assertEquals(expected, OcrLayoutFormatter.format(lines))
  }

  @Test
  fun insertsPipeBetweenGeometricallySeparatedPercentTerminatedColumns() {
    val twoColumnRow =
      listOf(
        OcrLineBox("Thiamin 1.32 mg 110%", 10, 10, 200, 38),
        OcrLineBox("Selenium 55 mcg 100%", 240, 10, 420, 38)
      )
    assertEquals(
      "Thiamin 1.32 mg 110% | Selenium 55 mcg 100%",
      OcrLayoutFormatter.format(twoColumnRow)
    )

    // % DV stays joined with a space (never split into a separate column)
    val percentDvRow =
      listOf(
        OcrLineBox("Vitamin C 90 mg 100%", 10, 10, 200, 38),
        OcrLineBox("DV", 230, 10, 260, 38)
      )
    assertEquals("Vitamin C 90 mg 100% DV", OcrLayoutFormatter.format(percentDvRow))

    // Column boundary is preserved across a separate DV box
    val twoColumnWithSeparateDv =
      listOf(
        OcrLineBox("Thiamin 1.32 mg 110%", 10, 10, 200, 38),
        OcrLineBox("DV", 220, 10, 250, 38),
        OcrLineBox("Selenium 55 mcg 100%", 290, 10, 470, 38)
      )
    assertEquals(
      "Thiamin 1.32 mg 110% DV | Selenium 55 mcg 100%",
      OcrLayoutFormatter.format(twoColumnWithSeparateDv)
    )

    // Separated composition continuations ("as", "from", "of") stay space-joined
    val separatedComposition =
      listOf(
        OcrLineBox("Vitamin D 100%", 10, 10, 160, 38),
        OcrLineBox("as cholecalciferol 25 mcg 125%", 200, 10, 460, 38)
      )
    assertEquals(
      "Vitamin D 100% as cholecalciferol 25 mcg 125%",
      OcrLayoutFormatter.format(separatedComposition)
    )

    // Single-box composition percentage text is never split internally
    val singleBoxComposition =
      listOf(
        OcrLineBox("Vitamin A 100% as beta-carotene 900 mcg 100%", 10, 10, 420, 38)
      )
    assertEquals(
      "Vitamin A 100% as beta-carotene 900 mcg 100%",
      OcrLayoutFormatter.format(singleBoxComposition)
    )

    // Small word-level gap or unclosed parenthesis does not insert a pipe
    val unclosedParen =
      listOf(
        OcrLineBox("Vitamin A (100%", 10, 10, 160, 38),
        OcrLineBox("as beta-carotene) 900 mcg", 200, 10, 400, 38)
      )
    assertEquals(
      "Vitamin A (100% as beta-carotene) 900 mcg",
      OcrLayoutFormatter.format(unclosedParen)
    )
  }
}
