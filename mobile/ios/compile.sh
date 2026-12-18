#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
xcodegen generate
xcodebuild -project AnyTime.xcodeproj -scheme AnyTime -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
