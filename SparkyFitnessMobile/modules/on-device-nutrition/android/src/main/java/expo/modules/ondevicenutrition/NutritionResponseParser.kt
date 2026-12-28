package expo.modules.ondevicenutrition

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

internal class NutritionParseException(message: String, cause: Throwable? = null) :
  Exception(message, cause)

internal enum class ExpectedUnit {
  ANY,
  KCAL,
  GRAMS,
  MILLIGRAMS
}

/**
 * Parses JSON text produced by the on-device Gemini Nano prompt into the exact
 * dictionary contract expected by `onDeviceLabelScan.ts` and
 * `onDeviceSupplementScan.ts` (matching iOS `OnDeviceNutritionModule.swift`).
 */
internal object NutritionResponseParser {
  private val THOUSANDS_COMMA_NUMBER = Regex("^[+-]?[1-9]\\d{0,2}(?:,\\d{3})+(?:\\.\\d+)?$")
  private val SIMPLE_NUMBER = Regex("^[+-]?(?:\\d+(?:[.,]\\d+)?|[.,]\\d+)$")
  private val NUMBER_AND_OPTIONAL_UNIT =
    Regex(
      "^([+-]?(?:[1-9]\\d{0,2}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:[.,]\\d+)?|[.,]\\d+))(?:\\s*([a-zA-Zµμ]+))?$"
    )
  private val CODE_FENCE_BLOCK =
    Regex("```(?:[a-zA-Z0-9_-]+)?\\s*\\r?\\n?([\\s\\S]*?)\\r?\\n?```")
  private val UNQUOTED_PERCENT_VALUE =
    Regex("(:\\s*)[+-]?(?:\\d+(?:[.,]\\d+)?|[.,]\\d+)\\s*%(?=\\s*(?:[,}\\]]|$))")
  // Quotes unquoted numeric+unit values (e.g. `: 0.5g` -> `: "0.5g"`,
  // `: 500 kJ` -> `: "500 kJ"`) so field-aware unit conversion / rejection runs
  // with full knowledge of the unit suffix.
  private val UNQUOTED_NUMBER_WITH_UNIT =
    Regex(
      "(:\\s*)([+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)\\s*(?i:mg|mcg|µg|μg|g|kg|ml|l|kcal|cal|kj|iu|oz))(?=\\s*(?:[,}\\]]|$))"
    )
  private val UNQUOTED_NULL_LITERAL =
    Regex("(:\\s*)(?i:n/a|na|none|undefined|nan|[+-]?infinity)(?=\\s*(?:[,}\\]]|$))")
  private val TRAILING_COMMA = Regex(",(\\s*[}\\]])")

  private val MASS_UNIT_TO_MG =
    mapOf(
      "mcg" to 0.001,
      "mg" to 1.0,
      "g" to 1000.0,
      "kg" to 1_000_000.0
    )

  private val VOLUME_UNIT_TO_ML =
    mapOf(
      "ml" to 1.0,
      "cl" to 10.0,
      "dl" to 100.0,
      "l" to 1000.0
    )

  private val SERVING_UNITS =
    setOf(
      "mcg",
      "mg",
      "g",
      "kg",
      "ml",
      "cl",
      "dl",
      "l",
      "oz",
      "cup",
      "tbsp",
      "tsp",
      "piece",
      "slice",
      "scoop"
    )

  private val NUTRITION_KEYS =
    setOf(
      "name",
      "brand",
      "serving_size",
      "servingSize",
      "serving_unit",
      "servingUnit",
      "calories",
      "protein",
      "carbs",
      "fat",
      "fiber",
      "saturated_fat",
      "saturatedFat",
      "trans_fat",
      "transFat",
      "sodium",
      "sugars",
      "cholesterol",
      "potassium",
      "calcium",
      "iron",
      "values_are_per_100",
      "valuesArePer100"
    )

