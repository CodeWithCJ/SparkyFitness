Pod::Spec.new do |s|
  s.name           = 'ArFoodCameraModule'
  s.version        = '1.0.0'
  s.summary        = 'Measures table-plane scale with ARKit for food photo estimates.'
  s.author         = 'SparkyFitness'
  s.homepage       = 'https://github.com/CodeWithCJ/SparkyFitness'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.license        = 'MIT'

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'ARKit', 'SceneKit', 'AVFoundation', 'CoreImage'

  s.source_files = '**/*.{h,m,mm,swift,hpp,cpp}'
end
