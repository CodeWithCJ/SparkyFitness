package expo.modules.ondevicenutrition

import kotlin.math.abs

/**
 * Axis-aligned bounding box for a single recognised OCR line.
 */
internal data class OcrLineBox(
  val text: String,
  val left: Int,
  val top: Int,
  val right: Int,
  val bottom: Int
) {
  val width: Int
    get() = (right - left).coerceAtLeast(1)

  val height: Int
    get() = (bottom - top).coerceAtLeast(1)

  val centerY: Float
    get() = (top + bottom) / 2f
}

/**
 * Reconstructs visual table rows from ML Kit OCR line boxes.
 *
 * ML Kit Text Recognition groups multi-column tables into separate column
 * blocks, whereas the JS grounding checks require a nutrient or ingredient name
 * and its printed numbers to appear on the same newline-delimited row.
 */
internal object OcrLayoutFormatter {
  // Matches numeric tokens containing at least one digit and at least one O/o
  // (e.g. "6Omg", "1OOmg", "O.5g", "12O", "1O%", "1,2OOmg") when not embedded
  // inside surrounding letters (preserving "H2O", "CO2", etc.).
  private val MIXED_DIGIT_ZERO_TOKEN =
    Regex(
      "(?<![A-Za-z0-9])([0-9Oo]+(?:[.,][0-9Oo]+)*)(?=(?:(?i:mg|mcg|µg|μg|g|kg|ml|l|kcal|cal|kj|iu|oz)|%)?(?![A-Za-z0-9]))"
    )

  // Matches an uppercase "O" misread for zero directly before a nutrition unit
  // (e.g. "Og", "Omcg", "Omg", "O%", "O mg"), leaving words ("Total",
  // "Sodium", "Organic", "oz", "Log") and lowercase "og" untouched.
  private val UNIT_ZERO_TOKEN =
    Regex(
      "(?<![A-Za-z0-9])O(\\s?(?:(?i:mg|mcg|µg|μg|g|kg|ml|kcal|cal|kj|iu|oz)|%))(?![A-Za-z0-9])"
    )

  // ML Kit often misreads "mcg" as "mog" on dense Supplement Facts tables
  // (e.g. "150 mog" -> "150 mcg"). Strictly require a preceding digit so words
  // like "smog" or "Mogul" are never modified.
  private val OCR_MOG_UNIT = Regex("(?<=\\d)(\\s*)(?i:mog)(?![A-Za-z0-9])")

  private val DV_PREFIX = Regex("^dv(?:[^A-Za-z]|$)", RegexOption.IGNORE_CASE)
  private val COMPOSITION_PREFIX = Regex("^(?:as|from|of)(?:[^A-Za-z]|$)", RegexOption.IGNORE_CASE)
  private val PERCENT_OR_DV_SUFFIX = Regex("%(?:\\s+dv)?$", RegexOption.IGNORE_CASE)

  internal fun shouldInsertColumnSeparator(
    prevRowText: String,
    prev: OcrLineBox,
    next: OcrLineBox
  ): Boolean {
    if (!PERCENT_OR_DV_SUFFIX.containsMatchIn(prevRowText)) return false
    if (prevRowText.count { it == '(' } > prevRowText.count { it == ')' }) return false
    val firstChar = next.text.firstOrNull() ?: return false
    if (!firstChar.isLetter()) return false
    if (DV_PREFIX.containsMatchIn(next.text)) return false
    if (COMPOSITION_PREFIX.containsMatchIn(next.text)) return false
    val gap = next.left - prev.right
    val minHeight = minOf(prev.height, next.height)
    return gap >= maxOf(minHeight * 0.5f, 1f)
  }

  internal fun normalizeOcrUnits(text: String): String {
    if (text.isEmpty() || !text.contains("mog", ignoreCase = true)) {
      return text
    }
    return OCR_MOG_UNIT.replace(text) { match ->
      "${match.groupValues[1]}mcg"
    }
  }

  internal fun normalizeOcrZeros(text: String): String {
    if (text.isEmpty() || (!text.contains('O') && !text.contains('o'))) {
      return text
    }
    val afterMixed =
      MIXED_DIGIT_ZERO_TOKEN.replace(text) { match ->
        val token = match.groupValues[1]
        if (token.any { it in '0'..'9' } && token.any { it == 'O' || it == 'o' }) {
          token.replace('O', '0').replace('o', '0')
        } else {
          match.value
        }
      }
    return UNIT_ZERO_TOKEN.replace(afterMixed) { match ->
      "0${match.groupValues[1]}"
    }
  }

