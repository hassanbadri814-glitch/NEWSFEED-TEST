#!/usr/bin/env bash
# Read-only update compatibility check. No APK compilation, no new signing key.
set -euo pipefail
umask 077
android_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
sdk_dir="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
tools_dir="${ANDROID_BUILD_TOOLS_DIR:-$sdk_dir/build-tools/35.0.0}"

[[ "$#" == 1 && -f "$1" ]] || {
  echo "Gebruik: bash android/check-update.sh /pad/naar/bestaande-WAR-DESK.apk" >&2
  exit 2
}
variant="${APK_VARIANT:-legacy}"
case "$variant" in
  legacy) package_name=nl.wardesk.app ;;
  apex) package_name=nl.wardesk.apex ;;
  *) echo "Onbekende APK-variant." >&2; exit 2 ;;
esac
reference="$(cd -- "$(dirname -- "$1")" && pwd)/$(basename -- "$1")"
for tool in apksigner aapt2; do
  [[ -x "$tools_dir/$tool" ]] || { echo "Build tool ontbreekt: $tool" >&2; exit 1; }
done
badging="$("$tools_dir/aapt2" dump badging "$reference")"
package_line="$(printf '%s\n' "$badging" | grep '^package: ' || true)"
[[ "$package_line" == "package: name='$package_name' "* ]] || {
  echo "Referentie-APK is niet $package_name." >&2; exit 1;
}
if [[ "$package_line" =~ versionCode=\'([0-9]{1,9})\' ]]; then
  old_version="${BASH_REMATCH[1]}"
else
  echo "Versiecode van referentie-APK ontbreekt." >&2; exit 1
fi
target_manifest="$(cat "$android_dir/AndroidManifest.xml")"
if [[ "$target_manifest" =~ android:versionCode=\"([0-9]{1,9})\" ]]; then
  target_version="${BASH_REMATCH[1]}"
else
  echo "Doelversiecode ontbreekt." >&2; exit 1
fi
if (( 10#$old_version >= 10#$target_version )); then
  echo "De doelversie is niet nieuwer dan de referentie-APK." >&2; exit 1
fi
if ! verified="$("$tools_dir/apksigner" verify --verbose --print-certs "$reference")"; then
  echo "Handtekening van de referentie-APK kon niet worden geverifieerd." >&2; exit 1
fi
mapfile -t digests < <(printf '%s\n' "$verified" | sed -n 's/^Signer #[0-9][0-9]* certificate SHA-256 digest: //p')
[[ "${#digests[@]}" == 1 ]] || { echo "Preflight ondersteunt uitsluitend één APK-ondertekenaar." >&2; exit 1; }
digest="$(printf '%s' "${digests[0]}" | tr -d ':' | tr '[:upper:]' '[:lower:]')"
[[ "$digest" =~ ^[0-9a-f]{64}$ ]] || { echo "Certificaat-SHA-256 ontbreekt of is ongeldig." >&2; exit 1; }
if [[ -n "${APK_EXPECTED_SIGNER_SHA256:-}" ]]; then
  supplied="$(printf '%s' "$APK_EXPECTED_SIGNER_SHA256" | tr -d ':' | tr '[:upper:]' '[:lower:]')"
  [[ "$supplied" == "$digest" ]] || { echo "Opgegeven certificaat wijkt af van referentie-APK." >&2; exit 1; }
fi
printf 'Referentie: %s versieCode %s -> %s\n' "$package_name" "$old_version" "$target_version"
printf 'Referentiecertificaat SHA-256: %s\n' "$digest"
APK_EXPECTED_SIGNER_SHA256="$digest" APK_ALLOW_NEW_TEST_KEY=0 bash "$android_dir/build-apk.sh" --check-signing
printf 'UPDATE PREFLIGHT PASSED (geen APK gebouwd, geen installatie uitgevoerd)\n'
printf 'Gebruik bij de latere build: APK_EXPECTED_SIGNER_SHA256=%s\n' "$digest"
