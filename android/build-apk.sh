#!/usr/bin/env bash
set -euo pipefail
umask 077

android_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_dir="$(dirname -- "$android_dir")"
sdk_dir="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
platform_jar="${ANDROID_PLATFORM_JAR:-$sdk_dir/platforms/android-35/android.jar}"
tools_dir="${ANDROID_BUILD_TOOLS_DIR:-$sdk_dir/build-tools/35.0.0}"
variant="${APK_VARIANT:-legacy}"
case "$variant" in
  legacy) package_name=nl.wardesk.app; default_output=WAR-DESK-1.2.1-test.apk ;;
  apex) package_name=nl.wardesk.apex; default_output=WAR-DESK-APEX-1.2.1.apk ;;
  *) echo "Onbekende APK-variant: $variant" >&2; exit 2 ;;
esac
output="${1:-$android_dir/build/$default_output}"
check_signing_only=0
if [[ "${1:-}" == "--check-signing" ]]; then
  [[ "$#" == 1 ]] || { echo "Gebruik: bash android/build-apk.sh --check-signing" >&2; exit 2; }
  check_signing_only=1
fi
if [[ -n "${APK_EXPECTED_SIGNER_SHA256:-}" ]]; then
  expected="$(printf '%s' "$APK_EXPECTED_SIGNER_SHA256" | tr -d ':' | tr '[:upper:]' '[:lower:]')"
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || { echo "Ongeldige verwachte certificaat-SHA-256." >&2; exit 1; }
fi
if [[ "$variant" == apex ]]; then
  [[ -n "${APK_KEYSTORE:-}" && -n "${APK_KEY_ALIAS:-}" ]] || {
    echo "APEX vereist een expliciete permanente lokale ondertekeningssleutel." >&2; exit 1;
  }
  if [[ "$check_signing_only" != 1 && -z "${APK_EXPECTED_SIGNER_SHA256:-}" ]]; then
    echo "APEX vereist de vastgelegde certificaat-SHA-256." >&2; exit 1
  fi
fi
command -v keytool >/dev/null || { echo "keytool is vereist voor ondertekening." >&2; exit 1; }

if [[ "$check_signing_only" != 1 ]]; then
  if [[ ! -f "$platform_jar" ]]; then
    echo "Android-platformbestand ontbreekt; controleer ANDROID_PLATFORM_JAR." >&2; exit 1
  fi
  for tool in aapt2 d8 zipalign apksigner; do
    [[ -x "$tools_dir/$tool" ]] || { echo "Build tool ontbreekt: $tool" >&2; exit 1; }
  done
  for tool in python3 zip; do
    command -v "$tool" >/dev/null || { echo "Build tool ontbreekt: $tool" >&2; exit 1; }
  done
  if [[ -n "${ECJ_JAR:-}" ]]; then
    [[ -f "$ECJ_JAR" ]] && command -v java >/dev/null || { echo "ECJ of Java ontbreekt." >&2; exit 1; }
  else
    command -v javac >/dev/null || { echo "javac ontbreekt." >&2; exit 1; }
  fi
fi

if [[ -n "${APK_KEYSTORE:-}" ]]; then
  [[ -f "$APK_KEYSTORE" ]] || { echo "Opgegeven ondertekeningssleutel ontbreekt." >&2; exit 1; }
  : "${APK_KEY_ALIAS:?APK_KEY_ALIAS is vereist}"
  : "${APK_KEYSTORE_PASS:?APK_KEYSTORE_PASS is vereist}"
  export APK_KEY_PASS="${APK_KEY_PASS:-$APK_KEYSTORE_PASS}"
  signing_key="$APK_KEYSTORE"
  signing_alias="$APK_KEY_ALIAS"
else
  signing_key="$android_dir/.local/test-signing.p12"
  signing_alias="wardesk-test"
  export APK_KEYSTORE_PASS="android"
  export APK_KEY_PASS="$APK_KEYSTORE_PASS"
  if [[ ! -f "$signing_key" ]]; then
    if [[ "$check_signing_only" == 1 || -n "${APK_EXPECTED_SIGNER_SHA256:-}" || "${APK_ALLOW_NEW_TEST_KEY:-0}" != 1 ]]; then
      echo "Bestaande testsleutel ontbreekt. Gebruik de originele sleutel voor een update. Alleen voor een nieuwe installatie: APK_ALLOW_NEW_TEST_KEY=1." >&2
      exit 1
    fi
    mkdir -p "$android_dir/.local"
    keytool -genkeypair -keystore "$signing_key" -storetype PKCS12 -alias "$signing_alias" \
      -storepass:env APK_KEYSTORE_PASS -keyalg RSA -keysize 2048 -validity 3650 \
      -dname "CN=WAR DESK Test, O=WAR DESK" >/dev/null
  fi
