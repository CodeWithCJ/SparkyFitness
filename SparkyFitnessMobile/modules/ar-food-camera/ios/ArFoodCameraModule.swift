import ExpoModulesCore
import ARKit

/// AR world tracking needs a real camera and a device with ARKit support.
/// The simulator reports no camera, so treat it as unsupported and let the
/// JavaScript side fall back to the standard camera view.
let arFoodCameraSupported: Bool = {
  #if targetEnvironment(simulator)
  return false
  #else
  if #available(iOS 13.0, *) {
    return ARWorldTrackingConfiguration.isSupported
  }
  return false
  #endif
}()

public class ArFoodCameraModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ArFoodCamera")

    Function("isSupported") { () -> Bool in
      return arFoodCameraSupported
    }

    // Grabs the latest AR frame from the mounted camera view. Runs on the main
    // queue because reading the session and measuring the plane must be
    // serialized with the view's own ARKit callbacks.
    AsyncFunction("capture") { () -> [String: Any?] in
      return try ArFoodCameraView.captureActiveView()
    }.runOnQueue(.main)

    View(ArFoodCameraView.self) {
      Events("onScaleStatus")
    }
  }
}