  private val INGREDIENT_ARRAY_KEYS =
    listOf(
      "ingredients",
      "supplement_facts",
      "supplementFacts",
      "nutrients",
      "active_ingredients",
      "activeIngredients",
      "items"
    )

  private val SUPPLEMENT_KEYS =
    setOf("name", "brand", "form", "serving") + INGREDIENT_ARRAY_KEYS

  private data class ParsedQuantity(val value: Double, val unit: String?)

  fun parseNutritionLabel(rawResponse: String, ocrText: String): Map<String, Any?> {
    val obj = parseRootJsonObject(rawResponse)
    if (!hasAnyKey(obj, NUTRITION_KEYS)) {
      throw NutritionParseException("Response JSON does not contain nutrition label fields")
    }

    val (servingSize, servingUnit) = parseServingSizeAndUnit(obj)

    return mapOf(
      "name" to optNonNullString(obj, "name"),
      "brand" to optNonNullString(obj, "brand"),
      "serving_size" to servingSize,
      "serving_unit" to servingUnit,
      "calories" to optFiniteDouble(obj, ExpectedUnit.KCAL, "calories"),
      "protein" to optFiniteDouble(obj, ExpectedUnit.GRAMS, "protein"),
      "carbs" to optFiniteDouble(obj, ExpectedUnit.GRAMS, "carbs"),
      "fat" to optFiniteDouble(obj, ExpectedUnit.GRAMS, "fat"),
      "fiber" to optFiniteDouble(obj, ExpectedUnit.GRAMS, "fiber"),
      "saturated_fat" to optFiniteDouble(obj, ExpectedUnit.GRAMS, "saturated_fat", "saturatedFat"),
      "trans_fat" to optFiniteDouble(obj, ExpectedUnit.GRAMS, "trans_fat", "transFat"),
      "sodium" to optFiniteDouble(obj, ExpectedUnit.MILLIGRAMS, "sodium"),
      "sugars" to optFiniteDouble(obj, ExpectedUnit.GRAMS, "sugars"),
      "cholesterol" to optFiniteDouble(obj, ExpectedUnit.MILLIGRAMS, "cholesterol"),
      "potassium" to optFiniteDouble(obj, ExpectedUnit.MILLIGRAMS, "potassium"),
      "calcium" to optFiniteDouble(obj, ExpectedUnit.MILLIGRAMS, "calcium"),
      "iron" to optFiniteDouble(obj, ExpectedUnit.MILLIGRAMS, "iron"),
      "values_are_per_100" to optBoolean(obj, "values_are_per_100", "valuesArePer100"),
      "ocr_text" to ocrText
    )
  }

  fun parseSupplementLabel(rawResponse: String, ocrText: String): Map<String, Any?> {
    val stripped = stripCodeFences(rawResponse)
    if (stripped.isEmpty()) {
      throw NutritionParseException("Empty response from model")
    }

    val firstArrayIdx = stripped.indexOf('[')
    val firstObjIdx = stripped.indexOf('{')
    if (firstArrayIdx >= 0 && (firstObjIdx < 0 || firstArrayIdx < firstObjIdx)) {
      val extracted = extractBalancedJson(stripped, openChar = '[')
      val repaired = repairJsonOutsideStrings(extracted)
      val array =
        try {
          JSONArray(repaired)
        } catch (e: JSONException) {
          throw NutritionParseException("Malformed JSON array in supplement response", e)
        }
      val ingredients = parseIngredientArray(array)
      if (ingredients.isEmpty()) {
        throw NutritionParseException("Supplement JSON array contains no valid ingredients")
      }
      return mapOf(
        "name" to "",
        "brand" to "",
        "form" to null,
        "serving" to null,
        "ingredients" to ingredients,
        "ocr_text" to ocrText
      )
    }

    val obj = parseRootJsonObjectFromStripped(stripped)
    if (!hasAnyKey(obj, SUPPLEMENT_KEYS)) {
      throw NutritionParseException("Response JSON does not contain supplement label fields")
    }

    val arrayKey = INGREDIENT_ARRAY_KEYS.firstOrNull { obj.has(it) }
    if (arrayKey == null && looksLikeIngredientItem(obj)) {
      val ingredients = parseMultiObjectIngredients(stripped)
      if (ingredients.isEmpty()) {
        throw NutritionParseException("Supplement response contained no valid ingredient objects")
      }
      return mapOf(
        "name" to "",
        "brand" to "",
        "form" to null,
        "serving" to null,
        "ingredients" to ingredients,
        "ocr_text" to ocrText
      )
    }

    val ingredients =
      if (arrayKey != null) {
        parseIngredientsForKey(obj, arrayKey)
      } else {
        emptyList()
      }
    val name = optNonNullString(obj, "name")
    val brand = optNonNullString(obj, "brand")
    val form = optNullableString(obj, "form")
    val serving = optNullableString(obj, "serving")

    if (
      arrayKey == null &&
        ingredients.isEmpty() &&
        form == null &&
        serving == null &&
        name.isEmpty() &&
        brand.isEmpty()
    ) {
      throw NutritionParseException("Supplement response JSON contained no ingredients or metadata")
    }

    return mapOf(
      "name" to name,
      "brand" to brand,
      "form" to form,
      "serving" to serving,
      "ingredients" to ingredients,
      "ocr_text" to ocrText
    )
  }

