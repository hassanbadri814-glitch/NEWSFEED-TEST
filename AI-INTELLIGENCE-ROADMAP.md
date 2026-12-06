# WAR DESK Intelligence — staged architecture

Implemented first: bounded multi-source evidence in news context, citation matching against supplied evidence, rejection of future publication dates, and a stronger public-source research instruction for the existing grounded Gemini route. These are not independent AI agents and not proof of factual accuracy.

Next stages: structured question classification for diplomacy, economy, history, humanitarian developments and source verification; claim-level evidence comparison; explicit conflicting accounts and missing evidence; separate synthesis and critical review for complex non-operational questions; evaluation against dated public-source fixtures and adversarial source text. Preserve existing chat, streaming, search, cancellation, access control and offline behavior. The external AI backend has its own schema and must be checked for compatibility with the additional evidence field; its model and prompt are not controlled by this commit. No live deployment or APK build.

Scope: public geopolitical research, no operational targeting, tactical military intelligence or violent planning. Multiple citations are not necessarily independent. Model output must not be presented as independently verified merely because links match supplied context.

## Research planner and attribution layer

The existing grounded web-search route now selects up to three deterministic public-research lenses and distinguishes brief answers from research questions. The same model invocation still handles the answer; these are not independently running agents. The API returns a bounded research object with provider-attributed passages, source IDs referencing the existing sources array (one-based), and an explicit independentlyVerified=false. Invalid indices, unknown passages and duplicate source links are filtered. Source links without passages remain labelled source_links_only. Existing response text and source fields remain unchanged. The client does not yet expose the new metadata; separate review, claim verification and UI integration remain open.

## Critical review pass

An opt-in second model call reviews the initial draft and provider-attributed passages for six quality issue categories. It has no search tools, is limited to 8 seconds inside the original request deadline, and returns validated issue metadata, never a factual verification verdict. Failed, disabled, oversized or unattributed reviews are explicitly distinguished. The initial answer is preserved; review metadata is not yet surfaced in the client. Preview enables AI_REVIEW_ENABLED; production stays disabled until latency, costs and output quality have been evaluated. GEMINI_REVIEW_MODEL can optionally select a different configured model. This does not constitute independent fact-checking, contradiction detection against actual source texts, or a full multi-agent runtime.

## Deterministic fusion and chat integration

The fusion stage preserves the original grounded answer and attaches validated review findings, their passage IDs and source IDs, and a distinct incomplete-review status. It does not rewrite the model's answer or certify claims. The chat stores a compact normalized report in history and renders a collapsible APEX review panel, escaping model notes and allowing HTTPS links only. Live web queries bypass the response cache to avoid hiding changed research results. Existing normal chat and streaming paths remain in place. The panel still requires live Android/WebView validation. No deployment or APK build.

## Local research knowledge archive

An explicit save action archives a completed APEX web-research result with its question, original answer, timestamp, source links and normalized review findings. Search is local keyword search, not vector retrieval. Up to 30 records and one million serialized characters; no silent eviction. Records are individually removable or clearable as a group. Chat deletion explicitly explains separate archive retention. Research snapshots are not automatically inserted into model prompts or represented as current fact. Storage is WebView/PWA localStorage, not encrypted storage; avoid saving sensitive content. No account sync, independent fact-checking, semantic retrieval or APK deployment is claimed.

## Bounded specialist review orchestration

Preview enables two parallel, lens-specific model review calls alongside the general review. At most four model invocations per research request, including the original grounded search. The specialists use the same draft and provider-attributed source metadata; they do not have search tools or independently retrieve evidence, and do not execute actions. Each has an eight-second timeout inside the original request deadline, validated output and explicit partial failure. The UI and manually saved research archive retain the individual findings and evidence links. This is bounded multi-pass model orchestration, not a fully autonomous multi-agent deep-search service. Production remains opt-in pending evaluation of quality, latency and actual billed usage.

## Multilingual lexical retrieval and report export

The local knowledge archive now ranks matching records by question, answer and source-title relevance; curated public-policy term groups support cross-language lookup in Dutch, English, German, French and Spanish. This is bounded lexical expansion, not semantic embeddings or general translation. The existing grounded research route requests original-language public sources where relevant, without claiming verified multilingual coverage. Saved reports can be copied as structured plain text containing original answers, UTC research time, source references, review findings, specialist outcomes and explicit limitations. No network request or automatic archive upload is performed. Android clipboard, real model behavior and live WebView testing remain pending.

## Quality and resource gates

Paid web research now makes one client attempt (normal chat retains its retry policy; an explicit auth challenge can still require a second HTTP request). Primary output has a token limit, a 12,000-character accepted-text cap, and rejects non-STOP finish reasons instead of treating truncation or blocking as completion. Grounding links and index arrays are bounded. Archive mutations fail rather than silently dropping invalid or future-dated records or duplicate IDs; explicit archive clear remains available. Chat clearing is blocked during an active request. APK verification explicitly requires the new AI memory and news modules. These are resource and integrity checks, not measured intelligence gains or a guarantee of billed cost. Live evaluation, complete Node tests and Android build remain pending.

## APEX workspace redesign

Scoped CSS and HTML introduce a compact APEX command header, actual request-state and selected-mode labels, collapsible research-method overview, public-research starter cards, evidence counters, separately collapsible specialist reports, and improved library search/count/actions. Review notes are no longer visually clamped to two lines. Existing chat, source links, voice, day overview and archive controls remain. The mode indicator is not a service health or factual verification signal. Narrow viewport and reduced-motion styles are included; physical Android rendering, keyboard, accessibility and performance testing remain open. No build or deployment.

