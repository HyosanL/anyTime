#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
bash check-toolchain.sh
xcodegen generate
xcodebuild -project AnyTime.xcodeproj -scheme AnyTime -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO ANYTIME_INSPECT_ONLY=YES NODE_BINARY="$(command -v node)" build
