Pod::Spec.new do |s|
  s.name = 'CrowbarReviewDiff'
  s.version = '0.1.0'
  s.summary = 'Unified diff viewer for Crowbar mobile'
  s.homepage = 'https://github.com/crowbaros/crowbar-mobile'
  s.license = 'MIT'
  s.author = 'CrowbarOS'
  s.platforms = { :ios => '26.0' }
  s.swift_version = '5.9'
  s.source = { git: 'https://github.com/crowbaros/crowbar-mobile.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
