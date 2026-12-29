#!/usr/bin/env bash
set -euo pipefail

host=${CROWBAR_IOS_HOST-$(git config --get crowbar.iosHost || true)}
device=${CROWBAR_IOS_DEVICE-$(git config --get crowbar.iosDevice || true)}
if (( $# == 0 )) && [[ -n "$device" ]]; then set -- "$device"; fi
if (( $# == 0 )); then
  echo "Pass one or more simulator names or set git config crowbar.iosDevice." >&2
  exit 2
fi
if [[ -z "$host" && $(uname -s) != Darwin ]]; then
  echo "Set git config crowbar.iosHost to the SSH alias of a Mac with Xcode." >&2
  exit 2
fi
printf -v devices '%q ' "$@"
build=$(cat <<'BUILD'
set -eu
umask 077
workspace=$(mktemp -d "${TMPDIR:-/tmp}/crowbar-simulator.XXXXXXXX")
trap 'rm -rf "$workspace"' EXIT
cd "$workspace"
tar -xf -
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
export APP_VARIANT=development EXPO_NO_TELEMETRY=1 RCT_NO_LAUNCH_PACKAGER=1
unset APPLE_TEAM_ID PERSONAL_TEAM PERSONAL_TEAM_ID BUNDLE_ID
stage() {
  echo "$1…"
  shift
  log="$workspace/build.log"
  if ! "$@" >"$log" 2>&1; then
    grep -i 'error:' "$log" | head -20 >&2
    tail -50 "$log" >&2
    exit 1
  fi
}
stage "Installing dependencies" pnpm install --frozen-lockfile
cd apps/mobile
stage "Generating the Xcode project" pnpm exec expo prebuild --platform ios --no-install
cd ios
stage "Installing CocoaPods" pod install
stage "Building Crowbar Dev" xcodebuild -quiet -workspace CrowbarDev.xcworkspace -scheme CrowbarDev \
  -configuration Debug -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$workspace/DerivedData" -sdk iphonesimulator \
  ONLY_ACTIVE_ARCH=YES ARCHS="$(uname -m)" ENABLE_USER_SCRIPT_SANDBOXING=NO build
app="$workspace/DerivedData/Build/Products/Debug-iphonesimulator/CrowbarDev.app"
for device do
  xcrun simctl bootstatus "$device" -b >/dev/null
  xcrun simctl install "$device" "$app"
  echo "Installed Crowbar Dev on $device."
done
BUILD
)
run_build() {
  if [[ -n "$host" ]]; then
    ssh -T -o BatchMode=yes -o ConnectTimeout=10 -- "$host" "set -- $devices; $build"
  else
    bash -c "$build" bash "$@"
  fi
}
git ls-files --cached --others --exclude-standard -z -- \
  pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.json patches \
  apps/mobile/{assets,modules,src,index.ts,app.config.ts,package.json,tsconfig.json} \
  packages/{client-runtime,contracts}/{package.json,src} |
  while IFS= read -r -d '' file; do
    if [[ -f $file ]]; then printf '%s\0' "$file"; fi
  done | tar -cf - --null -T - | run_build "$@"
