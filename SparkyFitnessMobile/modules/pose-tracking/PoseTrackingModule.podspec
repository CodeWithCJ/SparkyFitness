Pod::Spec.new do |s|
  s.name           = 'PoseTrackingModule'
  s.version        = '1.0.0'
  s.summary        = 'Finds body points on the device for rep counting.'
  s.author         = 'SparkyFitness'
  s.homepage       = 'https://github.com/CodeWithCJ/SparkyFitness'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.license        = 'MIT'

  s.dependency 'ExpoModulesCore'
  s.dependency 'MediaPipeTasksVision', '1.0.1'
  s.frameworks = 'AVFoundation', 'CoreImage'

  s.source_files = 'ios/**/*.{h,m,mm,swift,hpp,cpp}'
  s.resource_bundles = { 'PoseTrackingAssets' => ['assets/pose_landmarker_full.task'] }
end
