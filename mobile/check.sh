#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
node verify.mjs
node --test ./*.test.mjs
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
    # Requires an already synced Capacitor tree. Never regenerate or sign it here.
    cd ../ios/App
    test -s App/public/index.html || { echo 'Missing synced Capacitor web assets'; exit 1; }
    test -s App/capacitor.config.json
    test -f App.xcodeproj/project.pbxproj
    sdk=$(xcrun --sdk iphoneos --show-sdk-version)
    [[ ${sdk%%.*} -ge 27 ]]
    xcodebuild -version | grep -E '^Xcode (2[7-9]|[3-9][0-9])\.'
    for config in Debug Release; do
      xcodebuild -quiet -project App.xcodeproj -scheme App -configuration "$config" \
        -destination 'generic/platform=iOS' -derivedDataPath "$tmp/build" \
        -disableAutomaticPackageResolution -skipPackageUpdates CODE_SIGNING_ALLOWED=NO build
      app="$tmp/build/Build/Products/$config-iphoneos/App.app"
      widget="$app/PlugIns/TodayWidget.appex"
      test -x "$app/App"
      test -x "$widget/TodayWidget"
      test -s "$app/public/index.html"
      test -s "$app/capacitor.config.json"
      plutil -lint "$app/PrivacyInfo.xcprivacy" "$widget/PrivacyInfo.xcprivacy"
      /usr/libexec/PlistBuddy -c 'Print :UIApplicationSceneManifest' "$app/Info.plist" >/dev/null
      test ! -e "$app/_CodeSignature"
      test ! -e "$widget/_CodeSignature"
      test ! -e "$app/today.json"
      if LC_ALL=C grep -aFq '/api/solo-diagnostics' "$app/App"; then exit 1; fi
    done
    ;;
  *) echo 'bash mobile/check.sh android|ios'; exit 2 ;;
esac
