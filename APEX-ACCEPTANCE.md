# WAR DESK APEX — acceptance gates

Run the offline preflight on an exact commit using Node 22+, Python 3 and installed locked backend dependencies. From the repository root:

```sh
(cd news-backend && npm ci)
bash scripts/preflight.sh
```

This does not deploy, call Gemini, sign or build an APK. It checks the full Node test suites, backend catalogue and Android web staging.

## Live preview — requires separately configured services
- Auth challenge and cancellation; test an invalid access code without exposing it.
- Public-source research: publication date vs event date, official claims vs documented facts, shared wire-source dependence, disputed evidence and unknowns.
- Inspect source attribution against original public sources; check fabricated/irrelevant references and misleading certainty manually.
- Compare default research with preview reviews: record actual model names, end-to-end latency, token/usage billing and partial failures. A fixture pass is not a measure of model intelligence.
- Compare a fixed question set under the same conditions before judging improvements. Do not treat repeated AI reviews as independent verification.

## Android build and device acceptance (separate gate)
- Preflight green on exact SHA. Build with existing signing key; confirm signer, alignment and packaged assets using existing build script.
- Verify on Pixel 8: startup, news, atlas, media, normal AI chat, web mode, cancellation, research panels, archive save/search/export/delete, offline archive, keyboard and accessibility.
- Record actual APK SHA-256, signer, app version, WebView version, startup time, memory and errors.
- No production promotion if a mandatory gate fails. No deployment or APK build is performed by preflight.

Historical archive acceptance: verify that reviewed dates and declared source origins appear in the evidence panel, ambiguous duplicate dates are excluded, and historical geographic generalization is explicitly distinguished from precise historical boundaries. Do not treat archive metadata as fresh verification.

Research continuity: verify that 'Onderzoek actualiseren' prepares an editable draft only, keeps the archived answer unchanged, warns before replacing an existing draft, requires available web mode and a separate send action, and never attaches previous answer or review text. Verify local search with exact and related results and delayed input rendering.

Web follow-up acceptance: enable internet mode, choose previous-question context, inspect the preview, send, confirm the prior user question (not AI answers) is included, then confirm the toggle resets. Verify that over-limit combinations are blocked and the original draft is retained. Verify archive refresh does not automatically attach follow-up context.

Chat workload: verify latest-message window, older-message expansion and scroll anchoring, action indices after expansion, non-destructive repeat in each mode, corrupted history warning, and archive retention. Measure Android render latency and memory rather than inferring performance from the smaller initial DOM.

Archive lookup: verify exact and related results, multiword multilingual queries, mutation and deletion invalidation, and external storage changes. Measure lookup latency and retained heap on Android; no measured performance claim is made from the index alone.

Deferred library rendering: confirm 30 closed cards contain no report bodies; expand one, verify answer, source and specialist panels and all three actions, collapse/reopen it, search again and close the dialog. Confirm the DOM is released and compare actual render latency and heap on the device.

## Branch-scoped CI acceptance

The Wardesk audit branch has a separate GitHub-hosted Linux workflow for three independent software-test gates: root web/APEX tests, locked news-backend regression tests and Android asset staging. It uses Node 22.16.0, read-only repository permissions, no persisted checkout credentials, no AI secrets, no deployment and no APK build. Each gate can also be run locally with `bash scripts/preflight.sh web`, `backend` or `stage`. The default `all` remains sequential. A workflow definition or queued run is not a passing result. Device and live model testing remain separate.

First CI run 47637444789: backend 6/6 and Android staging 91 files passed. Root web run: 117 passed, 3 cancelled, 0 assertion failures. The proxy fixture fired its timeout before the mock body reader had registered an abort listener; tests now wait for the explicit read-start signal. Proxy also rejects cancellation between response headers and body consumption or a late body completion. New tests cover both cancellation boundaries. A new complete CI run is required before declaring the gate green.