  private fun looksLikeIngredientItem(obj: JSONObject): Boolean {
    if (obj.has("form") || obj.has("serving")) return false
    if (!obj.has("amount") && !obj.has("unit")) return false
    return optNonNullString(obj, "name").isNotEmpty()
  }

  private fun parseMultiObjectIngredients(stripped: String): List<Map<String, Any?>> {
    val result = mutableListOf<Map<String, Any?>>()
    for (rawObject in extractAllTopLevelObjects(stripped)) {
      val repaired = repairJsonOutsideStrings(rawObject)
      val item =
        try {
          JSONObject(repaired)
        } catch (_: JSONException) {
          continue
        }
      parseIngredientObject(item)?.let { result.add(it) }
    }
    return result
  }

  private fun parseIngredientsForKey(obj: JSONObject, key: String): List<Map<String, Any?>> {
    if (obj.isNull(key)) {
      return emptyList()
    }
    val rawIngredients = obj.opt(key)
    if (rawIngredients !is JSONArray) {
      throw NutritionParseException("Expected '$key' to be a JSON array")
    }
    return parseIngredientArray(rawIngredients)
  }

  private fun parseIngredientArray(array: JSONArray): List<Map<String, Any?>> {
    val result = mutableListOf<Map<String, Any?>>()
    for (i in 0 until array.length()) {
      val item = array.optJSONObject(i) ?: continue
      parseIngredientObject(item)?.let { result.add(it) }
    }
    return result
  }

  private fun parseIngredientObject(item: JSONObject): Map<String, Any?>? {
    val name = optNonNullString(item, "name")
    if (name.isEmpty()) return null
    val unitField = optNullableString(item, "unit")
    val quantity = parseQuantity(firstPresentRaw(item, "amount"))
    if (quantity == null) {
      return mapOf("name" to name, "amount" to null, "unit" to unitField)
    }

    val attachedUnit = quantity.unit
    if (attachedUnit == null) {
      return mapOf("name" to name, "amount" to quantity.value, "unit" to unitField)
    }

    if (unitField == null) {
      val displayUnit = if (attachedUnit == "iu") "IU" else attachedUnit
      return mapOf("name" to name, "amount" to quantity.value, "unit" to displayUnit)
    }

    val targetUnit = normalizeUnitToken(unitField)
    if (targetUnit == null) {
      return mapOf("name" to name, "amount" to null, "unit" to unitField)
    }
    if (attachedUnit == targetUnit) {
      return mapOf("name" to name, "amount" to quantity.value, "unit" to unitField)
    }

    val converted = convertMass(quantity.value, fromUnit = attachedUnit, toUnit = targetUnit)
    return mapOf("name" to name, "amount" to converted, "unit" to unitField)
  }

