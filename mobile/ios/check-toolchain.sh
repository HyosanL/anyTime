#!/usr/bin/env bash
set -euo pipefail
version=$(xcodebuild -version)
sdk=$(xcrun --sdk iphoneos --show-sdk-version)
printf '%s\niPhoneOS SDK %s\n' "$version" "$sdk"
if ! [[ ${version%%$'\n'*} =~ ^Xcode\ (2[7-9]|[3-9][0-9])([.][0-9]+)*$ ]]; then
  echo 'Xcode 27 or newer is required.' >&2
  exit 1
fi
if ! [[ $sdk =~ ^(2[7-9]|[3-9][0-9])([.][0-9]+)*$ ]]; then
  echo 'iPhoneOS SDK 27 or newer is required.' >&2
  exit 1
fi
