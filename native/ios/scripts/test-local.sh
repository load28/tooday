#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
derived="${TMPDIR:-/tmp}/tooday-ios-test"
device_name="TooDay Local Test"
bundle_id="com.example.tooday"
platform="$(xcode-select -p)/Platforms/iPhoneSimulator.platform/Developer"

xcodebuild build-for-testing \
  -project "$root/TooDay.xcodeproj" -scheme TooDay \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$derived" CODE_SIGN_IDENTITY=- -quiet

udid="$(xcrun simctl list devices | grep -F "$device_name (" | grep -oE '[0-9A-F-]{36}' | head -1 || true)"
if [ -z "$udid" ]; then
  udid="$(xcrun simctl create "$device_name" "iPhone 17 Pro")"
fi
xcrun simctl bootstatus "$udid" -b >/dev/null

app="$derived/Build/Products/Debug-iphonesimulator/TooDay.app"
xcrun simctl install "$udid" "$app"
installed="$(xcrun simctl get_app_container "$udid" "$bundle_id" app)"

log="$(mktemp)"
SIMCTL_CHILD_DYLD_INSERT_LIBRARIES="$platform/usr/lib/libXCTestBundleInject.dylib" \
SIMCTL_CHILD_DYLD_FRAMEWORK_PATH="$platform/Library/Frameworks" \
SIMCTL_CHILD_DYLD_LIBRARY_PATH="$platform/usr/lib" \
SIMCTL_CHILD_XCTestBundlePath="$installed/PlugIns/TooDayTests.xctest" \
SIMCTL_CHILD_LLVM_PROFILE_FILE=/dev/null \
  xcrun simctl launch --console-pty --terminate-running-process "$udid" "$bundle_id" | tee "$log"

grep -q '✔ Test run with .* passed' "$log"