  internal fun stripCodeFences(raw: String): String {
    val trimmed = raw.trim()
    val fullMatch = CODE_FENCE_BLOCK.matchEntire(trimmed)
    if (fullMatch != null) {
      return fullMatch.groupValues[1].trim()
    }
    val embeddedMatch = CODE_FENCE_BLOCK.find(trimmed)
    if (
      embeddedMatch != null &&
        (embeddedMatch.groupValues[1].contains('{') || embeddedMatch.groupValues[1].contains('['))
    ) {
      return embeddedMatch.groupValues[1].trim()
    }
    return trimmed
  }

  /**
   * Extracts the first balanced JSON `{ ... }` object while respecting string
   * literals, escape sequences, and `//` end-of-line comments outside strings.
   * Closes missing trailing `}`/`]` delimiters at EOF only when not mid-string.
   */
  internal fun extractBalancedJsonObject(text: String): String =
    extractBalancedJson(text, openChar = '{')

  internal fun extractBalancedJson(text: String, openChar: Char): String {
    val start = text.indexOf(openChar)
    if (start < 0) return text
    return extractBalancedJsonFrom(text, start).first
  }

  private fun extractBalancedJsonFrom(text: String, start: Int): Pair<String, Int> {
    val out = StringBuilder(text.length - start)
    val expectedClosings = ArrayDeque<Char>()
    var inString = false
    var escaped = false
    var i = start
    while (i < text.length) {
      val ch = text[i]
      if (inString) {
        out.append(ch)
        if (escaped) {
          escaped = false
        } else if (ch == '\\') {
          escaped = true
        } else if (ch == '"') {
          inString = false
        }
        i += 1
        continue
      }

      // Strip // single-line comments outside string literals.
      if (ch == '/' && i + 1 < text.length && text[i + 1] == '/') {
        i += 2
        while (i < text.length && text[i] != '\n' && text[i] != '\r') {
          i += 1
        }
        continue
      }

      out.append(ch)
      when (ch) {
        '"' -> inString = true
        '{' -> expectedClosings.addLast('}')
        '[' -> expectedClosings.addLast(']')
        '}', ']' -> {
          if (expectedClosings.lastOrNull() == ch) {
            expectedClosings.removeLast()
            if (expectedClosings.isEmpty()) {
              return out.toString() to (i + 1)
            }
          }
        }
      }
      i += 1
    }

    if (!inString && expectedClosings.isNotEmpty()) {
      while (expectedClosings.isNotEmpty()) {
        out.append(expectedClosings.removeLast())
      }
    }
    return out.toString() to i
  }

  private fun extractAllTopLevelObjects(text: String): List<String> {
    val objects = mutableListOf<String>()
    var cursor = 0
    while (cursor < text.length) {
      val start = text.indexOf('{', cursor)
      if (start < 0) break
      val (chunk, nextIdx) = extractBalancedJsonFrom(text, start)
      objects.add(chunk)
      if (nextIdx <= start) break
      cursor = nextIdx
    }
    return objects
  }

  /**
   * Applies targeted JSON repairs exclusively outside string literals so quoted
   * label text is never altered.
   */
  internal fun repairJsonOutsideStrings(json: String): String {
    val result = StringBuilder(json.length)
    val outsideSegment = StringBuilder()
    var inString = false
    var escaped = false

    fun flushOutside() {
      if (outsideSegment.isEmpty()) return
      result.append(repairOutsideSegment(outsideSegment.toString()))
      outsideSegment.setLength(0)
    }

    for (ch in json) {
      if (inString) {
        result.append(ch)
        if (escaped) {
          escaped = false
        } else if (ch == '\\') {
          escaped = true
        } else if (ch == '"') {
          inString = false
        }
      } else if (ch == '"') {
        flushOutside()
        inString = true
        result.append(ch)
      } else {
        outsideSegment.append(ch)
      }
    }
    flushOutside()
    return result.toString()
  }

