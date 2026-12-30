import type { ExpoConfig } from "expo/config";

const dev = process.env.APP_VARIANT !== "production";
const personal = process.env.PERSONAL_TEAM === "1";
const suffix = dev ? ".dev" : "";
const identifier = process.env.BUNDLE_ID ?? "org.crowbaros.crowbar";
const config: ExpoConfig = {
  name: dev ? "Crowbar Dev" : "Crowbar",
  slug: "crowbar",
  icon: "./assets/icon.png",
  version: "0.1.0",
  scheme: dev ? "crowbar-dev" : "crowbar",
  ...(dev && process.env.EXPO_PUBLIC_CROWBAR_PREVIEW === "1"
    ? { extra: { crowbarPreview: true } }
    : {}),
  userInterfaceStyle: "automatic",
  ios: {
    supportsTablet: true,
    deploymentTarget: "26.0",
    bundleIdentifier: identifier + suffix + (personal ? ".personal" : ""),
    appleTeamId: personal ? process.env.PERSONAL_TEAM_ID : process.env.APPLE_TEAM_ID,
    infoPlist: {
      NSCameraUsageDescription:
        "Scan a pairing code from your CrowbarOS machine, or take a photo to send to your Agent.",
      NSPhotoLibraryAddUsageDescription: "Save an image from a thread to your photos.",
    },
  },
  android: { package: identifier + suffix },
  plugins: [
    ["expo-camera", { microphonePermission: false, recordAudioAndroid: false }],
    [
      "expo-build-properties",
      {
        ios: { networkInspector: false },
        android: { networkInspector: false },
      },
    ],
    "expo-secure-store",
    "expo-sqlite",
    ...(dev ? ["expo-dev-client"] : []),
  ],
  experiments: {
    reactCompiler: true,
  },
};

export default config;
