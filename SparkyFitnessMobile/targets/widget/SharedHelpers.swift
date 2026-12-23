import Foundation

let snapshotDateFormatter: DateFormatter = {
    let formatter = DateFormatter()
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "yyyy-MM-dd"
    return formatter
}()

func todayDateString() -> String {
    snapshotDateFormatter.string(from: Date())
}

func isToday(_ dateString: String?) -> Bool {
    guard let dateString else { return false }
    return dateString == todayDateString()
}

func appGroupIdentifier() -> String? {
    if let appGroup = Bundle.main.object(forInfoDictionaryKey: "APP_GROUP_IDENTIFIER") as? String {
        return appGroup
    }

    guard let bundleIdentifier = Bundle.main.bundleIdentifier else {
        return nil
    }

    if bundleIdentifier.hasSuffix(".widget") {
        return "group.\(bundleIdentifier.dropLast(".widget".count))"
    }
    return "group.\(bundleIdentifier)"
}

/// Locale used for number formatting and localized-string lookups. iOS owns
/// the per-app language (final PR3), so WidgetKit always resolves from its
/// native locale — there is no persisted widget-only override.
func widgetLocale() -> Locale {
    return .current
}

/// Resolves a widget string key against the localized resources. Never
/// intentionally displays a raw key:
///
///   1. the extension's native/current bundle (iOS per-app language);
///   2. the English widget bundle;
///   3. a stable readable fallback map for the known key set.
func localizedWidgetString(_ key: String) -> String {
    let bundles: [Bundle?] = [
        Bundle.main,
        Bundle.main.path(forResource: "en", ofType: "lproj").flatMap { Bundle(path: $0) },
    ]

    for bundle in bundles {
        guard let bundle else { continue }
        let value = bundle.localizedString(forKey: key, value: nil, table: nil)
        if !value.isEmpty && value != key {
            return value
        }
    }
    return fallbackWidgetString(key)
}

/// The energy unit the phone sends with a calorie or macro snapshot. A
/// snapshot written by an older app has none, and its numbers are kcal.
/// Snapshot numbers are always kcal; views convert them for display.
enum WidgetEnergyUnit {
    case kcal
    case kJ

    init(_ raw: String?) {
        self = raw == "kJ" ? .kJ : .kcal
    }

    /// A value stored in kcal, in this unit.
    func fromKcal(_ kcal: Double) -> Double {
        self == .kJ ? kcal * 4.184 : kcal
    }
}

func energyUnitLabel(_ unit: WidgetEnergyUnit) -> String {
    unit == .kJ ? localizedWidgetString("widget.kj") : localizedWidgetString("widget.kcal")
}

func energyLeftLabel(_ unit: WidgetEnergyUnit) -> String {
    unit == .kJ ? localizedWidgetString("widget.kj_left") : localizedWidgetString("widget.kcal_left")
}

/// Format with one `%@` for the number, for VoiceOver.
func energyA11yFormat(_ unit: WidgetEnergyUnit) -> String {
    unit == .kJ ? localizedWidgetString("widget.a11y.kj") : localizedWidgetString("widget.a11y.kcal")
}

/// Format with one `%@` for the number left, for VoiceOver.
func energyLeftA11yFormat(_ unit: WidgetEnergyUnit) -> String {
    unit == .kJ
        ? localizedWidgetString("widget.a11y.kj_left")
        : localizedWidgetString("widget.a11y.kcal_left")
}

/// Stable readable English fallback for the small known widget key set, used
/// only when every localization bundle is missing the key.
private func fallbackWidgetString(_ key: String) -> String {
    switch key {
    case "widget.calorie.name": return "Calories"
    case "widget.calorie.description": return "Today's calorie intake at a glance."
    case "widget.macro.name": return "Macros"
    case "widget.macro.description": return "Today's protein, carbs, and fat at a glance."
    case "widget.kcal_left": return "kcal left"
    case "widget.kcal": return "kcal"
    case "widget.kj_left": return "kJ left"
    case "widget.kj": return "kJ"
    case "widget.food": return "Food"
    case "widget.burned": return "Burned"
    case "widget.goal": return "Goal"
    case "widget.protein": return "Protein"
    case "widget.carbs": return "Carbs"
    case "widget.fat": return "Fat"
    case "widget.grams": return "%@ g"
    case "widget.a11y.kcal_left": return "%@ kcal left"
    case "widget.a11y.kcal": return "%@ kcal"
    case "widget.a11y.kj_left": return "%@ kJ left"
    case "widget.a11y.kj": return "%@ kJ"
    case "widget.control.log_water.name": return "Log water"
    case "widget.water.name": return "Water"
    case "widget.water.description": return "Today's water intake, with a button to log a drink."
    case "widget.water.title": return "Water"
    case "widget.water.add": return "Log a drink"
    case "widget.water.remove": return "Remove a drink"
    case "widget.fasting.name": return "Fasting"
    case "widget.fasting.description": return "Your fast with a live timer, and a button to start or end it."
    case "widget.fasting.title": return "Fasting"
    case "widget.fasting.start": return "Start fast"
    case "widget.fasting.end": return "End fast"
    case "widget.fasting.auto": return "Auto"
    case "widget.fasting.not_fasting": return "Not fasting"
    case "widget.fasting.eating_window": return "Eating window"
    case "widget.fasting.goal_at": return "Goal at %@"
    case "widget.fasting.starts_at": return "Fast starts at %@"
    case "widget.fasting.goal_reached": return "Goal reached · %@h"
    case "widget.fasting.stage.anabolic": return "Anabolic"
    case "widget.fasting.stage.catabolic": return "Catabolic"
    case "widget.fasting.stage.fat_burning": return "Fat burning"
    case "widget.fasting.stage.ketosis": return "Ketosis"
    case "widget.fasting.stage.deep_ketosis": return "Deep ketosis"
    case "widget.medication.name": return "Medications"
    case "widget.medication.description": return "Today's doses, with a button to mark each one taken."
    case "widget.medication.title": return "Medications"
    case "widget.medication.taken": return "Taken"
    case "widget.medication.dose": return "Scheduled dose"
    case "widget.medication.none": return "No doses today"
    case "widget.medication.done": return "All doses logged"
    case "widget.medication.due": return "Doses due: %@"
    case "widget.medication.status.sign_in": return "Open SparkyFitness and sign in"
    case "widget.medication.status.expired": return "Login expired. Open SparkyFitness"
    case "widget.medication.status.unreachable": return "Not logged yet. Open SparkyFitness"
    case "widget.medication.status.failed": return "Not logged. Open SparkyFitness"
    case "widget.tracker.off": return "Turned off"
    case "widget.tracker.open_app": return "Open SparkyFitness"
    case "widget.search_food": return "Search food"
    case "widget.scan_barcode": return "Scan barcode"
    default: return key
    }
}

/// Locale-aware integer formatter that keeps existing business rounding and
/// never hardcodes an English locale or manual separators.
private func widgetNumberFormatter() -> NumberFormatter {
    let formatter = NumberFormatter()
    formatter.numberStyle = .decimal
    formatter.locale = widgetLocale()
    formatter.maximumFractionDigits = 0
    return formatter
}

/// Formats a calorie/macro value using the widget locale, preserving the
/// existing `rounded()` business rounding.
func localizedNumberString(_ value: Double) -> String {
    widgetNumberFormatter().string(from: NSNumber(value: value.rounded())) ?? "0"
}