  private fun repairOutsideSegment(segment: String): String {
    var repaired = UNQUOTED_PERCENT_VALUE.replace(segment) { "${it.groupValues[1]}null" }
    repaired =
      UNQUOTED_NUMBER_WITH_UNIT.replace(repaired) { match ->
        val prefix = match.groupValues[1]
        val quantityText = match.groupValues[2].trim()
        "$prefix\"$quantityText\""
      }
    repaired = UNQUOTED_NULL_LITERAL.replace(repaired) { "${it.groupValues[1]}null" }
    repaired = TRAILING_COMMA.replace(repaired) { it.groupValues[1] }
    return repaired
  }

  private fun parseRootJsonObject(rawResponse: String): JSONObject {
    val stripped = stripCodeFences(rawResponse)
    if (stripped.isEmpty()) {
      throw NutritionParseException("Empty response from model")
    }
    if (stripped.startsWith("[")) {
      throw NutritionParseException("Expected JSON object, got JSON array")
    }
    return parseRootJsonObjectFromStripped(stripped)
  }

  private fun parseRootJsonObjectFromStripped(stripped: String): JSONObject {
    val extracted = extractBalancedJsonObject(stripped)
    val repaired = repairJsonOutsideStrings(extracted)

    return try {
      JSONObject(repaired)
    } catch (e: JSONException) {
      throw NutritionParseException("Malformed JSON in model response", e)
    }
  }

  private fun hasAnyKey(obj: JSONObject, keys: Set<String>): Boolean {
    val iter = obj.keys()
    while (iter.hasNext()) {
      if (keys.contains(iter.next())) return true
    }
    return false
  }

  private fun firstPresentRaw(obj: JSONObject, vararg keys: String): Any? {
    for (key in keys) {
      if (obj.has(key)) {
        val value = obj.opt(key)
        if (value != null && value !== JSONObject.NULL) {
          return value
        }
      }
    }
    return null
  }

  private fun optNonNullString(obj: JSONObject, vararg keys: String): String =
    optNullableString(obj, *keys) ?: ""

