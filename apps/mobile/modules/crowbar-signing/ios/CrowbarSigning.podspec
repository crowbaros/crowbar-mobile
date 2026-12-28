Pod::Spec.new do |s|
  s.name = 'CrowbarSigning'
  s.version = '0.1.0'
  s.summary = 'Proof of possession for paired Crowbar devices'
  s.homepage = 'https://github.com/crowbaros/crowbar-mobile'
  s.license = 'MIT'
  s.author = 'CrowbarOS'
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { git: 'https://github.com/crowbaros/crowbar-mobile.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
