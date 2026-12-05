const MINUTE = 60000;
const NORMAL_INTERVAL = 40 * MINUTE;
const LEASE_DURATION = 5 * MINUTE;
const MAX_BATCH = 12;

export function nextFetchAt(now, status, failures, retryAfter = 0) {
  if (status === 'ok' || status === 'not_modified') return now + NORMAL_INTERVAL;
  const backoff = Math.min(6 * 60 * MINUTE, 6 * MINUTE * 2 ** Math.min(failures, 6));
  return now + Math.max(backoff, Math.min(24 * 60 * MINUTE, retryAfter));
}

export async function registerSources(db, catalog) {
  const serialized = JSON.stringify(catalog);
  await db.batch([
    db.prepare(`
      INSERT INTO news_sources (id, name, language, category, url)
      SELECT json_extract(value, '$.id'), json_extract(value, '$.name'),
        json_extract(value, '$.language'), json_extract(value, '$.category'), json_extract(value, '$.url')
      FROM json_each(?) WHERE 1
      ON CONFLICT(id) DO UPDATE SET enabled = 1
      WHERE news_sources.enabled = 0
    `).bind(serialized),
    db.prepare(`
      UPDATE news_sources SET enabled = 0, lease_token = NULL, lease_until = 0
      WHERE enabled = 1 AND id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?))
    `).bind(serialized)
  ]);
}

export async function claimSources(db, now, token) {
  const { results } = await db.prepare(`
    UPDATE news_sources SET lease_token = ?3, lease_until = ?4
    WHERE id IN (
      SELECT id FROM news_sources WHERE enabled = 1 AND next_fetch_at <= ?1 AND lease_until <= ?1
      ORDER BY next_fetch_at, id LIMIT ?2
    )
    RETURNING *
  `).bind(now, MAX_BATCH, token, now + LEASE_DURATION).all();
  return results;
}

export async function saveResult(db, source, token, outcome, now) {
  const healthy = outcome.status === 'ok' || outcome.status === 'not_modified';
  const failures = healthy ? 0 : source.failures + 1;
  const updateSource = db.prepare(`
    UPDATE news_sources SET
      last_checked_at = ?1,
      last_success_at = CASE WHEN ?2 THEN ?1 ELSE last_success_at END,
      last_result = ?3, failures = ?4, next_fetch_at = ?5,
      etag = CASE WHEN ?3 = 'ok' THEN ?6 ELSE etag END,
      last_modified = CASE WHEN ?3 = 'ok' THEN ?7 ELSE last_modified END,
      lease_token = NULL, lease_until = 0
    WHERE id = ?8 AND lease_token = ?9 AND enabled = 1
  `).bind(now, Number(healthy), outcome.status, failures,
    nextFetchAt(now, outcome.status, failures, outcome.retryAfter),
    outcome.etag ?? null, outcome.lastModified ?? null, source.id, token);

  if (outcome.status !== 'ok' || !outcome.articles.length) {
    await updateSource.run();
    return;
  }
  await db.batch([
    db.prepare(`
      INSERT INTO news_articles (source_id, canonical_url, url, title, summary, image_url, publisher,
        published_at, source_updated_at, first_seen_at, updated_at)
      SELECT ?1, json_extract(value, '$.canonical_url'), json_extract(value, '$.url'),
        json_extract(value, '$.title'), json_extract(value, '$.summary'), json_extract(value, '$.image_url'),
        json_extract(value, '$.publisher'), json_extract(value, '$.published_at'),
        json_extract(value, '$.source_updated_at'), ?2, ?2
      FROM json_each(?3)
      WHERE EXISTS (SELECT 1 FROM news_sources WHERE id = ?1 AND lease_token = ?4 AND enabled = 1)
      ON CONFLICT(source_id, canonical_url) DO UPDATE SET url = excluded.url, title = excluded.title,
        summary = excluded.summary, image_url = excluded.image_url, publisher = excluded.publisher,
        published_at = COALESCE(excluded.published_at, news_articles.published_at),
        source_updated_at = COALESCE(excluded.source_updated_at, news_articles.source_updated_at),
        updated_at = excluded.updated_at
      WHERE excluded.title IS NOT news_articles.title OR excluded.summary IS NOT news_articles.summary
        OR excluded.image_url IS NOT news_articles.image_url OR excluded.publisher IS NOT news_articles.publisher
        OR (excluded.published_at IS NOT NULL AND excluded.published_at IS NOT news_articles.published_at)
        OR (excluded.source_updated_at IS NOT NULL AND excluded.source_updated_at IS NOT news_articles.source_updated_at)
    `).bind(source.id, now, JSON.stringify(outcome.articles), token),
    updateSource
  ]);
}

export async function latestArticles(db, limit) {
  const [articles, checkpoint] = await db.batch([
    db.prepare(`
      SELECT a.*, s.name AS source, s.language, s.category
      FROM news_articles a JOIN news_sources s ON s.id = a.source_id
      WHERE s.enabled = 1
      ORDER BY COALESCE(a.published_at, a.first_seen_at) DESC, a.source_id, a.canonical_url
      LIMIT ?
    `).bind(limit),
    db.prepare('SELECT COALESCE(MAX(revision), 0) AS cursor FROM news_revisions')
  ]);
  return { articles: articles.results, cursor: checkpoint.results[0].cursor };
}

export async function articleChanges(db, after, limit) {
  const { results } = await db.prepare(`
    SELECT r.revision, a.*, s.name AS source, s.language, s.category
    FROM news_revisions r
      JOIN news_articles a USING (source_id, canonical_url)
      JOIN news_sources s ON s.id = r.source_id
    WHERE r.revision > ? AND s.enabled = 1
    ORDER BY r.revision LIMIT ?
  `).bind(after, limit + 1).all();
  const hasMore = results.length > limit;
  const articles = results.slice(0, limit);
  return { articles, cursor: articles.at(-1)?.revision ?? after, hasMore };
}

export async function sourceHealth(db) {
  const { results } = await db.prepare(`
    SELECT id, name, language, category, last_checked_at, last_success_at, last_result, failures
    FROM news_sources WHERE enabled = 1 ORDER BY name, id
  `).all();
  return results;
}

export async function feedSnapshot(db, now) {
  const { results } = await db.prepare(`
    SELECT s.id, s.last_checked_at, s.last_success_at, s.last_result, s.failures,
      (SELECT json_group_array(json_object(
        'url', url, 'title', title, 'summary', substr(summary, 1, 300),
        'image_url', image_url, 'publisher', publisher, 'published_at', published_at
      )) FROM (
        SELECT url, title, summary, image_url, publisher, published_at
        FROM news_articles
        WHERE source_id = s.id AND COALESCE(published_at, first_seen_at) >= ?1
        ORDER BY COALESCE(published_at, first_seen_at) DESC, canonical_url
        LIMIT 6
      )) AS articles
    FROM news_sources s WHERE s.enabled = 1
  `).bind(now - 3 * 24 * 60 * MINUTE).all();
  return results;
}
