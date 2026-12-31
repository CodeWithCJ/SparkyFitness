package expo.modules.touchsettings

import android.view.ViewConfiguration
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class TouchSettingsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TouchSettings")

    Function("getLongPressTimeout") {
      ViewConfiguration.getLongPressTimeout()
    }
  }
}
