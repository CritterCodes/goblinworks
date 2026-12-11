#!/usr/bin/env bash
# Build and test the app from the command line, with a JDK and the Android SDK in the home folder (no sudo):
#   JDK 17      → $GOBLIN_JDK          (default ~/.local/goblinworks/jdk)
#   Android SDK → $ANDROID_HOME        (default ~/.local/goblinworks/android-sdk; platforms;android-35, build-tools;35.0.0)
# Puts the signed debug APK and app.json in ../../out/; the voice server offers it to phones as the update.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
export JAVA_HOME="${GOBLIN_JDK:-${JAVA_HOME:-$HOME/.local/goblinworks/jdk}}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/.local/goblinworks/android-sdk}"
[[ -f local.properties ]] || echo "sdk.dir=$ANDROID_HOME" > local.properties
# The commit count: every build from a newer commit is a newer version.
code="$(git rev-list --count HEAD)"
# Never lower than the build already offered (a fresh clone or rewritten history counts fewer commits).
prev="$(sed -n 's/.*"versionCode":\([0-9]*\).*/\1/p' ../../out/app.json 2>/dev/null || true)"
[[ -n "$prev" && "$code" -le "$prev" ]] && code=$((prev + 1))
./gradlew --no-daemon -q -PversionCode="$code" :app:testDebugUnitTest :app:assembleDebug
version=$(sed -n 's/.*versionName = "\(.*\)".*/\1/p' app/build.gradle.kts)
out=../../out
file="goblinworks-voice-$version-debug.apk"
mkdir -p "$out"
cp app/build/outputs/apk/debug/app-debug.apk "$out/$file"
sha="$(sha256sum "$out/$file" | cut -d' ' -f1)"
printf '{"versionCode":%s,"versionName":"%s","sha256":"%s","file":"%s"}\n' "$code" "$version" "$sha" "$file" > "$out/app.json"
echo "built $out/$file (version $version, code $code); phones will be offered it"