fi

# Inspect the existing certificate before staging or compiling anything.
# keytool -list confirms the alias and certificate, not successful APK signing.
export APK_KEYSTORE_PASS APK_KEY_PASS
if ! key_info="$(keytool -J-Duser.language=en -J-Duser.country=US -list -v \
    -keystore "$signing_key" -alias "$signing_alias" -storepass:env APK_KEYSTORE_PASS 2>/dev/null)"; then
  echo "Ondertekeningssleutel of alias niet toegankelijk. Controleer de lokale configuratie." >&2
  exit 1
fi
if ! grep -q '^Entry type: PrivateKeyEntry' <<< "$key_info"; then
  echo "De opgegeven alias bevat geen privésleutel." >&2
  exit 1
fi
actual="$(printf '%s\n' "$key_info" | awk '/^[[:space:]]*SHA256: / && !found {sub(/^[[:space:]]*SHA256: /,""); print; found=1}' | tr -d ':[:space:]' | tr '[:upper:]' '[:lower:]')"
if [[ ! "$actual" =~ ^[0-9a-f]{64}$ ]]; then
  echo "SHA-256 van het ondertekeningscertificaat niet vastgesteld." >&2
  exit 1
fi
if [[ -n "${APK_EXPECTED_SIGNER_SHA256:-}" && "$actual" != "$expected" ]]; then
  echo "APK-ondertekenaar wijkt af van de verwachte bestaande sleutel." >&2
  exit 1
fi
echo "Ondertekeningscertificaat SHA-256: $actual"
if [[ -z "${APK_EXPECTED_SIGNER_SHA256:-}" ]]; then
  echo "LET OP: geen vergelijking met het certificaat van de geïnstalleerde APK uitgevoerd." >&2
fi
if [[ "$check_signing_only" == 1 ]]; then
  echo "SIGNING PREFLIGHT PASSED (geen APK gebouwd; privésleutelgebruik nog niet getest)"
  exit 0
fi

workspace="$(mktemp -d)"
trap 'rm -rf -- "$workspace"' EXIT

mkdir -p "$workspace/assets" "$workspace/res/drawable-nodpi" "$workspace/classes" "$workspace/dex" "$workspace/generated"
python3 "$android_dir/prepare_variant.py" "$variant" "$workspace/native"
cp -R "$workspace/native/res/." "$workspace/res/"
cp "$repo_dir/icons/icon-192.png" "$workspace/res/drawable-nodpi/wardesk_icon.png"
python3 "$android_dir/stage_web_assets.py" "$repo_dir" "$workspace/assets/wardesk"

"$tools_dir/aapt2" compile --dir "$workspace/res" -o "$workspace/resources.zip"
"$tools_dir/aapt2" link -I "$platform_jar" --manifest "$workspace/native/AndroidManifest.xml" \
  -A "$workspace/assets" --java "$workspace/generated" -o "$workspace/unsigned.apk" "$workspace/resources.zip"

package_path="${package_name//./\/}"
sources=("$workspace/native/src/"$package_path/*.java "$workspace/generated/$package_path/R.java")
if [[ -n "${ECJ_JAR:-}" ]]; then
  java -jar "$ECJ_JAR" -8 -proc:none -bootclasspath "$platform_jar" -d "$workspace/classes" "${sources[@]}"
else
  javac -source 8 -target 8 -bootclasspath "$platform_jar" -encoding UTF-8 -d "$workspace/classes" "${sources[@]}"
fi

mapfile -d '' classes < <(find "$workspace/classes" -type f -name '*.class' -print0)
"$tools_dir/d8" --min-api 23 --lib "$platform_jar" --output "$workspace/dex" "${classes[@]}"
(cd "$workspace/dex" && zip -q "$workspace/unsigned.apk" classes.dex)
"$tools_dir/zipalign" -P 16 -f 4 "$workspace/unsigned.apk" "$workspace/aligned.apk"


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
badging="$("$tools_dir/aapt2" dump badging "$workspace/signed.apk")"
package_line="$(printf '%s\n' "$badging" | grep '^package: ')"
[[ "$package_line" == "package: name='$package_name' "* ]] || {
  echo "APK-pakketnaam komt niet overeen met de gekozen variant." >&2; exit 1;
}
if [[ "$variant" == apex ]]; then
  grep -Fxq "application-label:'WAR DESK APEX'" <<< "$badging" || {
    echo "APEX-appnaam ontbreekt in het gebouwde APK-bestand." >&2; exit 1;
  }
fi
mkdir -p -- "$(dirname -- "$output")"
cp "$workspace/signed.apk" "$output"
echo "APK: $output"
