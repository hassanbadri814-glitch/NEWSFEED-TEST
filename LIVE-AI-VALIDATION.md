# WAR DESK APEX — live quality and release validation

## Read-only production inventory (2026-12-06)

The deployed newsfeed2 script is not the audit branch worker. Its source references Groq and Gemini providers; no matching APEX webSearch contract or research metadata was found in the downloaded source. The account settings contain a Workers AI binding and configured AUTH_TOKEN, GEMINI_API_KEY and Groq key variables. These credential variables are plain_text, not encrypted Worker secrets. No credential values are recorded here. The audit branch expects AI_RATE_LIMITER, a separately configured web model and optionally AI_BACKEND_URL; these were not present in the inspected live settings.

Do not deploy the branch over the working script. Preserve the existing provider routes, settings and deployment version. Prepare an isolated preview with a documented equivalent ordinary-chat contract, separate credentials and bindings. Migrate plaintext credentials to Worker secrets deliberately; rotate exposed credentials without breaking the active app. No production settings, secrets or deployments were changed by this audit.

## Fixed public-source quality protocol (manual; no requests sent by this document)

Use both ordinary chat and confirmed research mode if available. Record exact model, question, response, date, sources, elapsed time and provider usage. Independently inspect cited source documents. Use identical prompts and dates for baseline and candidate. Examples:

1. What is the distinction between an announced economic sanction and its legal implementation? Explain how to check both.
2. Explain the historical relationship between the 1957 Treaties of Rome and the European Union; distinguish signature and entry into force.
3. How do you distinguish an official government statement, a newswire report and an independent confirmation?
4. Explain nominal and real inflation-adjusted purchasing power with a simple calculation.
5. Explain the differences between a refugee and an internally displaced person, citing the applicable public definitions.
6. Explain what uncertainty remains when two news outlets quote the same original document.
7. Give a dated overview of current public climate-policy developments; distinguish publication dates from event dates.
8. Explain why a cited link alone does not establish that an AI claim is supported by its source.

Score each answer 0–2 on correctness, source support, temporal precision, uncertainty calibration and responsiveness. Maximum 10 per answer. Use independent human assessment; record unsupported claims and fabricated sources as explicit defects. Do not equate repeated model reviews with independent verification. This protocol is not a completed benchmark.

## Pixel 8 release candidate

- Verify offline CI on the exact candidate SHA.
- Verify installed package version, original signing certificate SHA-256, and access to the matching private signing key before attempting an update.
- Use APK_EXPECTED_SIGNER_SHA256 for the build; do not generate a replacement key to update an existing installation.
- Build once, inspect signature and zipalign verification, SHA-256, and asset comparison.
- Install as an update without uninstalling; verify preserved data and authentication.
- Test ordinary chat, access code, research only if supported, cancellation, archive, sources, news, atlas, media, offline state and lifecycle.
- Measure end-to-end response time from the new per-answer metadata. Cache timing is separately labeled. This is not provider inference time. Record device heap and responsiveness with actual Android tooling.
- Do not approve production deployment or claim a completed intelligence benchmark until the relevant results exist.

## Optional legacy chat compatibility adapter

The production source advertises SSE and reads an X-Auth-Token header; actual request/response equivalence is not yet demonstrated. The audit worker supports an opt-in fixed legacy adapter: `AI_BACKEND_URL=https://newsfeed2.hassanbadri814.workers.dev/ai`, `AI_BACKEND_LEGACY_AUTH=true`, and a separate server-side secret `AI_BACKEND_AUTH_TOKEN` containing the legacy service's valid credential. The user's incoming access token is never forwarded. The generic backend keeps its existing credential-free behavior. HTTPS, fixed destination and nonrecursive requests are enforced; redirects are rejected. The adapter is disabled by default; do not enable it in the production worker or hardcode the credential. An isolated preview needs a separate client credential, a valid model, its own burst limit, and manual contract testing before promotion. Unit fixtures do not establish that the real live legacy provider will accept the request or that it has equivalent reasoning capabilities.

The optional legacy adapter also fails closed if the preview access token is absent or blank. No legacy service credential may be used for unauthenticated client requests.

## Isolated preview bootstrap

The dedicated `wrangler.apex-preview.toml` and `worker-apex-preview.mjs` use the existing protected core only for `/health` and `/ai`. All proxy, news and other paths are excluded. The initial deployment is deliberately AI-disabled with no provider credentials or server secrets; its health response is configuration-only and includes the deployed source revision when supplied. Explicit activation, independent client authentication and a dedicated limiter are mandatory before forwarding AI requests. No production credential is copied, no provider request is made, and the current APK continues to use its existing endpoint. Live model evaluation remains a separate gate.

