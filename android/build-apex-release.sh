#!/usr/bin/env bash
# Build the APEX update on the owner's existing build host; no installation or key creation.
set -euo pipefail
umask 077
android_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_dir="$(dirname -- "$android_dir")"
if [[ "$#" != 3 ]]; then
  echo "Gebruik: bash android/build-apex-release.sh <commit-SHA> <bestaande-APEX.apk> <nieuwe-uitvoermap>" >&2
  exit 2
fi
expected_commit="$1"
reference="$2"
out="$3"
[[ "$expected_commit" =~ ^[a-f0-9]{40}$ ]] || { echo "Exacte commit-SHA vereist." >&2; exit 2; }
[[ "$(git -C "$repo_dir" rev-parse HEAD)" == "$expected_commit" ]] || { echo "Checkout wijkt af van opgegeven commit." >&2; exit 1; }
[[ -z "$(git -C "$repo_dir" status --porcelain --untracked-files=normal)" ]] || { echo "Checkout bevat lokale wijzigingen." >&2; exit 1; }
[[ -f "$reference" ]] || { echo "Bestaande APEX-referentie ontbreekt." >&2; exit 1; }
[[ ! -e "$out" && ! -L "$out" ]] || { echo "Uitvoermap bestaat al; kies een nieuwe map." >&2; exit 1; }
export APK_VARIANT=apex APK_ALLOW_NEW_TEST_KEY=0
# Check the original installed APK and the existing local signing certificate.
check="$(bash "$android_dir/check-update.sh" "$reference")"
printf '%s\n' "$check"
digest="$(printf '%s\n' "$check" | sed -n 's/^Referentiecertificaat SHA-256: //p')"
[[ "$digest" =~ ^[a-f0-9]{64}$ ]] || { echo "Referentiecertificaat niet vastgesteld." >&2; exit 1; }
export APK_EXPECTED_SIGNER_SHA256="$digest"
bash "$repo_dir/scripts/preflight.sh"
[[ "$(git -C "$repo_dir" rev-parse HEAD)" == "$expected_commit" && -z "$(git -C "$repo_dir" status --porcelain --untracked-files=normal)" ]] || { echo "Checkout gewijzigd tijdens preflight." >&2; exit 1; }
# A fresh directory avoids silently overwriting another candidate.
mkdir -- "$out"
out="$(cd -- "$out" && pwd)"
apk="$out/WAR-DESK-APEX.apk"
bash "$android_dir/build-apk.sh" "$apk" | tee "$out/build.log"
(cd "$out" && sha256sum WAR-DESK-APEX.apk > SHA256SUMS && sha256sum -c SHA256SUMS)
printf 'commit=%s\npackage=nl.wardesk.apex\nsigner_sha256=%s\n' "$expected_commit" "$digest" > "$out/release-evidence.txt"
echo "APEX BUILD VERIFIED: $apk"
