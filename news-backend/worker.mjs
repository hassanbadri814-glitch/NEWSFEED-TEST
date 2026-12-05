import catalog from './source-catalog.json' with { type: 'json' };
import network from '../news-network.js';
import { fetchSource } from './feed.mjs';
import { articleChanges, claimSources, feedSnapshot, latestArticles, registerSources, saveResult, sourceHealth } from './store.mjs';

export async function syncNews(db, fetcher = fetch, clock = Date.now) {
  const started = clock();
  const token = crypto.randomUUID();
  await registerSources(db, catalog);
  const due = await claimSources(db, started, token);
  const statuses = {};
  await network.runFeedQueue(due, async source => {
    const outcome = await fetchSource(source, clock(), fetcher);
    await saveResult(db, source, token, outcome, clock());
    statuses[outcome.status] = (statuses[outcome.status] || 0) + 1;
  }, { limit: 4, perHost: 2 });
  return { configured: catalog.length, processed: due.length, statuses, elapsedMs: clock() - started };
}

function integerParam(params, name, fallback, min, max) {
  const raw = params.get(name);
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw)) return null;
  const number = Number(raw);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
}

function json(data, status, request, env) {
  const headers = { 'Cache-Control': status === 200 ? 'public, max-age=30' : 'no-store', Vary: 'Origin' };
  const origin = request.headers.get('Origin');
  if (origin && origin === env.NEWS_ALLOWED_ORIGIN) headers['Access-Control-Allow-Origin'] = origin;
  return Response.json(data, { status, headers });
}

function withCatalogue(saved, includeArticles) {
  const states = new Map(saved.map(source => [source.id, source]));
  return catalog.map(({ id, name, language, category }) => {
    const state = states.get(id);
    return {
      id, name, language, category,
      last_checked_at: state?.last_checked_at ?? null,
      last_success_at: state?.last_success_at ?? null,
      last_result: state?.last_result ?? 'pending',
      failures: state?.failures ?? 0,
      ...(includeArticles && { articles: state ? JSON.parse(state.articles) : [] })
    };
  });
}

export default {
  async scheduled(_event, env) {
    const result = await syncNews(env.NEWS_DB);
    console.log(JSON.stringify({ event: 'news_sync', ...result }));
  },

  async fetch(request, env) {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, request, env);
    const { pathname, searchParams } = new URL(request.url);
    const limit = integerParam(searchParams, 'limit', 50, 1, 100);
    try {
      if (pathname === '/v1/articles') {
        if (limit === null) return json({ error: 'invalid_limit' }, 400, request, env);
        return json(await latestArticles(env.NEWS_DB, limit), 200, request, env);
      }
      if (pathname === '/v1/changes') {
        const after = integerParam(searchParams, 'after', null, 0, Number.MAX_SAFE_INTEGER);
        if (after === null || limit === null) return json({ error: 'invalid_cursor_or_limit' }, 400, request, env);
        return json(await articleChanges(env.NEWS_DB, after, limit), 200, request, env);
      }
      if (pathname === '/v1/sources') {
        return json({ sources: withCatalogue(await sourceHealth(env.NEWS_DB), false) }, 200, request, env);
      }
      if (pathname === '/v1/feed') {
        const now = Date.now();
        return json({ sources: withCatalogue(await feedSnapshot(env.NEWS_DB, now), true) }, 200, request, env);
      }
      return json({ error: 'not_found' }, 404, request, env);
    } catch (error) {
      // Do not write feed URLs, headers, or response bodies to platform logs.
      console.error(JSON.stringify({ event: 'news_api_error', type: error.name }));
      return json({ error: 'temporarily_unavailable' }, 503, request, env);
    }
  }
};
