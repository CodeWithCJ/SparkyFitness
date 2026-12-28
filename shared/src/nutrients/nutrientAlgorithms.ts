// Nutrient Calculation Algorithm Types
// These enums define the available calculation algorithms for various nutrients

export enum FatBreakdownAlgorithm {
  AHA_GUIDELINES = 'AHA_GUIDELINES', // American Heart Association - Heart-healthy focus
  KETO_ADAPTED = 'KETO_ADAPTED', // Keto/Low-carb optimized fat distribution
  MEDITERRANEAN = 'MEDITERRANEAN', // Mediterranean diet pattern
}

export enum MineralCalculationAlgorithm {
  RDA_STANDARD = 'RDA_STANDARD', // USDA Recommended Dietary Allowance (age/sex-based)
  ATHLETIC_PERFORMANCE = 'ATHLETIC_PERFORMANCE', // Higher targets for athletes
  HEART_HEALTH = 'HEART_HEALTH', // Lower sodium, higher potassium
  DACH_REFERENCE = 'DACH_REFERENCE', // DGE/ÖGE reference values (age/sex-based)
  EFSA_DRV = 'EFSA_DRV', // EFSA Dietary Reference Values (age/sex-based)
}

export enum VitaminCalculationAlgorithm {
  RDA_STANDARD = 'RDA_STANDARD', // USDA RDA
  IMMUNE_SUPPORT = 'IMMUNE_SUPPORT', // Higher Vitamin C and A for immune function
  ANTIOXIDANT_FOCUS = 'ANTIOXIDANT_FOCUS', // Emphasis on antioxidant vitamins
  DACH_REFERENCE = 'DACH_REFERENCE', // DGE/ÖGE reference values (age/sex-based)
  EFSA_DRV = 'EFSA_DRV', // EFSA Dietary Reference Values (age/sex-based)
}

export enum SugarCalculationAlgorithm {
  WHO_GUIDELINES = 'WHO_GUIDELINES', // WHO recommendation: max 10% of calories
  LOW_CARB_KETO = 'LOW_CARB_KETO', // Strict low-carb: max 5% of calories
  BALANCED = 'BALANCED', // Moderate: max 15% of calories
}

// Algorithms for a user-tracked "Added Sugar" custom nutrient (a maximum-type
// goal), distinct from the Total Sugar target above.
export enum AddedSugarAlgorithm {
  WHO_IDEAL = 'WHO_IDEAL', // WHO conditional: <5% of calories
  WHO_MAXIMUM = 'WHO_MAXIMUM', // WHO strong recommendation: <10% of calories
  AHA_FIXED = 'AHA_FIXED', // AHA: 36g men / 25g women, not calorie-scaled
}

// Helper type for algorithm display names
export const FatBreakdownAlgorithmLabels: Record<
  FatBreakdownAlgorithm,
  string
> = {
  [FatBreakdownAlgorithm.AHA_GUIDELINES]: 'AHA Guidelines (Heart Health)',
  [FatBreakdownAlgorithm.KETO_ADAPTED]: 'Keto-Adapted',
  [FatBreakdownAlgorithm.MEDITERRANEAN]: 'Mediterranean Diet',
};

export const MineralCalculationAlgorithmLabels: Record<
  MineralCalculationAlgorithm,
  string
> = {
  [MineralCalculationAlgorithm.RDA_STANDARD]: 'RDA Standard (Age/Sex-Based)',
  [MineralCalculationAlgorithm.ATHLETIC_PERFORMANCE]: 'Athletic Performance',
  [MineralCalculationAlgorithm.HEART_HEALTH]: 'Heart Health (Low Sodium)',
  [MineralCalculationAlgorithm.DACH_REFERENCE]:
    'D-A-CH Reference Values (DGE/ÖGE)',
  [MineralCalculationAlgorithm.EFSA_DRV]: 'EFSA Dietary Reference Values',
};

export const VitaminCalculationAlgorithmLabels: Record<
  VitaminCalculationAlgorithm,
  string
> = {
  [VitaminCalculationAlgorithm.RDA_STANDARD]: 'RDA Standard',
  [VitaminCalculationAlgorithm.IMMUNE_SUPPORT]: 'Immune Support',
  [VitaminCalculationAlgorithm.ANTIOXIDANT_FOCUS]: 'Antioxidant Focus',
  [VitaminCalculationAlgorithm.DACH_REFERENCE]:
    'D-A-CH Reference Values (DGE/ÖGE)',
  [VitaminCalculationAlgorithm.EFSA_DRV]:
    'EFSA Dietary Reference Values (vitamin A as RE)',
};

export const SugarCalculationAlgorithmLabels: Record<
  SugarCalculationAlgorithm,
  string
> = {
  [SugarCalculationAlgorithm.WHO_GUIDELINES]: 'WHO Guidelines (10% max)',
  [SugarCalculationAlgorithm.LOW_CARB_KETO]: 'Low-Carb/Keto (5% max)',
  [SugarCalculationAlgorithm.BALANCED]: 'Balanced (15% max)',
};

export const AddedSugarAlgorithmLabels: Record<AddedSugarAlgorithm, string> = {
  [AddedSugarAlgorithm.WHO_IDEAL]: 'WHO Ideal (5% of calories)',
  [AddedSugarAlgorithm.WHO_MAXIMUM]: 'WHO Maximum (10% of calories)',
  [AddedSugarAlgorithm.AHA_FIXED]: 'AHA Fixed (36g men / 25g women)',
};
