package expo.modules.ondevicenutrition

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LabelPromptsTest {
  @Test
  fun stripInactiveIngredientsTruncatesAtIngredientsLine() {
    val ocr =
      """
      Supplement Facts
      Serving Size: One tablet
      Vitamin A 900 mcg 100%
      Vitamin C 99 mg 110%
      Ingredients: Calcium Carbonate, Magnesium Oxide, Microcrystalline Cellulose
      Ascorbic Acid, Stearic Acid, Talc
      """.trimIndent()

    val expected =
      """
      Supplement Facts
      Serving Size: One tablet
      Vitamin A 900 mcg 100%
      Vitamin C 99 mg 110%
      """.trimIndent()

    assertEquals(expected, LabelPrompts.stripInactiveIngredients(ocr))
  }

  @Test
  fun stripInactiveIngredientsHandlesOtherAndInactiveMixedCaseHeaders() {
    val otherOcr =
      """
      Supplement Facts
      Zinc 15 mg 136%
      OTHER INGREDIENTS: Gelatin, Glycerin, Purified Water
      """.trimIndent()
    assertEquals(
      "Supplement Facts\nZinc 15 mg 136%",
      LabelPrompts.stripInactiveIngredients(otherOcr)
    )

    val inactiveOcr =
      """
      Supplement Facts
      Biotin 43 mcg 143%
      | Inactive Ingredients: Rice Flour, Cellulose
      """.trimIndent()
    assertEquals(
      "Supplement Facts\nBiotin 43 mcg 143%",
      LabelPrompts.stripInactiveIngredients(inactiveOcr)
    )
  }

  @Test
  fun stripInactiveIngredientsLeavesTextUnchangedWhenAbsent() {
    val ocr = "Supplement Facts\nVitamin D 25 mcg 125%\nZinc 11 mg 100%"
    assertEquals(ocr, LabelPrompts.stripInactiveIngredients(ocr))
  }

  @Test
  fun supplementPromptExcludesInactiveParagraphAndUsesNumericExample() {
    val ocr =
      """
      Supplement Facts
      Vitamin A 900 mcg 100%
      Ingredients: Calcium Carbonate, Talc
      """.trimIndent()

    val prompt = LabelPrompts.supplementPrompt(ocr)
    assertTrue(prompt.contains("Vitamin A 900 mcg 100%"))
    assertFalse(prompt.contains("Calcium Carbonate"))
    assertFalse(prompt.contains("Talc"))
    assertTrue(prompt.contains("\"amount\":900"))
  }

  @Test
  fun stripInactiveIngredientsPreservesSupplementFactsAfterPrecedingIngredientsBlock() {
    val ocr =
      """
      Ingredients: Gelatin, Glycerin, Purified Water
      Contains soy.
      Supplement Facts
      Serving Size: 1 Softgel
      Vitamin C 500 mg 556%
      Other Ingredients: Rice Flour
      """.trimIndent()

    val expected =
      """
      Supplement Facts
      Serving Size: 1 Softgel
      Vitamin C 500 mg 556%
      """.trimIndent()

    assertEquals(expected, LabelPrompts.stripInactiveIngredients(ocr))
  }
}