Offline acceptance run 47637564722 at f0ede793f97d09d440b76d39b557409cb288907f: 122/122 root web tests, 6/6 backend tests and 91 staged web assets passed. Subsequent commits require a fresh run.

Service configuration UI: expand the compact service panel, verify old workers report newly introduced flags as unknown, refresh without calling an AI model, and verify an explicit web-disabled flag hides web mode. Failed health requests must show unknown status; the last confirmed mode is preserved on a transient connection error. Live AI quality still requires a separate authorized test. No production deployment performed.

## AI access help

The access dialog explains the separate AUTH_TOKEN configured in Worker newsfeed2, never the provider API key. Verify first access, rejected stored credentials, cancellation while the dialog is open, accepted Android secure storage when available, and provider 401/403 mapped to backend error 502 rather than a user access challenge. Secret rotation is an administrator action; never place an actual code in the repository or APK. No live secret changed in this revision.

Run 47638107621 on e73c546101346cb3ae95cf42a7b475ada9519544 passed 128/128 web tests, 6/6 backend tests and staged 91 assets. Release candidate 1.2.0 (versionCode 12) requires fresh CI and an original signing key. See LIVE-AI-VALIDATION.md for the live compatibility blocker, quality protocol and device acceptance. No APK produced by this revision.

Legacy bridge acceptance: verify independent server credential, fixed target, no redirect, no recursive request, SSE forwarding, provider-auth error separation and preservation of normal chat payload. Run only on an isolated configured preview for live testing. No deployment or provider calls were made by the source changes.

Isolated preview gate: test route isolation, disabled-state rejection, configuration-only health, absence of secret values and enforced preview auth/limiter. Deploy only the dedicated preview entry point under wardesk-apex-preview after offline tests pass. Do not deploy the production worker or enable AI without separate credentials and explicit configuration.

Disabled preview network acceptance: execute `node scripts/check-apex-preview.mjs <deployed SHA>` on a network-enabled runner. Verify revision, disabled state, 503 rejection and five excluded routes. The separate limiter configuration must be verified via Cloudflare bindings; this disabled smoke does not exercise the limiter under traffic or call a model.

Live benchmark harness: verify offline default, fixed preview endpoint, exact revision gate, explicitly disabled additional reviews, single-case default, three-case maximum, no retries, output redaction and manual scoring. Unit fixtures are not real model results.

First direct provider baseline: two bounded Workers AI calls completed, with raw public answers preserved in benchmarks/workers-ai-baseline-2026-12-06.json. This does not satisfy preview-grounding, independent model quality or device acceptance gates. Verify output collision protection offline before using the live benchmark runner.

Semantic baseline: one real BGE-M3 batch, 14 public synthetic vectors. Offline evaluation compares the measured score matrix against the actual curated lexical archive search, checks low similarity/ambiguous-match rejection and malformed data. Held-out validation, private-data consent and device resource tests remain open. No embedding endpoint is enabled.

Semantic holdout: frozen thresholds on 10 documents/14 queries; raw top-1 10/10, accepted 5/10, 4/4 abstention cases rejected, zero wrong accepted selections. The offline candidate-review rule must never turn an ambiguous match into an automatic result. Larger held-out evaluation and on-device integration remain open.

Local archive partial matching: verify disabled-by-default separate toggle, exact/related exclusion, matched/missing labels, two-term and title-match gate, five-result cap and removal invalidation. The local-only implementation is not neural embedding retrieval. No APK built or deployed.

Signing preflight now runs before resource staging and compilation. `bash android/build-apk.sh --check-signing` checks the existing certificate and private-key entry without SDK, APK creation or key generation. An ephemeral CI test key verifies correct, wrong and missing signing configuration. The actual user signing key and installed Pixel 8 certificate remain unverified; this is not update compatibility acceptance.

Update reference preflight: `bash android/check-update.sh <installed-base-apk>` verifies the reference APK signature, package, lower versionCode, single signer digest and matching local keystore certificate before any build. CI exercises rejection paths with synthetic SDK command outputs; actual installed APK and original key still require local verification. A build with an expected signer may never create a new default key, even with new-test-key opt-in.

