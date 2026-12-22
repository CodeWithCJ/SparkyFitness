package expo.modules.playservices

import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Reports whether Google Play Services is available on this phone.
 *
 * Phones without it (for example GrapheneOS) have no fused location provider,
 * so location requests use Android's own LocationManager through
 * `expo-location/next` instead of the legacy `expo-location` API.
 */
class PlayServicesModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PlayServices")

    Function("isGooglePlayServicesAvailable") {
      val context = appContext.reactContext
      if (context == null) {
        false
      } else {
        try {
          GoogleApiAvailability.getInstance()
            .isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
        } catch (_: Throwable) {
          false
        }
      }
    }
  }
}
