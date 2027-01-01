import WidgetKit
import SwiftUI

@main
struct exportWidgets: WidgetBundle {
    var body: some Widget {
        widget()
        macroWidget()
        waterWidget()
        fastingWidget()
        medicationWidget()
        bowelWidget()
        if #available(iOS 18.0, *) {
            LogWaterControl()
            RemoveWaterControl()
            CaloriesLeftControl()
            StartFastControl()
            EndFastControl()
            ScanFoodControl()
            SearchFoodControl()
        }
    }
}