Separate APEX variant approved: nl.wardesk.apex with dedicated vector/adaptive launcher icon, isolated application storage and explicit persistent signer. Legacy manifest and sources remain unchanged. Validate generated manifest, Java namespace and resources offline; real Android compilation, signed APK identity and side-by-side installation remain mandatory. No production service change or personal key creation in CI.

## 1.2.1 / versionCode 13 — device-test candidate (not production release)

Includes the compact module launcher, nine palettes, direct news region/topic filters, media interface changes, reduced hidden debug rendering, chronological sort optimization, historical archive presentation and code-free device approval client. The earlier exact source revision 1d4763caab957e59d937af5a69ac937fb8429552 passed 182 web tests, 6 backend tests, and 91 staged assets. Re-run all gates on the final release candidate. The existing permanent APEX signing key must be used on the owner's Debian ARM64 build environment; do not generate or transfer a replacement key. Use Platform 36 and Build Tools 36.0.0 if already installed on that host. Verify installed APK identity, sign and align, verify packaged assets and record the APK SHA-256. Do not mark as a production release: actual model responses, source quality, physical-device memory, startup latency and visual acceptance are still open. The isolated APEX Worker is configured, but this does not establish a successful live model test. The legacy package has not been rebuilt or deployed.

## 1.2.2 / versionCode 14 — free research update candidate

The isolated APEX preview uses keyless GDELT, direct RSS and Wikipedia discovery. The optional fixed Workers AI model uses one bounded invocation for classification of existing public headline IDs only; unknown/duplicate/missing IDs are rejected and a failure preserves sources without paid fallback. It does not claim article reading, independent verification, source-level AI synthesis or specialist review. Never enable on an account whose free-only billing constraint has not been confirmed by the operator. Do not enable Gemini grounding, paid gateways, extra subscriptions or a new signing key. Direct RSS is not a deployed RSSHub instance; SearXNG requires an approved existing endpoint and is not included. Health flags indicate configuration, not measured success. Verify actual free-mode device results, cancellation, quota exhaustion and source links before release acceptance. Build only on the existing Debian ARM64 host using the permanent original APEX signing key and an exact green SHA, with update-reference preflight and APK integrity verification. No signed APK is implied by web/staging CI.

## GeoEvent device acceptance and release procedure

The offline acceptance run 47871089198 at 14925424acabc3ac75728d76789bc1a61d0b610d completed successfully. New commits require fresh acceptance. These checks cover source provenance presentation, country selection, OLED palette contrast and keyboard focus; they are not physical-device measurements.

On the Pixel 8, verify:
- Select a country and search for a city; confirm the correct viewport, two-finger zoom, reset and fullscreen controls.
- Toggle OLED on and off, including optional street detail; compare label readability, border contrast, marker visibility and all existing palettes.
- Open a public news item; check publication date, original source links, duplicate-link removal and unknown source status. Do not equate multiple links or a social-media post with verified facts.
- Verify the historical comparison only describes the documented closed-period archive, clearly labels geographic generalization and shows unavailable coverage as unknown.
- Check keyboard focus, Back navigation, reopening and source links; record actual WebView version, startup performance and memory.
- Confirm the free research service works on the approved device without any paid fallback. Do not infer this from mocked tests.

On the existing Debian ARM64 build host, keep the permanent APEX signing configuration local. After CI is green on the chosen exact commit and the checkout is clean, run:

```sh
bash android/build-apex-release.sh <exact-green-commit> <installed-APEX-base.apk> <new-output-directory>
```

The wrapper validates the reference APK and original signing certificate, runs offline preflight, builds the isolated APEX variant, verifies the APK via the existing build script and records its SHA-256, signer and source revision. It never creates a key or installs an APK. Existing locked backend dependencies and Android SDK tools must already be present. The output directory must not exist. Physical-device and live-service acceptance remain separate gates.
