#!/bin/bash
# Run on a Mac with Xcode Command Line Tools.
set -euo pipefail
cd "$(dirname "$0")"
root="$(cd ../.. && pwd)"
output="$root/public/downloads/The-Library-of-Alexandria-Mac.zip"
if [[ -e "$output" ]]; then
  echo 'Refusing to overwrite the existing release archive.' >&2
  exit 1
fi
scratch="$(mktemp -d "${TMPDIR:-/tmp}/alexandria.XXXXXXXX")"
trap 'rm -rf "$scratch"' EXIT
app="$scratch/The Library of Alexandria.app"
icons="$scratch/Library.iconset"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$icons"
plutil -lint Info.plist
cp Info.plist "$app/Contents/"
for n in 16 32 128 256; do
  sips -z "$n" "$n" "$root/public/badge.png" --out "$icons/icon_${n}x${n}.png" >/dev/null
  m=$((n * 2))
  sips -z "$m" "$m" "$root/public/badge.png" --out "$icons/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil -c icns "$icons" -o "$app/Contents/Resources/Library.icns"
sdk="${SDKROOT:-$(xcode-select -p)/SDKs/MacOSX.sdk}"
if [[ ! -d "$sdk" ]]; then sdk="$(xcrun --sdk macosx --show-sdk-path)"; fi
xcrun swiftc -swift-version 5 -sdk "$sdk" -parse-as-library -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$scratch/modules}" \
  Navigation.swift TestNavigation.swift -o "$scratch/check"
"$scratch/check"
build_slice() {
  local arch="$1"
  xcrun swiftc -swift-version 5 -sdk "$sdk" -target "$arch-apple-macosx13.0" -Osize -whole-module-optimization \
    -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$scratch/modules}" -module-name Library -parse-as-library \
    Library.swift Navigation.swift Preview.swift -o "$scratch/$arch"
  xcrun strip -S -x "$scratch/$arch"
}
build_slice arm64 &
worker=$!
build_slice x86_64
wait "$worker"
xcrun lipo -create "$scratch/arm64" "$scratch/x86_64" -output "$app/Contents/MacOS/Library"
xcrun lipo "$app/Contents/MacOS/Library" -verify_arch arm64 x86_64
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict --all-architectures "$app"
ditto -c -k --norsrc --noextattr --keepParent "$app" "$scratch/Library.zip"
unzip -tq "$scratch/Library.zip"
mkdir -p "$(dirname "$output")"
mv -n "$scratch/Library.zip" "$output"
shasum -a 256 "$output"