  private class RowCluster(first: OcrLineBox) {
    val boxes = mutableListOf(first)
    var sumCenterY: Float = first.centerY
    var sumHeight: Float = first.height.toFloat()
    var minTop: Int = first.top
    var minLeft: Int = first.left

    val meanCenterY: Float
      get() = sumCenterY / boxes.size

    val avgHeight: Float
      get() = sumHeight / boxes.size

    fun add(box: OcrLineBox) {
      boxes.add(box)
      sumCenterY += box.centerY
      sumHeight += box.height
      if (box.top < minTop) minTop = box.top
      if (box.left < minLeft) minLeft = box.left
    }

    fun matches(candidate: OcrLineBox): Boolean {
      for (existing in boxes) {
        val hOverlap = minOf(existing.right, candidate.right) - maxOf(existing.left, candidate.left)
        val minWidth = minOf(existing.width, candidate.width)
        val boxVOverlap =
          minOf(existing.bottom, candidate.bottom) - maxOf(existing.top, candidate.top)
        val boxMinHeight = minOf(existing.height, candidate.height)
        // Vertically stacked lines in the same column overlap horizontally but
        // not vertically; keep them on separate rows even under slight skew.
        if (hOverlap > minWidth * 0.5f && boxVOverlap < boxMinHeight * 0.5f) {
          return false
        }
      }

      val cHeight = avgHeight
      val cCenterY = meanCenterY
      val cTop = cCenterY - cHeight / 2f
      val cBottom = cCenterY + cHeight / 2f

      val vOverlap = minOf(cBottom, candidate.bottom.toFloat()) - maxOf(cTop, candidate.top.toFloat())
      val minH = minOf(cHeight, candidate.height.toFloat())
      val avgH = (cHeight + candidate.height) / 2f
      val maxH = maxOf(cHeight, candidate.height.toFloat())
      val centerDiff = abs(candidate.centerY - cCenterY)

      // Standard row match: overlapping vertical spans and close centers
      // (tolerates moderate camera tilt across wide tables).
      if (vOverlap >= minH * 0.35f && centerDiff <= avgH * 0.55f) {
        return true
      }

      // Large-font value paired with smaller label (e.g. "Calories" beside a
      // tall bold "230"): smaller box sits mostly inside the taller span.
      return vOverlap >= minH * 0.75f && centerDiff <= maxH * 0.45f
    }
  }

  fun format(lines: List<OcrLineBox>): String {
    val cleaned =
      lines.mapNotNull { box ->
        val normalizedText = box.text.replace(Regex("\\s+"), " ").trim()
        if (normalizedText.isEmpty()) null else box.copy(text = normalizedText)
      }
    if (cleaned.isEmpty()) return ""

    val sorted =
      cleaned.sortedWith(
        compareBy<OcrLineBox> { it.centerY }.thenBy { it.left }.thenBy { it.top }
      )

    val clusters = mutableListOf<RowCluster>()
    for (box in sorted) {
      var bestCluster: RowCluster? = null
      var bestDistance = Float.MAX_VALUE
      for (cluster in clusters) {
        if (cluster.matches(box)) {
          val dist = abs(box.centerY - cluster.meanCenterY)
          if (dist < bestDistance) {
            bestDistance = dist
            bestCluster = cluster
          }
        }
      }
      if (bestCluster != null) {
        bestCluster.add(box)
      } else {
        clusters.add(RowCluster(box))
      }
    }

    clusters.sortWith(
      compareBy<RowCluster> { it.meanCenterY }.thenBy { it.minTop }.thenBy { it.minLeft }
    )

    return clusters.joinToString("\n") { cluster ->
      val ordered = cluster.boxes.sortedWith(compareBy<OcrLineBox> { it.left }.thenBy { it.top })
      val rowBuilder = StringBuilder()
      for (i in ordered.indices) {
        if (i > 0) {
          val sep =
            if (shouldInsertColumnSeparator(rowBuilder.toString(), ordered[i - 1], ordered[i])) {
              " | "
            } else {
              " "
            }
          rowBuilder.append(sep)
        }
        rowBuilder.append(ordered[i].text)
      }
      normalizeOcrUnits(normalizeOcrZeros(rowBuilder.toString()))
    }
  }
}
