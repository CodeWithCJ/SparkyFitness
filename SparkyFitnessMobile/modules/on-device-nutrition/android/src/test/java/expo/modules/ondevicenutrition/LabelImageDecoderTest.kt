package expo.modules.ondevicenutrition

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LabelImageDecoderTest {
  @Test
  fun ocrDimensionsPreservePrepared1600pxPhotosWithoutDownscaling() {
    val tallNarrow = LabelImageDecoder.computeOcrDimensions(816, 1600)
    assertEquals(816, tallNarrow.width)
    assertEquals(1600, tallNarrow.height)
    assertEquals(1, tallNarrow.inSampleSize)

    val landscape = LabelImageDecoder.computeOcrDimensions(1600, 1200)
    assertEquals(1600, landscape.width)
    assertEquals(1200, landscape.height)
    assertEquals(1, landscape.inSampleSize)
  }

  @Test
  fun ocrDimensionsCapOversizedPhotosAtOomCeiling() {
    val oversized = LabelImageDecoder.computeOcrDimensions(4096, 3072)
    assertEquals(2048, oversized.width)
    assertEquals(1536, oversized.height)
    assertEquals(2, oversized.inSampleSize)
    assertTrue(maxOf(oversized.width, oversized.height) <= LabelImageDecoder.MAX_OCR_SIDE)
  }

  @Test
  fun modelDimensionsDownscaleLandscapeAndPortraitPhotosWithinBounds() {
    val landscape = LabelImageDecoder.computeModelDimensions(4000, 3000)
    assertEquals(1024, landscape.width)
    assertEquals(768, landscape.height)
    assertEquals(2, landscape.inSampleSize)

    val portrait = LabelImageDecoder.computeModelDimensions(3000, 4000)
    assertEquals(768, portrait.width)
    assertEquals(1024, portrait.height)
    assertEquals(2, portrait.inSampleSize)
  }

  @Test
  fun modelDimensionsRespectBothLongAndShortSideConstraints() {
    val square = LabelImageDecoder.computeModelDimensions(2000, 2000)
    assertEquals(768, square.width)
    assertEquals(768, square.height)
    assertTrue(maxOf(square.width, square.height) <= LabelImageDecoder.MAX_MODEL_LONG_SIDE)
    assertTrue(minOf(square.width, square.height) <= LabelImageDecoder.MAX_MODEL_SHORT_SIDE)

    val wide = LabelImageDecoder.computeModelDimensions(2048, 512)
    assertEquals(1024, wide.width)
    assertEquals(256, wide.height)
    assertEquals(2, wide.inSampleSize)
  }

  @Test
  fun modelDimensionsKeepSmallImagesUnscaled() {
    val dims = LabelImageDecoder.computeModelDimensions(800, 600)
    assertEquals(800, dims.width)
    assertEquals(600, dims.height)
    assertEquals(1, dims.inSampleSize)
  }

  @Test
  fun stripsOptionalDataUriPrefix() {
    assertEquals(
      "iVBORw0KGgo=",
      LabelImageDecoder.stripDataUriPrefix("  data:image/jpeg;base64,iVBORw0KGgo=  ")
    )
    assertEquals("iVBORw0KGgo=", LabelImageDecoder.stripDataUriPrefix("iVBORw0KGgo="))
  }
}