## Related research and reproducible evaluation

Archive search retains strict lexical matches and offers opt-in, separate related-policy suggestions (maximum five), using a small curated concept graph with a required title match and displayed reason. No embeddings, no automatic model context injection, no factual inference. A fixed synthetic quality benchmark exercises research routing and grounding validation. A passing fixture is not a measured improvement in model reasoning. Real model evaluation still requires a reviewed public-source answer set, human adjudication, latency and usage measurements. No deployment or APK build.

## End-to-end acceptance gates

Synthetic integration exercises grounded research, three parallel review paths, partial failure, client normalization, archive and report export. Offline preflight runs all Node tests, the backend suite and Android staging without deployment or APK signing. Real model quality and actual device performance remain separate gates; see APEX-ACCEPTANCE.md.

## User-controlled research continuity

Archived reports can prepare a new editable research question using the original question and research date only. No prior answer or review is injected, no automatic network request is made, and the original snapshot is retained. Web mode must be available; the user explicitly sends the new draft. Long questions are preserved without adding a prefix that would exceed the existing 4,000-character limit. Combined local lookup reads the archive once for exact and related results; input rendering is debounced by 160 ms. These are bounded continuity and local workload improvements, not semantic embeddings or measured speedups.

## Explicit web follow-up context

The web-mode composer offers an opt-in preview of the immediately previous user question. The complete prior question and current question are combined only on explicit send, within the existing 4,000-character limit; if both do not fit, sending is blocked until the user shortens the question or disables context. Earlier model answers are never attached. The visible chat records the combined request and separately keeps the current original question to prevent recursive growth. The toggle resets on send and when preparing an archived refresh. Ordinary streaming chat remains unchanged. This is explicit context continuity, not semantic embeddings or autonomous memory retrieval. Device interaction remains to be validated.

## Inspectable attribution trail

The client and archive retain up to 32 provider-attributed answer passages, validating that the exact passage occurs in the answer and resolving only allowed source references. The evidence panel and copied report distinguish answer excerpts from original source quotations. Duplicate or unsupported passages are discarded; older records retain their reported counts but show an unavailable-details notice. The existing archive size limit still applies. No independent factual verification is claimed.

## Chat history workload and non-destructive repeat

The initial conversation render shows the latest 12 messages (13 when needed to include the first answer's question). Older messages can be opened in groups of 12 without deleting them or changing their action indices. Repeat prepares an editable question rather than truncating the conversation and automatically sending; recorded web mode is restored if available and older unknown modes are not guessed. Restored malformed rows are skipped with a warning and failed history saves are visible. Ordinary archive persistence and its existing retention limits are unchanged. Actual Node 22 unit tests cover the new pure history module; browser/Android interaction and full regression suite remain unverified.

## Indexed local retrieval

Apex keeps one local library instance and reuses normalized searchable fields only while the stored archive is unchanged. Record validation still runs on each read and returned records are fresh copies. Cache invalidation follows mutations, external archive changes, and dialog closure. Combined search avoids recomputing exact rankings for related suggestions. Multiword policy concepts are recognized before stop-word removal; repeated concept queries are deduplicated. This is bounded lexical retrieval, not embeddings or a measured performance gain. No extra storage persistence or paid AI calls.

## Deferred archive report rendering

The library initially creates only summary rows, not full answer, source and specialist DOM trees. Expanding a record mounts its body and actions once; closing removes the body and opening again reconstructs it. Search replacement and closing the library release the report DOM. The local archive and its storage limits remain unchanged. Actual Node 22 tests exercise the lazy rendering module with fixture DOM objects; a physical WebView benchmark and full-suite run remain pending.

## Service configuration visibility

APEX adds a collapsed service panel and a bounded manual health refresh. The worker reports boolean configuration presence for review and specialists, without returning secrets or invoking models. Older health contracts remain supported and unreported features display unknown. This is not a service uptime or model-quality guarantee. Neural embeddings remain deferred pending a model, privacy and resource evaluation; no new model dependency or external service is introduced by this change.

## Release candidate measurement

Completed network and cache answers record separate end-to-end client durations and provider/model labels if reported by the service. No latency is fabricated for old or failed answers. The current live worker is a different implementation; see LIVE-AI-VALIDATION.md. Preserve it until compatible preview validation. Version 1.2.0 is a source candidate, not an installed APK. The signing script requires explicit permission to create a new test key and can enforce the installed certificate fingerprint.

## Neural semantic retrieval evaluation

A real multilingual embedding model was evaluated on a small synthetic public corpus. A reproducible offline evaluator now compares cosine ranking to the existing lexical archive, with explicit exploratory abstention thresholds and malformed score checks. See LIVE-AI-VALIDATION.md. This is measured feasibility, not integrated semantic search, source verification or general model intelligence. Private records remain local.

## Semantic holdout and abstention

A second measured synthetic corpus reveals that conservative cutoffs reject half of answerable queries despite correct first-place ranking. Keep automatic acceptance conservative; distinguish ambiguous candidates for manual review from no reliable match. This evaluator-only capability does not enable external processing of personal archive records. No threshold relaxation or production integration based on the holdout.

## Local partial-match discovery

The archive UI now optionally presents up to five partial lexical matches separately from exact and curated related results. At least two distinct query groups, 40% query coverage and one title match are required; matched and missing terms are explicitly shown. Results are derived from the existing normalized local index, never automatically injected or treated as evidence. No network request, new persistence, credential, or neural runtime. BGE-M3 remains an evaluation result; local neural model integration is not yet available.