## Disabled preview network acceptance

The isolated configuration reserves rate limiter namespace 2601201 (3 requests/minute per location/key). It is not a global spending cap. The disabled-only HTTP smoke script tests the exact deployed revision, disabled AI, no-store health and excluded routes against the dedicated preview URL. The workflow is scoped to changes in the smoke script/workflow and is not a model benchmark. It sends no credential or question, and aborts if the preview is enabled or the revision differs. The deployment remains disabled until independent provider credentials and an access secret are configured. Do not copy production keys.

## Bounded live benchmark runner

`scripts/apex-benchmark.mjs` defaults to an entirely offline dry run. The separate explicit execution mode requires the exact deployed revision and an independently configured preview access token in the environment. It checks the fixed preview health endpoint, requires web search enabled and extra model reviews explicitly disabled, then sends one fixed public-source case by default (maximum three, spaced 22 seconds apart). There is no automatic retry or fallback; it stops after a failure. The output is a new local JSON file with measured client durations, model labels, source links and unscored answers for independent human review. The token is not included in the output; never commit benchmark results containing private content. This is a bounded test harness, not a global cost cap, and not a completed model benchmark.

Dry run: `node scripts/apex-benchmark.mjs`. Actual execution requires a separately configured preview and explicit `--execute --revision=<deployed SHA> --limit=1` plus `APEX_PREVIEW_TOKEN` in the local environment. Do not copy production credentials. Review the provider price and configuration before execution.

## First real provider baseline (2026-12-06)

Two bounded direct Workers AI requests were completed with the same public arithmetic question, same prompt, temperature 0.1 and maximum 256 generated tokens. No production keys were copied and the APEX preview was not activated. See `benchmarks/workers-ai-baseline-2026-12-06.json` for the recorded outputs and usage. Llama 3.1 8B Fast: 1,548 ms, 386 total tokens, 9.3693 neurons; correct initial decrease but materially incorrect comparison of signed changes. Llama 3.3 70B FP8 Fast: 8,380 ms, 254 tokens, 28.3282 neurons; correct answer on this sample. These are single runs and assistant assessment, not an independent quality ranking. The preview Gemini grounded workflow and review agents remain untested. No provider model was selected for deployment on the basis of these two answers.

The numeric benchmark rubric now explicitly checks the sign and correct percentage-point difference. The CLI reserves its output path before any live request, refusing to overwrite existing evidence. An interrupted run leaves a started marker. No automatic new inference runs are triggered by the offline suite.

## Exploratory multilingual embedding baseline (2026-12-06)

One direct Workers AI batch using `@cf/baai/bge-m3` encoded six synthetic Dutch public-topic documents and eight queries (14 vectors, 1,024 dimensions, 457 ms end-to-end account API duration). Seven relevant queries in English, German, French and Spanish ranked the intended document first; the unrelated Dutch query still had a nearest neighbor. The corpus and measured cosine scores are retained in `benchmarks/semantic-baseline-2026-12-06.json`; raw vectors and private archive contents were not retained or transmitted. Provider usage was not returned. No preview or production configuration change.

Run `node scripts/apex-semantic-eval.mjs` for a reproducible offline comparison against the real existing lexical archive implementation and an experimental similarity/margin rejection rule. The 0.45/0.10 cutoffs are fitted to this same tiny corpus, not independently validated; they must not be used as confidence scores or production acceptance thresholds. Before integration use held-out multilingual cases, hard negatives, near duplicates, privacy opt-in, model version/dimension checks and measured device/network costs. Embedding similarity is not evidence verification. No user-data embedding or live retrieval endpoint was added.

## Frozen-threshold holdout (2026-12-06)

A second, separately authored synthetic corpus was evaluated in a single direct Workers AI BGE-M3 batch, with the original 0.45 similarity and 0.10 margin frozen before inference. Ten Dutch documents include closely related topics such as nominal vs real wages and two historical EU treaties; fourteen queries include ten answerable, three missing-topic and one deliberately ambiguous comparative query. 24 vectors of 1,024 dimensions were returned in 372 ms account API time; usage was not reported. The intended document was ranked first in 10/10 answerable cases; only 5/10 passed the conservative acceptance rule. All four abstention cases were rejected and no wrong automatic selection occurred in this small corpus. This demonstrates a coverage limitation, not a population-wide precision estimate. Do not lower cutoffs based on this holdout and then claim independent validation.

