# WAR DESK Intelligence — staged architecture

Implemented first: bounded multi-source evidence in news context, citation matching against supplied evidence, rejection of future publication dates, and a stronger public-source research instruction for the existing grounded Gemini route. These are not independent AI agents and not proof of factual accuracy.

Next stages: structured question classification for diplomacy, economy, history, humanitarian developments and source verification; claim-level evidence comparison; explicit conflicting accounts and missing evidence; separate synthesis and critical review for complex non-operational questions; evaluation against dated public-source fixtures and adversarial source text. Preserve existing chat, streaming, search, cancellation, access control and offline behavior. The external AI backend has its own schema and must be checked for compatibility with the additional evidence field; its model and prompt are not controlled by this commit. No live deployment or APK build.

Scope: public geopolitical research, no operational targeting, tactical military intelligence or violent planning. Multiple citations are not necessarily independent. Model output must not be presented as independently verified merely because links match supplied context.

## Research planner and attribution layer

The existing grounded web-search route now selects up to three deterministic public-research lenses and distinguishes brief answers from research questions. The same model invocation still handles the answer; these are not independently running agents. The API returns a bounded research object with provider-attributed passages, source IDs referencing the existing sources array (one-based), and an explicit independentlyVerified=false. Invalid indices, unknown passages and duplicate source links are filtered. Source links without passages remain labelled source_links_only. Existing response text and source fields remain unchanged. The client does not yet expose the new metadata; separate review, claim verification and UI integration remain open.