  private fun optNullableString(obj: JSONObject, vararg keys: String): String? {
    val raw = firstPresentRaw(obj, *keys) ?: return null
    if (raw !is String) return null
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.equals("null", ignoreCase = true)) {
      return null
    }
    return trimmed
  }

  private fun optBoolean(obj: JSONObject, vararg keys: String): Boolean {
    val raw = firstPresentRaw(obj, *keys) ?: return false
    return when (raw) {
      is Boolean -> raw
      is String -> raw.trim().equals("true", ignoreCase = true)
      else -> false
    }
  }

  private fun normalizeUnitToken(rawUnit: String): String? =
    when (rawUnit.trim().lowercase()) {
      "mcg", "µg", "μg" -> "mcg"
      "mg" -> "mg"
      "g" -> "g"
      "kg" -> "kg"
      "kcal", "cal" -> "kcal"
      "kj" -> "kj"
      "ml" -> "ml"
      "cl" -> "cl"
      "dl" -> "dl"
      "l" -> "l"
      "oz" -> "oz"
      "cup", "cups" -> "cup"
      "tbsp" -> "tbsp"
      "tsp" -> "tsp"
      "piece", "pieces" -> "piece"
      "slice", "slices" -> "slice"
      "scoop", "scoops" -> "scoop"
      "iu" -> "iu"
      else -> null
    }

  private fun convertMass(value: Double, fromUnit: String, toUnit: String): Double? {
    val fromFactor = MASS_UNIT_TO_MG[fromUnit] ?: return null
    val toFactor = MASS_UNIT_TO_MG[toUnit] ?: return null
    val converted = value * (fromFactor / toFactor)
    if (!converted.isFinite()) return null
    return if (converted == 0.0) 0.0 else converted
  }

  private fun convertVolume(value: Double, fromUnit: String, toUnit: String): Double? {
    val fromFactor = VOLUME_UNIT_TO_ML[fromUnit] ?: return null
    val toFactor = VOLUME_UNIT_TO_ML[toUnit] ?: return null
    val converted = value * (fromFactor / toFactor)
    if (!converted.isFinite()) return null
    return if (converted == 0.0) 0.0 else converted
  }

  private fun parseServingSizeAndUnit(obj: JSONObject): Pair<Double?, String?> {
    val explicitUnit = optNullableString(obj, "serving_unit", "servingUnit")
    val quantity = parseQuantity(firstPresentRaw(obj, "serving_size", "servingSize"))
      ?: return Pair(null, explicitUnit)
    val attachedUnit = quantity.unit ?: return Pair(quantity.value, explicitUnit)
    if (!SERVING_UNITS.contains(attachedUnit)) {
      return Pair(null, explicitUnit)
    }
    if (explicitUnit == null) {
      return Pair(quantity.value, attachedUnit)
    }
    val targetUnit = normalizeUnitToken(explicitUnit) ?: explicitUnit.trim().lowercase()
    if (attachedUnit == targetUnit) {
      return Pair(quantity.value, explicitUnit)
    }
    val converted =
      convertMass(quantity.value, fromUnit = attachedUnit, toUnit = targetUnit)
        ?: convertVolume(quantity.value, fromUnit = attachedUnit, toUnit = targetUnit)
    return Pair(converted, explicitUnit)
  }

  private fun parseQuantity(raw: Any?): ParsedQuantity? {
    if (raw == null || raw === JSONObject.NULL) return null
    return when (raw) {
      is Boolean -> null
      is Number -> {
        val d = raw.toDouble()
        if (!d.isFinite()) null else ParsedQuantity(if (d == 0.0) 0.0 else d, null)
      }
      is String -> {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed.contains('%')) return null
        val match = NUMBER_AND_OPTIONAL_UNIT.matchEntire(trimmed) ?: return null
        val numberStr = match.groupValues[1]
        val rawUnit = match.groupValues[2]
        val parsed =
          when {
            THOUSANDS_COMMA_NUMBER.matches(numberStr) ->
              numberStr.replace(",", "").toDoubleOrNull()
            SIMPLE_NUMBER.matches(numberStr) ->
              numberStr.replace(",", ".").toDoubleOrNull()
            else -> null
          }
        if (parsed == null || !parsed.isFinite()) return null
        val normalizedUnit =
          if (rawUnit.isEmpty()) {
            null
          } else {
            normalizeUnitToken(rawUnit) ?: return null
          }
        ParsedQuantity(if (parsed == 0.0) 0.0 else parsed, normalizedUnit)
      }
      else -> null
    }
  }

  internal fun parseNumberValue(
    raw: Any?,
    expectedUnit: ExpectedUnit = ExpectedUnit.ANY
  ): Double? {
    val quantity = parseQuantity(raw) ?: return null
    val unit = quantity.unit ?: return quantity.value
    val converted =
      when (expectedUnit) {
        ExpectedUnit.ANY -> if (SERVING_UNITS.contains(unit)) quantity.value else null
        ExpectedUnit.KCAL -> if (unit == "kcal") quantity.value else null
        ExpectedUnit.GRAMS -> convertMass(quantity.value, fromUnit = unit, toUnit = "g")
        ExpectedUnit.MILLIGRAMS -> convertMass(quantity.value, fromUnit = unit, toUnit = "mg")
      }
    if (converted == null || !converted.isFinite()) return null
    return if (converted == 0.0) 0.0 else converted
  }

  private fun optFiniteDouble(
    obj: JSONObject,
    expectedUnit: ExpectedUnit,
    vararg keys: String
  ): Double? = parseNumberValue(firstPresentRaw(obj, *keys), expectedUnit)
}