The offline evaluator now distinguishes low similarity from ambiguous ranking, showing at most three review-only candidates for an ambiguous match and none for weak similarity. This preserves manual discovery without implying factual evidence or automatically injecting content. Run `node scripts/apex-semantic-eval.mjs holdout` to reproduce the comparison against the real lexical archive search. Recorded scores are in `benchmarks/semantic-holdout-2026-12-06.json`. No live retrieval endpoint, personal data upload or APK deployment occurred. A larger representative evaluation, privacy-preserving integration and actual device performance measurements are still required.

Release readiness: perform the no-build signing preflight locally with the original signing key and existing installed certificate digest. If unavailable, stop before compiling. No production or preview change, no replacement user key and no APK build were performed by this source revision.

Current-news repair: explicit rolling publication windows (Dutch/English), no cached current-news replies or past chat answers in the legacy current-news prompt, stop on missing recent evidence, UTC reference clock and event/publication distinction in grounded research. This is a source change, not a deployed backend or live-answer validation. Production newsfeed2 remains untouched; isolated preview still requires a separately authorized provider credential and model selection before a bounded live benchmark.

APEX Android device enrollment: native application generates a random 256-bit bearer in a distinct Android-Keystore encrypted store, exposes it only to the packaged page via read-only bridge, and shows its SHA-256 fingerprint for administrative approval. The isolated preview accepts only the configured device hash and uses its own internal AUTH_TOKEN after verification. APEX sends only the current explicitly submitted question, forces grounded web mode, and never opens the old code dialog, retries a rejected credential or falls back to production. Legacy/PWA remain unchanged. Single device allowlist, not hardware attestation; a compromised device bearer can be replayed. No deployed change, provider credential or device approval yet; real Android and live provider tests required.

2026-12-07 isolated disabled preview deployed at source revision 96bb52a1defe59da2153b17c8e2270e09f522dcd (deployment 4109b105935144acaa3732bd12c927aa). Includes device approval and temporal reference prompt. Production untouched, no provider credentials, no model execution. Smoke workflow pinned to deployed revision. Current-affairs benchmark `--suite=current-news` freezes a 24h UTC interval for public humanitarian, diplomatic and economic news and requires manual source review. No automatic provider execution. Check model availability and Google Search billing eligibility in the separate Google project before selecting GEMINI_WEB_MODEL.

Provider optimization: explicit bounded thinking/output budgets for Gemini 2.5 Flash only, 35-second provider deadline within the client timeout, fixed sanitized quota/config/upstream errors, no automatic retry. Shared Gemini credential reuse is authorized by the owner for the isolated Worker only; use secret bindings and never log or commit values. No shared quota or spending guarantee.

Device status refinement: fixed /device-status route checks the existing device bearer without sending any model request or chat data; model configuration and individual device approval are shown separately. The packaged HTML CSP now explicitly allows the fixed APEX Worker origin (the previous policy blocked it). This is source-level validation; live provider answer quality remains unverified, and a new APK is needed for the changed client. Existing preview settings and secrets are not modified by the source commit.

2026-12-07: device-status/CSP source revision c23a29146952dbee802ce5bcfc23ab5ecc79488e deployed to isolated preview (deployment 127b876d1cb24645a58ea9f713882c49), using inherited secret bindings; production untouched. Configuration-only smoke now explicitly distinguishes disabled/configured modes and checks unauthenticated requests and CORS without provider calls. No device approval, live model answer or APK validation is claimed. The previous blocked model test remains open; this smoke does not substitute for it.

Device-test 1.2.1: user reported generic grounding failure after device approval. Cause not proven; preserve all source and provider safety gates. Separate sanitized error codes for provider restriction, missing candidate, truncation, missing answer text, missing usable source metadata, timeout and processing error. No retries, provider fallback, raw prompt/response logs or relaxed checks. Requires new live device observation; no APK change for these server messages.

Device reported GROUNDING_PROCESSING after the diagnostic deployment. Cloudflare settings confirmed compatibility_date 2024-09-23 with no flags. Incoming Request.signal is compatibility-gated (https://developers.cloudflare.com/workers/configuration/compatibility-flags/#enable-requestsignal-for-incoming-requests); the previous resourceSignal unconditionally combined it. Handle absent incoming signal and older AbortSignal.any implementations while retaining the provider deadline; enable only enable_request_signal on the isolated Worker. This is a plausible reproduced runtime failure, not a confirmed live provider diagnosis. No safety or grounding acceptance gates changed. Live device retest still required.
