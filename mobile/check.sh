#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
node verify.mjs
node --test release.test.mjs privacy.test.mjs local.test.mjs
tmp=$(mktemp -d)
case "${1:-}" in
  android)
    cd android
    ../gradlew --no-daemon -Pandroid.builder.sdkDownload=false -PinspectOnly=true testDebugUnitTest testReleaseUnitTest assembleDebug bundleRelease
    files=(build/outputs/apk/debug/*-unsigned.apk)
    [[ ${#files[@]} == 1 && -f "${files[0]}" ]]
    apk=${files[0]}
    unzip -Z1 "$apk" > "$tmp/debug"
    unzip -Z1 build/outputs/bundle/release/*.aab > "$tmp/release"
    if grep -Ei '^META-INF/.*\.(RSA|DSA|EC)$' "$tmp/debug" "$tmp/release"; then exit 1; fi
    grep -Fx assets/today.json "$tmp/debug"
    if grep -F today.json "$tmp/release"; then exit 1; fi
    unzip -p build/outputs/bundle/release/*.aab 'base/dex/*.dex' > "$tmp/member.dex"
    if LC_ALL=C grep -aFq '/api/solo-diagnostics' "$tmp/member.dex"; then exit 1; fi
    ;;
  ios)
    cd ios
    bash check-toolchain.sh
    swiftc Sources/Today.swift Sources/Haptics.swift Tests/main.swift -o "$tmp/testToday"
    "$tmp/testToday"
    swiftc -parse-as-library Sources/Today.swift Sources/ExistingReads.swift Sources/CampusCatalog.swift Tests/ExistingChecks.swift -o "$tmp/testExisting"
    "$tmp/testExisting"
    swiftc -D ANYTIME_SOLO Solo/Summary.swift SoloTests/main.swift -o "$tmp/testSummary"
    "$tmp/testSummary"
    xcodegen generate
    for config in Debug Release; do
      xcodebuild -quiet -project AnyTime.xcodeproj -scheme AnyTime -configuration "$config" -destination 'generic/platform=iOS' -derivedDataPath "$tmp/build" CODE_SIGNING_ALLOWED=NO ANYTIME_INSPECT_ONLY=YES NODE_BINARY="$(command -v node)" build
    done
    bash launch-check.sh "$tmp/build"
    cd "$tmp/build/Build/Products"
    for config in Debug Release; do
      app="$config-iphoneos/AnyTime.app"
      test -x "$app/AnyTime"
      plutil -lint "$app/PrivacyInfo.xcprivacy"
      /usr/libexec/PlistBuddy -c 'Print :UIApplicationSceneManifest' "$app/Info.plist" >/dev/null
      if LC_ALL=C grep -aFq '/api/solo-diagnostics' "$app/AnyTime"; then exit 1; fi
      test -x "$app/PlugIns/ScheduleWidget.appex/ScheduleWidget"
      test ! -e "$app/_CodeSignature"
      test ! -e "$app/PlugIns/ScheduleWidget.appex/_CodeSignature"
    done
    test -f Debug-iphoneos/AnyTime.app/today.json
    test -d Release-iphoneos/AnyTime.app/PlugIns/ScheduleWidget.appex
    test ! -e Release-iphoneos/AnyTime.app/today.json
    ;;
  *) echo 'bash mobile/check.sh android|ios'; exit 2 ;;
esac
