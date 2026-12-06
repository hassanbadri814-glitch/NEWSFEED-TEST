#!/usr/bin/env bash
set -euo pipefail
umask 077

android_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_dir="$(dirname -- "$android_dir")"
sdk_dir="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
platform_jar="${ANDROID_PLATFORM_JAR:-$sdk_dir/platforms/android-35/android.jar}"
tools_dir="${ANDROID_BUILD_TOOLS_DIR:-$sdk_dir/build-tools/35.0.0}"
output="${1:-$android_dir/build/WAR-DESK-1.2.0-test.apk}"
workspace="$(mktemp -d)"
trap 'rm -rf -- "$workspace"' EXIT

if [[ ! -f "$platform_jar" || ! -x "$tools_dir/aapt2" ]]; then
  echo "Android SDK 35 en Build Tools 35.0.0 zijn vereist." >&2
  exit 1
fi

mkdir -p "$workspace/assets" "$workspace/res/drawable-nodpi" "$workspace/classes" "$workspace/dex" "$workspace/generated"
cp -R "$android_dir/res/." "$workspace/res/"
cp "$repo_dir/icons/icon-192.png" "$workspace/res/drawable-nodpi/wardesk_icon.png"
python3 "$android_dir/stage_web_assets.py" "$repo_dir" "$workspace/assets/wardesk"

"$tools_dir/aapt2" compile --dir "$workspace/res" -o "$workspace/resources.zip"
"$tools_dir/aapt2" link -I "$platform_jar" --manifest "$android_dir/AndroidManifest.xml" \
  -A "$workspace/assets" --java "$workspace/generated" -o "$workspace/unsigned.apk" "$workspace/resources.zip"

sources=("$android_dir"/src/nl/wardesk/app/*.java "$workspace/generated/nl/wardesk/app/R.java")
if [[ -n "${ECJ_JAR:-}" ]]; then
  java -jar "$ECJ_JAR" -8 -proc:none -bootclasspath "$platform_jar" -d "$workspace/classes" "${sources[@]}"
else
  javac -source 8 -target 8 -bootclasspath "$platform_jar" -encoding UTF-8 -d "$workspace/classes" "${sources[@]}"
fi

mapfile -d '' classes < <(find "$workspace/classes" -type f -name '*.class' -print0)
"$tools_dir/d8" --min-api 23 --lib "$platform_jar" --output "$workspace/dex" "${classes[@]}"
(cd "$workspace/dex" && zip -q "$workspace/unsigned.apk" classes.dex)
"$tools_dir/zipalign" -P 16 -f 4 "$workspace/unsigned.apk" "$workspace/aligned.apk"

if [[ -n "${APK_KEYSTORE:-}" ]]; then
  [[ -f "$APK_KEYSTORE" ]] || { echo "Opgegeven ondertekeningssleutel ontbreekt." >&2; exit 1; }
  : "${APK_KEY_ALIAS:?APK_KEY_ALIAS is vereist}"
  : "${APK_KEYSTORE_PASS:?APK_KEYSTORE_PASS is vereist}"
  export APK_KEY_PASS="${APK_KEY_PASS:-$APK_KEYSTORE_PASS}"
  signing_key="$APK_KEYSTORE"
  signing_alias="$APK_KEY_ALIAS"
else
  mkdir -p "$android_dir/.local"
  signing_key="$android_dir/.local/test-signing.p12"
  signing_alias="wardesk-test"
  export APK_KEYSTORE_PASS="android"
  export APK_KEY_PASS="$APK_KEYSTORE_PASS"
  if [[ ! -f "$signing_key" ]]; then
    if [[ "${APK_ALLOW_NEW_TEST_KEY:-0}" != 1 ]]; then
      echo "Bestaande testsleutel ontbreekt. Gebruik de originele sleutel voor een update. Alleen voor een nieuwe installatie: APK_ALLOW_NEW_TEST_KEY=1." >&2
      exit 1
    fi
    keytool -genkeypair -keystore "$signing_key" -storetype PKCS12 -alias "$signing_alias" \
      -storepass:env APK_KEYSTORE_PASS -keyalg RSA -keysize 2048 -validity 3650 \
      -dname "CN=WAR DESK Test, O=WAR DESK" >/dev/null
  fi
fi

"$tools_dir/apksigner" sign --ks "$signing_key" --ks-key-alias "$signing_alias" \
  --ks-pass env:APK_KEYSTORE_PASS --key-pass env:APK_KEY_PASS \
  --out "$workspace/signed.apk" "$workspace/aligned.apk"
"$tools_dir/apksigner" verify --verbose --print-certs "$workspace/signed.apk" | tee "$workspace/signer.log"
if [[ -n "${APK_EXPECTED_SIGNER_SHA256:-}" ]]; then
  expected="$(printf '%s' "$APK_EXPECTED_SIGNER_SHA256" | tr -d ':' | tr '[:upper:]' '[:lower:]')"
  actual="$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' "$workspace/signer.log" | tr -d ':' | tr '[:upper:]' '[:lower:]')"
  if [[ ! "$expected" =~ ^[0-9a-f]{64}$ || "$actual" != "$expected" ]]; then
    echo "APK-ondertekenaar wijkt af van de verwachte bestaande sleutel." >&2
    exit 1
  fi
fi
"$tools_dir/zipalign" -c -P 16 -v 4 "$workspace/signed.apk" > "$workspace/zipalign.log"
python3 "$android_dir/verify_apk.py" "$workspace/signed.apk" "$workspace/assets/wardesk"
mkdir -p -- "$(dirname -- "$output")"
cp "$workspace/signed.apk" "$output"
echo "APK: $output"
