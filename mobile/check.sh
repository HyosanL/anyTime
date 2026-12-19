#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
case "${1:-}" in
  android)
    cd android
    ../gradlew -PinspectOnly=true testDebugUnitTest assembleDebug bundleRelease
    unzip -Z1 build/outputs/apk/debug/*.apk > "$tmp/debug"
    unzip -Z1 build/outputs/bundle/release/*.aab > "$tmp/release"
    grep -Fx assets/today.json "$tmp/debug"
    if grep -F today.json "$tmp/release"; then exit 1; fi
    ;;
  ios)
    cd ios
    swiftc Sources/Today.swift Tests/main.swift -o "$tmp/testToday"
    "$tmp/testToday"
    xcodegen generate
    for config in Debug Release; do
      xcodebuild -quiet -project AnyTime.xcodeproj -scheme AnyTime -configuration "$config" -destination 'generic/platform=iOS' -derivedDataPath "$tmp/build" CODE_SIGNING_ALLOWED=NO ANYTIME_INSPECT_ONLY=YES NODE_BINARY="$(command -v node)" build
    done
    cd "$tmp/build/Build/Products"
    test -f Debug-iphoneos/AnyTime.app/today.json
    test -d Release-iphoneos/AnyTime.app/PlugIns/ScheduleWidget.appex
    test ! -e Release-iphoneos/AnyTime.app/today.json
    ;;
  *) echo 'bash mobile/check.sh android|ios'; exit 2 ;;
esac
