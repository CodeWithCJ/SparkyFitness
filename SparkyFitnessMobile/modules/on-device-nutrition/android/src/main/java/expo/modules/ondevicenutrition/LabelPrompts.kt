package expo.modules.ondevicenutrition

/**
 * Concise prompts for Gemini Nano matching the iOS Foundation Models
 * extraction instructions and enforcing the exact JSON contract.
 */
internal object LabelPrompts {
  private const val MAX_PROMPT_OCR_CHARS = 4000

  private val INACTIVE_INGREDIENTS_HEADER =
    Regex("^\\s*(?:\\|\\s*)?(?:other\\s+|inactive\\s+)?ingredients\\s*:", RegexOption.IGNORE_CASE)
  private val SUPPLEMENT_FACTS_HEADER =
    Regex("^\\s*(?:\\|\\s*)?supplement\\s+facts\\b", RegexOption.IGNORE_CASE)

  /**
   * Drops inactive/other ingredients blocks before prompting Gemini Nano so the
   * model only extracts active Supplement Facts rows with amounts. If an
   * inactive block precedes a `Supplement Facts` header, resumes keeping lines
   * at `Supplement Facts`. The caller still returns the full original OCR text
   * to JS in `ocr_text`.
   */
  internal fun stripInactiveIngredients(ocrText: String): String {
    if (ocrText.isEmpty()) return ocrText
    val lines = ocrText.split('\n')
    val kept = mutableListOf<String>()
    var inInactiveBlock = false
    for (line in lines) {
      if (inInactiveBlock) {
        if (SUPPLEMENT_FACTS_HEADER.containsMatchIn(line)) {
          inInactiveBlock = false
          kept.add(line)
        }
      } else if (INACTIVE_INGREDIENTS_HEADER.containsMatchIn(line)) {
        inInactiveBlock = true
      } else {
        kept.add(line)
      }
    }
    if (!inInactiveBlock && kept.size == lines.size) {
      return ocrText
    }
    return kept.joinToString("\n").trimEnd()
  }

  fun nutritionPrompt(ocrText: String): String {
    val clippedOcr = clipOcr(ocrText)
    return """
You read nutrition facts labels. You are given the label's text, recognised line by line from the photo, and the photo itself. Copy numbers exactly as they appear in the text; use the photo only to tell which column or row a number belongs to. Prefer the PER SERVING column over %Daily Value and over per-100 columns unless only per-100 is printed. Never estimate or invent a value: use null when a field is not printed. Do not copy a %Daily Value as a weight.

Return ONLY a single valid JSON object with double-quoted keys, plain JSON numbers without unit suffixes (e.g. 60, 0, 0.2 — never 60mg, 0g, or "60mg"), null for unprinted fields (never N/A, none, or % values), no markdown code fences, no comments, and no trailing commas:
{
  "name": "",
  "brand": "",
  "serving_size": null,
  "serving_unit": null,
  "calories": null,
  "protein": null,
  "carbs": null,
  "fat": null,
  "fiber": null,
  "saturated_fat": null,
  "trans_fat": null,
  "sodium": null,
  "sugars": null,
  "cholesterol": null,
  "potassium": null,
  "calcium": null,
  "iron": null,
  "values_are_per_100": false
}
Units: calories in kcal; protein, carbs, fat, fiber, saturated_fat, trans_fat, sugars in grams; sodium, cholesterol, potassium, calcium, iron in milligrams. serving_size is number only; serving_unit is unit like g, ml, oz, cup, piece. values_are_per_100 is true only when the printed values are per 100 g/ml instead of per serving.

Label text:
$clippedOcr

Extract the nutrition facts from this label as JSON.
""".trim()
  }

  fun supplementPrompt(ocrText: String): String {
    val clippedOcr = clipOcr(stripInactiveIngredients(ocrText))
    return """
You read Supplement Facts panels. You are given the panel's text, recognised line by line from the photo, and the photo itself. Copy active nutrient names, amounts, and units exactly as they appear in the Supplement Facts table; use the photo only to tell which column a number belongs to. Use the Amount Per Serving column, never % Daily Value. Never copy inactive "Ingredients:" or "Other Ingredients:" lists. Never omit printed amounts and never estimate or invent values.

Return ONLY ONE compact single-line JSON object (NOT a bare array, no pretty-printing newlines, no markdown fences, no comments, no trailing commas) with double-quoted keys, a top-level "ingredients" key, and plain JSON numbers without unit suffixes. Exact wrapper shape:
{"name":null,"brand":null,"form":"tablet","serving":"One tablet","ingredients":[{"name":"Vitamin A","amount":900,"unit":"mcg"}]}
Rules:
- form: one of tablet, capsule, softgel, gummy, powder, liquid when printed, else null.
- serving: serving size as printed (e.g. "2 Capsules", "One tablet"), else null.
- ingredients: ONLY active rows from the Supplement Facts table that have a printed numeric amount and unit, in the order printed. Exclude inactive/other ingredients and exclude rows that only show % Daily Value.
- amount: plain JSON number only (e.g. 500, 1.32 — never %DV and never with unit suffix).
- unit: printed unit beside the amount (mg, mcg, g, IU, or kcal).

Supplement Facts text:
$clippedOcr

Extract the Supplement Facts table as compact single-line JSON.
""".trim()
  }

  private fun clipOcr(ocrText: String): String =
    if (ocrText.length <= MAX_PROMPT_OCR_CHARS) ocrText
    else ocrText.substring(0, MAX_PROMPT_OCR_CHARS)
}
