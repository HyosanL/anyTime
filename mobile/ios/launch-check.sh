#!/usr/bin/env bash
# Run after XcodeGen and the unsigned device builds. Never use an existing simulator.
set -euo pipefail
cd "$(dirname "$0")"
derived="${1:?missing derived data directory}"
pair=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"]
for runtime in sorted(devices, reverse=True):
    if ".iOS-27-" not in runtime:
        continue
    for device in devices[runtime]:
        kind = device.get("deviceTypeIdentifier", "")
        if ".iPhone-" in kind:
            print(kind, runtime)
            sys.exit(0)
sys.exit("iOS 27 iPhone simulator runtime required")')
read -r kind runtime <<< "$pair"
device=$(xcrun simctl create "AnyTime-startup-$$" "$kind" "$runtime")
[[ "$device" =~ ^[a-fA-F0-9-]{36}$ ]]
cleanup() {
  xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
  xcrun simctl delete "$device"
}
trap cleanup EXIT
xcrun simctl bootstatus "$device" -b
xcodebuild -quiet -project AnyTime.xcodeproj -scheme AnyTime -configuration Release \
  -destination "platform=iOS Simulator,id=$device" -derivedDataPath "$derived" \
  CODE_SIGNING_ALLOWED=NO ANYTIME_INSPECT_ONLY=YES NODE_BINARY="$(command -v node)" build
app="$derived/Build/Products/Release-iphonesimulator/AnyTime.app"
test -x "$app/AnyTime"
test ! -e "$app/today.json"
if LC_ALL=C grep -aFq '/api/solo-diagnostics' "$app/AnyTime"; then exit 1; fi
bundle=app.rokafa.anytime
xcrun simctl install "$device" "$app"
data=$(xcrun simctl get_app_container "$device" "$bundle" data)
[[ -n "$data" && -d "$data/tmp" ]]
marker="$data/tmp/anytime-scene-ready"
test ! -e "$marker"
pid=$(xcrun simctl launch "$device" "$bundle" --verify-anytime-scene | awk '$1 == "app.rokafa.anytime:" {print $2}')
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
for i in {1..45}; do
  kill -0 "$pid"
  if [[ -f "$marker" ]]; then break; fi
  sleep 1
done
test -f "$marker"
[[ "$(cat "$marker")" == "$pid" ]]
sleep 5
kill -0 "$pid"
echo 'iOS 27 simulator: offline member entry scene active and alive after five seconds'
