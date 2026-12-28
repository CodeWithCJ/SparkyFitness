import {
  labelAlcoholGrams,
  labelCaffeineMg,
  labelWaterMl,
  nutritionLabelScanResultSchema,
} from '@workspace/shared';
import chatRepository from '../models/chatRepository.js';
import { log } from '../config/logging.js';
import {
  dispatchAiRequest,
  type DispatchErrorCategory,
  type ProviderConfig,
} from '../ai/providerDispatch.js';
import { resolveAiNetworkPolicy } from '../utils/outboundUrlPolicy.js';

const LABEL_SCAN_PROMPT =
  'Extract the nutrition facts from this food label image. ' +
  'Return a JSON object with these fields: ' +
  'name (string), brand (string), serving_size (number), ' +
  "serving_unit (string; the unit shown on the label for the serving size, e.g. 'g', 'ml', 'oz'; use 'ml' for liquids/beverages), " +
  'calories (number), protein (number in grams), carbs (number in grams), fat (number in grams), ' +
  'fiber (number in grams), saturated_fat (number in grams), trans_fat (number in grams), ' +
  'sodium (number in mg), sugars (number in grams), ' +
  'cholesterol (number in mg), potassium (number in mg), ' +
  'calcium (number in mg), iron (number in mg), vitamin_a (number in mcg), vitamin_c (number in mg), ' +
  'caffeine_mg (number in mg; only if printed for the serving), ' +
  "caffeine_mg_per_100ml (number in mg; only if caffeine is printed per 100 ml, e.g. 32 for 'High caffeine content (32 mg/100 ml)'; do not convert it), " +
  'water_ml (number in ml; only if a water amount is printed), ' +
  'alcohol_g (number in grams; only if grams of alcohol are printed), ' +
  "abv_percent (number; the alcohol by volume printed anywhere on the label, e.g. 5 for '5% vol' or 'ALC. 5% BY VOL'; do not convert it to grams). " +
  'All numeric fields should be absolute amounts (not percent daily value), as numbers not strings. ' +
  'serving_size should be a number. ' +
  'Use null for any field not visible on the label. ' +
  'Return only the JSON object, no other text.';

// 'no_ai_configured' is the only category this service mints itself; every
// dispatch failure passes its category through unchanged for the route's
// HTTP-status map.
export type LabelScanErrorCategory = DispatchErrorCategory | 'no_ai_configured';

export type ExtractNutritionFromLabelResult =
  | { success: true; nutrition: unknown }
  | { success: false; category: LabelScanErrorCategory; error: string };

// Labels print a drink's strength, its caffeine per 100 ml and no water at all,
// so the model reports what is printed and the serving's amounts are worked out here.
function withDrinkAmounts(nutrition: unknown): unknown {
  const reading = nutritionLabelScanResultSchema.safeParse(nutrition);
  if (!reading.success) return nutrition;
  const label = reading.data;
  const alcohol_g =
    label.abv_percent === null ? label.alcohol_g : labelAlcoholGrams(label);
  const worked = {
    abv_percent: label.abv_percent,
    alcohol_g,
    caffeine_mg_per_100ml: label.caffeine_mg_per_100ml,
    caffeine_mg: labelCaffeineMg(label),
    water_ml: labelWaterMl({ ...label, alcohol_g }),
  };
  const raw = nutrition as Record<string, unknown>;
  return {
    ...raw,
    ...Object.fromEntries(
      Object.entries(worked).filter(
        ([key, value]) => value !== null || key in raw
      )
    ),
  };
}

async function extractNutritionFromLabel(
  base64Image: string,
  mimeType: string,
  userId: string,
  actorIsAdmin = false
): Promise<ExtractNutritionFromLabelResult> {
  const setting = await chatRepository.getActiveVisionAiServiceSetting(userId);
  if (!setting) {
    return {
      success: false,
      category: 'no_ai_configured',
      error: 'No AI service configured',
    };
  }
  const aiService = await chatRepository.getAiServiceSettingForBackend(
    setting.id,
    userId
  );
  if (!aiService) {
    return {
      success: false,
      category: 'no_ai_configured',
      error: 'No AI service configured',
    };
  }

  // Dispatch reads everything from the decrypted backend detail. The helper
  // enforces the supported-provider, api-key, custom-url, and HEIC checks and
  // reports each as a category the route maps to an HTTP status.
  const provider: ProviderConfig = {
    service_type: aiService.service_type,
    request_timeout_seconds: aiService.request_timeout_seconds ?? undefined,
    api_key: aiService.api_key ?? undefined,
    model_name: aiService.model_name ?? undefined,
    custom_url: aiService.custom_url ?? undefined,
  };

  const result = await dispatchAiRequest({
    provider,
    networkPolicy: await resolveAiNetworkPolicy(aiService, actorIsAdmin),
    prompt: LABEL_SCAN_PROMPT,
    images: [{ base64: base64Image, mimeType }],
    parseJson: true,
  });

  if (!result.ok) {
    log(
      result.category === 'refused' || result.category === 'no_content'
        ? 'warn'
        : 'error',
      `Label scan: ${provider.service_type} failed for user ${userId} (${result.category}): ${result.detail}`
    );
    return { success: false, category: result.category, error: result.detail };
  }
  return { success: true, nutrition: withDrinkAmounts(result.json) };
}

export { extractNutritionFromLabel };
export default {
  extractNutritionFromLabel,
};
