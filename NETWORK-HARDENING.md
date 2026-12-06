# Network hardening — staged, not deployed

The proxy and X routes now require a Cloudflare rate-limit binding in addition to the optional hourly KV counters. The provisional 300 requests/minute per route and IP per Cloudflare location is deliberately sized for the 119-source catalogue, but must be load-tested with concurrent feeds and authorized IPTV before deployment. Cloudflare limits are approximate, not global. Namespace IDs 1003/1004 must be checked for collisions in the account.

Production checklist:
- Verify bindings for both configured Worker endpoints (primary and fallback); deploy to preview first.
- Inventory news, translation, map and authorized IPTV destination requirements; configure an explicit host allowlist after validating redirects and dynamic provider hostnames. An empty allowlist still permits public hostnames; this change does not resolve that remaining issue.
- Verify NEWS_BACKEND production binding, /health and /news using allowed origins. Do not copy secrets into the repository.
- Run node --test tests/*.test.cjs plus news-backend tests and Android WebView integration tests.
- Keep production deployment and APK generation separate from this source commit.
