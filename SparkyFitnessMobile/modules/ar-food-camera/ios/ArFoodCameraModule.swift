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

    // Takes and measures a photo with the mounted camera view. Runs on the main
    // queue because reading the session and measuring the plane must be
    // serialized with the view's own ARKit callbacks.
    AsyncFunction("capture") { (promise: Promise) in
      ArFoodCameraView.captureActiveView { result in
        switch result {
        case .success(let photo):
          promise.resolve(photo)
        case .failure(let error):
          promise.reject("ERR_AR_CAPTURE", String(describing: error))
        }
      }
    }.runOnQueue(.main)

    View(ArFoodCameraView.self) {
      Events("onScaleStatus")
    }
  }
}
