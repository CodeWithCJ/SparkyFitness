package expo.modules.ondevicenutrition

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class NutritionResponseParserTest {
  @Test
  fun parsesCompleteNutritionLabelJson() {
    val raw =
      """
      {
        "name": "Greek Yogurt",
        "brand": "Sparky Farms",
        "serving_size": 170,
        "serving_unit": "g",
        "calories": 100,
        "protein": 17,
        "carbs": 6,
        "fat": 0.5,
        "fiber": 0,
        "saturated_fat": 0,
        "trans_fat": 0,
        "sodium": 65,
        "sugars": 4,
        "cholesterol": 10,
        "potassium": 240,
        "calcium": 180,
        "iron": 0,
        "values_are_per_100": false
      }
      """.trimIndent()

    val result = NutritionResponseParser.parseNutritionLabel(raw, "Calories 100\nProtein 17g")

    assertEquals(19, result.size)
    assertEquals("Greek Yogurt", result["name"])
    assertEquals("Sparky Farms", result["brand"])
    assertEquals(170.0, result["serving_size"])
    assertEquals("g", result["serving_unit"])
    assertEquals(100.0, result["calories"])
    assertEquals(17.0, result["protein"])
    assertEquals(6.0, result["carbs"])
    assertEquals(0.5, result["fat"])
    assertEquals(0.0, result["fiber"])
    assertEquals(0.0, result["saturated_fat"])
    assertEquals(0.0, result["trans_fat"])
    assertEquals(65.0, result["sodium"])
    assertEquals(4.0, result["sugars"])
    assertEquals(10.0, result["cholesterol"])
    assertEquals(240.0, result["potassium"])
    assertEquals(180.0, result["calcium"])
    assertEquals(0.0, result["iron"])
    assertEquals(false, result["values_are_per_100"])
    assertEquals("Calories 100\nProtein 17g", result["ocr_text"])
  }

  @Test
  fun stripsMarkdownCodeFencesAndLeadingProse() {
    val fenced =
      """
      ```json
      {
        "calories": 230,
        "protein": 3,
        "carbs": 37,
        "fat": 8,
        "values_are_per_100": false
      }
      ```
      """.trimIndent()

    val parsedFenced = NutritionResponseParser.parseNutritionLabel(fenced, "Calories 230")
    assertEquals(230.0, parsedFenced["calories"])
    assertEquals(3.0, parsedFenced["protein"])

    val withProse =
      "Here is the extracted JSON:\n{\"calories\": 150, \"protein\": 10, \"carbs\": 20, \"fat\": 3}\nDone."
    val parsedProse = NutritionResponseParser.parseNutritionLabel(withProse, "Calories 150")
    assertEquals(150.0, parsedProse["calories"])
    assertEquals(10.0, parsedProse["protein"])
  }

  @Test
  fun normalizesNullsNaNsAndStringNumbers() {
    val raw =
      """
      {
        "name": null,
        "brand": "  null  ",
        "serving_size": "55",
        "serving_unit": " g ",
        "calories": "1,200",
        "protein": "12,5",
        "carbs": "NaN",
        "fat": "Infinity",
        "fiber": "N/A",
        "saturated_fat": "",
        "trans_fat": false,
        "sodium": "250.5",
        "sugars": null,
        "values_are_per_100": "true"
      }
      """.trimIndent()

    val result = NutritionResponseParser.parseNutritionLabel(raw, "ocr")
    assertEquals("", result["name"])
    assertEquals("", result["brand"])
    assertEquals(55.0, result["serving_size"])
    assertEquals("g", result["serving_unit"])
    assertEquals(1200.0, result["calories"])
    assertEquals(12.5, result["protein"])
    assertNull(result["carbs"])
    assertNull(result["fat"])
    assertNull(result["fiber"])
    assertNull(result["saturated_fat"])
    assertNull(result["trans_fat"])
    assertEquals(250.5, result["sodium"])
    assertNull(result["sugars"])
    assertTrue(result["values_are_per_100"] as Boolean)
  }

  @Test
  fun fillsMissingFieldsWithDefaultsAndSupportsCamelCaseFallback() {
    val raw =
      """
      {
        "servingSize": 100,
        "servingUnit": "ml",
        "calories": 42,
        "saturatedFat": 1.2,
        "valuesArePer100": true
      }
      """.trimIndent()

    val result = NutritionResponseParser.parseNutritionLabel(raw, "Per 100ml")
    assertEquals("", result["name"])
    assertEquals("", result["brand"])
    assertEquals(100.0, result["serving_size"])
    assertEquals("ml", result["serving_unit"])
    assertEquals(42.0, result["calories"])
    assertEquals(1.2, result["saturated_fat"])
    assertNull(result["protein"])
    assertNull(result["iron"])
    assertTrue(result["values_are_per_100"] as Boolean)
  }

  @Test
  fun parseNumberValueRejectsNonFiniteDoubles() {
    assertNull(NutritionResponseParser.parseNumberValue(Double.NaN))
    assertNull(NutritionResponseParser.parseNumberValue(Double.POSITIVE_INFINITY))
    assertNull(NutritionResponseParser.parseNumberValue(Double.NEGATIVE_INFINITY))
    assertEquals(0.0, NutritionResponseParser.parseNumberValue(-0.0))
  }

  @Test
  fun parsesSupplementLabelJson() {
    val raw =
      """
      ```json
      {
        "name": "Daily Multivitamin",
        "brand": "Nature Labs",
        "form": "capsule",
        "serving": "2 Capsules",
        "ingredients": [
          { "name": "Vitamin C", "amount": 500, "unit": "mg" },
          { "name": "Vitamin D3", "amount": "50", "unit": "mcg" },
          { "name": "Proprietary Blend", "amount": null, "unit": null },
          { "name": "   ", "amount": 10, "unit": "mg" }
        ]
      }
      ```
      """.trimIndent()

    val result = NutritionResponseParser.parseSupplementLabel(raw, "Vitamin C 500 mg")
    assertEquals(6, result.size)
    assertEquals("Daily Multivitamin", result["name"])
    assertEquals("Nature Labs", result["brand"])
    assertEquals("capsule", result["form"])
    assertEquals("2 Capsules", result["serving"])
    assertEquals("Vitamin C 500 mg", result["ocr_text"])

    @Suppress("UNCHECKED_CAST")
    val ingredients = result["ingredients"] as List<Map<String, Any?>>
    assertEquals(3, ingredients.size)
    assertEquals(mapOf("name" to "Vitamin C", "amount" to 500.0, "unit" to "mg"), ingredients[0])
    assertEquals(mapOf("name" to "Vitamin D3", "amount" to 50.0, "unit" to "mcg"), ingredients[1])
    assertEquals(
      mapOf("name" to "Proprietary Blend", "amount" to null, "unit" to null),
      ingredients[2]
    )
  }

  @Test
  fun supplementParserAllowsMissingOptionalFields() {
    val raw = """{"ingredients": [{"name": "Zinc", "amount": 15, "unit": "mg"}]}"""
    val result = NutritionResponseParser.parseSupplementLabel(raw, "Zinc 15 mg")
    assertEquals("", result["name"])
    assertEquals("", result["brand"])
    assertNull(result["form"])
    assertNull(result["serving"])
    @Suppress("UNCHECKED_CAST")
    val ingredients = result["ingredients"] as List<Map<String, Any?>>
    assertEquals(1, ingredients.size)
    assertEquals("Zinc", ingredients[0]["name"])
  }

  @Test
  fun rejectsMalformedAndOffSchemaJson() {
    val invalidNutritionInputs =
      listOf(
        "",
        "   ",
        "not json at all",
        "[{\"calories\": 100}]",
        "{\"calories\": ",
        "{}",
        "{\"error\": \"could not read label\"}"
      )
    for (input in invalidNutritionInputs) {
      try {
        NutritionResponseParser.parseNutritionLabel(input, "ocr")
        fail("Expected NutritionParseException for input: $input")
      } catch (_: NutritionParseException) {
        // expected
      }
    }

    val invalidSupplementInputs =
      listOf(
        "",
        "[]",
        "{\"ingredients\": \"not-an-array\"}",
        "{\"error\": \"failed\"}"
      )
    for (input in invalidSupplementInputs) {
      try {
        NutritionResponseParser.parseSupplementLabel(input, "ocr")
        fail("Expected NutritionParseException for supplement input: $input")
      } catch (_: NutritionParseException) {
        // expected
      }
    }
  }

  @Test
  fun defaultValuesArePer100IsFalse() {
    val result = NutritionResponseParser.parseNutritionLabel("{\"calories\": 120}", "Calories 120")
    assertFalse(result["values_are_per_100"] as Boolean)
  }

  @Test
  fun repairsUnquotedUnitsCommentsTrailingCommasAndNullTokens() {
    val raw =
      """
      {
        "name": "Greek Yogurt (0% Fat)", // keep 0% inside quoted string
        "brand": "Sparky Farms",
        "serving_size": 170g,
        "serving_unit": "g",
        "calories": 120 kcal,
        "protein": 15g,
        "carbs": 7g,
        "fat": 3g,
        "fiber": 0g,
        "saturated_fat": 2g,
        "trans_fat": 0g,
        "sodium": 60mg,
        "sugars": 6g,
        "cholesterol": 15 mg,
        "potassium": 240mg,
        "calcium": 15%, // %DV must become null
        "iron": 0.2 mg,
        "values_are_per_100": false,
      }
      """.trimIndent()

    val result = NutritionResponseParser.parseNutritionLabel(raw, "Calories 120")
    assertEquals("Greek Yogurt (0% Fat)", result["name"])
    assertEquals(170.0, result["serving_size"])
    assertEquals(120.0, result["calories"])
    assertEquals(15.0, result["protein"])
    assertEquals(7.0, result["carbs"])
    assertEquals(3.0, result["fat"])
    assertEquals(0.0, result["fiber"])
    assertEquals(2.0, result["saturated_fat"])
    assertEquals(0.0, result["trans_fat"])
    assertEquals(60.0, result["sodium"])
    assertEquals(6.0, result["sugars"])
    assertEquals(15.0, result["cholesterol"])
    assertEquals(240.0, result["potassium"])
    assertNull(result["calcium"])
    assertEquals(0.2, result["iron"])
    assertFalse(result["values_are_per_100"] as Boolean)
  }

  @Test
  fun normalizesUnquotedNaNoneUndefinedAndQuotedUnitStrings() {
    val raw =
      """
      {
        "serving_size": "170 g",
        "calories": "120 kcal",
        "protein": "15g",
        "carbs": "7 g",
        "fat": "3,5g",
        "fiber": "0g",
        "saturated_fat": N/A,
        "trans_fat": none,
        "sodium": "60mg",
        "sugars": undefined,
        "cholesterol": NaN,
        "potassium": "15%",
        "calcium": "15% DV",
        "iron": "0.2 mg"
      }
      """.trimIndent()

    val result = NutritionResponseParser.parseNutritionLabel(raw, "Calories 120")
    assertEquals(170.0, result["serving_size"])
    assertEquals(120.0, result["calories"])
    assertEquals(15.0, result["protein"])
    assertEquals(7.0, result["carbs"])
    assertEquals(3.5, result["fat"])
    assertEquals(0.0, result["fiber"])
    assertNull(result["saturated_fat"])
    assertNull(result["trans_fat"])
    assertEquals(60.0, result["sodium"])
    assertNull(result["sugars"])
    assertNull(result["cholesterol"])
    assertNull(result["potassium"])
    assertNull(result["calcium"])
    assertEquals(0.2, result["iron"])
  }

  @Test
  fun extractsFirstBalancedJsonObjectIgnoringTrailingBracesAndClosesMinorTruncation() {
    val withTrailingBraces =
      """
      Result:
      {"name": "Pack {A}", "calories": 120, "protein": 15, "carbs": 7, "fat": 3}
      Note: ignored {extra: braces} after JSON.
      """.trimIndent()

    val parsedTrailing = NutritionResponseParser.parseNutritionLabel(withTrailingBraces, "ocr")
    assertEquals("Pack {A}", parsedTrailing["name"])
    assertEquals(120.0, parsedTrailing["calories"])
    assertEquals(15.0, parsedTrailing["protein"])

    val missingClosingBrace =
      """{"calories": 120, "protein": 15, "carbs": 7, "fat": 3,"""
    val parsedTruncated = NutritionResponseParser.parseNutritionLabel(missingClosingBrace, "ocr")
    assertEquals(120.0, parsedTruncated["calories"])
    assertEquals(3.0, parsedTruncated["fat"])
  }

  @Test
  fun repairsSupplementTrailingCommasAndUnquotedUnits() {
    val raw =
      """
      {
        "name": "Multivitamin",
        "form": "capsule",
        "serving": "2 Capsules",
        "ingredients": [
          { "name": "Vitamin C", "amount": 500mg, "unit": "mg", },
          { "name": "Vitamin D", "amount": 1000 IU, "unit": "IU" },
          { "name": "Biotin", "amount": 100%, "unit": null },
        ],
      }
      """.trimIndent()

    val result = NutritionResponseParser.parseSupplementLabel(raw, "Vitamin C 500 mg")
    @Suppress("UNCHECKED_CAST")
    val ingredients = result["ingredients"] as List<Map<String, Any?>>
    assertEquals(3, ingredients.size)
    assertEquals(500.0, ingredients[0]["amount"])
    assertEquals(1000.0, ingredients[1]["amount"])
    assertNull(ingredients[2]["amount"])
  }

  @Test
  fun parsesTopLevelSupplementJsonArrayBareAndFenced() {
    val bareArray =
      """
      [
        {"name": "Vitamin A", "amount": 900, "unit": "mcg"},
        {"name": "Pantothenic Acid", "amount": 15.5, "unit": "mg"},
      ]
      """.trimIndent()
    val parsedBare = NutritionResponseParser.parseSupplementLabel(bareArray, "Vitamin A 900 mcg")
    assertEquals("", parsedBare["name"])
    assertNull(parsedBare["form"])
    @Suppress("UNCHECKED_CAST")
    val bareIngredients = parsedBare["ingredients"] as List<Map<String, Any?>>
    assertEquals(2, bareIngredients.size)
    assertEquals("Vitamin A", bareIngredients[0]["name"])
    assertEquals(900.0, bareIngredients[0]["amount"])
    assertEquals("mcg", bareIngredients[0]["unit"])
    assertEquals(15.5, bareIngredients[1]["amount"])

    val fencedWithProse =
      """
      Extracted nutrients:
      ```json
      [{"name":"Vitamin C","amount":99,"unit":"mg"},{"name":"Zinc","amount":11,"unit":"mg"}]
      ```
      """.trimIndent()
    val parsedFenced = NutritionResponseParser.parseSupplementLabel(fencedWithProse, "ocr")
    @Suppress("UNCHECKED_CAST")
    val fencedIngredients = parsedFenced["ingredients"] as List<Map<String, Any?>>
    assertEquals(2, fencedIngredients.size)
    assertEquals("Vitamin C", fencedIngredients[0]["name"])
    assertEquals("Zinc", fencedIngredients[1]["name"])
  }

  @Test
  fun parsesSupplementAlternateArrayKeys() {
    val nutrientsJson =
      """{"form": "tablet", "serving": "One tablet", "nutrients": [{"name": "Vitamin E", "amount": 15, "unit": "mg"}]}"""
    val parsedNutrients = NutritionResponseParser.parseSupplementLabel(nutrientsJson, "ocr")
    assertEquals("tablet", parsedNutrients["form"])
    @Suppress("UNCHECKED_CAST")
    val nutrientsList = parsedNutrients["ingredients"] as List<Map<String, Any?>>
    assertEquals(1, nutrientsList.size)
    assertEquals("Vitamin E", nutrientsList[0]["name"])

    val factsJson =
      """{"supplement_facts": [{"name": "Selenium", "amount": 55, "unit": "mcg"}]}"""
    val parsedFacts = NutritionResponseParser.parseSupplementLabel(factsJson, "ocr")
    @Suppress("UNCHECKED_CAST")
    val factsList = parsedFacts["ingredients"] as List<Map<String, Any?>>
    assertEquals(1, factsList.size)
    assertEquals("Selenium", factsList[0]["name"])
  }

  @Test
  fun parsesNewlineAndCommaSeparatedIngredientObjects() {
    val ndjson =
      """
      {"name": "Vitamin A", "amount": 900, "unit": "mcg"}
      {"name": "Vitamin C", "amount": 99, "unit": "mg"}
      {"name": "Magnesium", "amount": 120, "unit": "mg"}
      """.trimIndent()
    val parsedNdjson = NutritionResponseParser.parseSupplementLabel(ndjson, "ocr")
    @Suppress("UNCHECKED_CAST")
    val ndjsonList = parsedNdjson["ingredients"] as List<Map<String, Any?>>
    assertEquals(3, ndjsonList.size)
    assertEquals("Vitamin A", ndjsonList[0]["name"])
    assertEquals("Vitamin C", ndjsonList[1]["name"])
    assertEquals("Magnesium", ndjsonList[2]["name"])

    val commaSeparated =
      """{"name":"Vitamin K","amount":30,"unit":"mcg"}, {"name":"Biotin","amount":43,"unit":"mcg"}"""
    val parsedComma = NutritionResponseParser.parseSupplementLabel(commaSeparated, "ocr")
    @Suppress("UNCHECKED_CAST")
    val commaList = parsedComma["ingredients"] as List<Map<String, Any?>>
    assertEquals(2, commaList.size)
    assertEquals("Vitamin K", commaList[0]["name"])
    assertEquals("Biotin", commaList[1]["name"])
  }

  @Test
  fun rejectsEmptyWrapperObjectWithoutArrayKeyOrMetadata() {
    val emptyObjects =
      listOf(
        """{"name": "", "brand": "", "form": null, "serving": null}""",
        """{"name": null, "brand": null}""",
        """{}"""
      )
    for (input in emptyObjects) {
      try {
        NutritionResponseParser.parseSupplementLabel(input, "ocr")
        fail("Expected NutritionParseException for empty supplement object: $input")
      } catch (_: NutritionParseException) {
        // expected
      }
    }
  }

  @Test
  fun convertsCompatibleUnitsAndRejectsIncompatibleNutritionUnits() {
    val raw =
      """
      {
        "calories": "500 kJ",
        "protein": "500mg",
        "carbs": 0.5g,
        "fat": "100 ml",
        "sodium": "0.5g",
        "potassium": 0.24g,
        "calcium": "60mg",
        "iron": "200 mcg",
        "fiber": "100 IU"
      }
      """.trimIndent()

    val result = NutritionResponseParser.parseNutritionLabel(raw, "ocr")
    assertNull(result["calories"])
    assertEquals(0.5, result["protein"] as Double, 1e-6)
    assertEquals(0.5, result["carbs"] as Double, 1e-6)
    assertNull(result["fat"])
    assertEquals(500.0, result["sodium"] as Double, 1e-6)
    assertEquals(240.0, result["potassium"] as Double, 1e-6)
    assertEquals(60.0, result["calcium"] as Double, 1e-6)
    assertEquals(0.2, result["iron"] as Double, 1e-6)
    assertNull(result["fiber"])

    val unquotedKj = """{"calories": 500 kJ, "sodium": 0.5g}"""
    val parsedUnquoted = NutritionResponseParser.parseNutritionLabel(unquotedKj, "ocr")
    assertNull(parsedUnquoted["calories"])
    assertEquals(500.0, parsedUnquoted["sodium"] as Double, 1e-6)
  }

  @Test
  fun validatesAndConvertsSupplementAmountUnitsAgainstUnitField() {
    val raw =
      """
      {
        "ingredients": [
          { "name": "Magnesium", "amount": "0.5g", "unit": "mg" },
          { "name": "Vitamin D", "amount": 0.025mg, "unit": "mcg" },
          { "name": "Vitamin A", "amount": "900 mcg", "unit": null },
          { "name": "Vitamin E", "amount": "400 IU", "unit": "mg" },
          { "name": "Zinc", "amount": "15 mg", "unit": "mg" }
        ]
      }
      """.trimIndent()

    val result = NutritionResponseParser.parseSupplementLabel(raw, "ocr")
    @Suppress("UNCHECKED_CAST")
    val ingredients = result["ingredients"] as List<Map<String, Any?>>
    assertEquals(5, ingredients.size)
    assertEquals(500.0, ingredients[0]["amount"] as Double, 1e-6)
    assertEquals("mg", ingredients[0]["unit"])
    assertEquals(25.0, ingredients[1]["amount"] as Double, 1e-6)
    assertEquals("mcg", ingredients[1]["unit"])
    assertEquals(900.0, ingredients[2]["amount"] as Double, 1e-6)
    assertEquals("mcg", ingredients[2]["unit"])
    assertNull(ingredients[3]["amount"])
    assertEquals("mg", ingredients[3]["unit"])
    assertEquals(15.0, ingredients[4]["amount"] as Double, 1e-6)
    assertEquals("mg", ingredients[4]["unit"])
  }

  @Test
  fun preservesConvertsAndValidatesServingSizeUnit() {
    val adoptedQuoted =
      NutritionResponseParser.parseNutritionLabel("""{"serving_size": "2 oz", "calories": 100}""", "ocr")
    assertEquals(2.0, adoptedQuoted["serving_size"] as Double, 1e-6)
    assertEquals("oz", adoptedQuoted["serving_unit"])

    val adoptedUnquoted =
      NutritionResponseParser.parseNutritionLabel("""{"serving_size": 2 oz, "calories": 100}""", "ocr")
    assertEquals(2.0, adoptedUnquoted["serving_size"] as Double, 1e-6)
    assertEquals("oz", adoptedUnquoted["serving_unit"])

    val convertedMass =
      NutritionResponseParser.parseNutritionLabel(
        """{"serving_size": "0.5 kg", "serving_unit": "g", "calories": 100}""",
        "ocr"
      )
    assertEquals(500.0, convertedMass["serving_size"] as Double, 1e-6)
    assertEquals("g", convertedMass["serving_unit"])

    val convertedVolume =
      NutritionResponseParser.parseNutritionLabel(
        """{"serving_size": "0.25 l", "serving_unit": "ml", "calories": 100}""",
        "ocr"
      )
    assertEquals(250.0, convertedVolume["serving_size"] as Double, 1e-6)
    assertEquals("ml", convertedVolume["serving_unit"])

    val contradictory =
      NutritionResponseParser.parseNutritionLabel(
        """{"serving_size": "2 oz", "serving_unit": "g", "calories": 100}""",
        "ocr"
      )
    assertNull(contradictory["serving_size"])
    assertEquals("g", contradictory["serving_unit"])
  }
}
