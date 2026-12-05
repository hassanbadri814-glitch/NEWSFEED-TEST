import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../source-catalog.json' with { type: 'json' };
import { buildCatalog } from '../generate-catalog.mjs';
import { fetchSource, parseFeed } from '../feed.mjs';
import worker, { syncNews } from '../worker.mjs';
import { claimSources, registerSources, saveResult, nextFetchAt } from '../store.mjs';

const schema = await Promise.all(['0001_news.sql', '0002_feed.sql'].map(path =>
  readFile(new URL('../migrations/' + path, import.meta.url), 'utf8')));
const now = Date.parse('2026-12-05T12:00:00Z');

function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const migration of schema) sqlite.exec(migration);
  return {
    prepare(sql) {
      function statement(values = []) {
        const indexes = [];
        const positional = sql.replace(/\?(\d+)/g, (_, index) => {
          indexes.push(Number(index) - 1);
          return '?';
        });
        const parameters = indexes.length ? indexes.map(index => values[index]) : values;
        const prepared = sqlite.prepare(positional);
        return {
          bind: (...bound) => statement(bound),
          all: () => ({ results: prepared.all(...parameters) }),
          run: () => prepared.run(...parameters)
        };
      }
      return statement();
    },
    batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.all());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => sqlite.close()
  };
}

function fixture(title) {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title>
  <item><title>${title}</title><link>https://publication.example/verhaal?utm_source=demo</link>
  <source>Redactie</source><pubDate>Sat, 5 Dec 2026 10:00:00 GMT</pubDate>
  <description><![CDATA[<b>Beschrijving</b>]]></description></item></channel></rss>`;
}

function request(path, db, options = {}) {
  return worker.fetch(new Request('https://worker.example' + path, options), {
    NEWS_DB: db, NEWS_ALLOWED_ORIGIN: 'https://wardesk.pages.dev'
  });
}

test('retains the complete configured catalogue and exposes pending sources', async () => {
  assert.deepEqual(catalog, await buildCatalog());
  assert.equal(new Set(catalog.map(source => source.id)).size, catalog.length);
  const db = database();
  try {
    const response = await request('/v1/sources', db, { headers: { Origin: 'https://wardesk.pages.dev' } });
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://wardesk.pages.dev');
    const { sources } = await response.json();
    assert.equal(sources.length, catalog.length);
    assert.ok(sources.every(source => source.last_result === 'pending'));
  } finally { db.close(); }
});

test('parses RSS, Atom and JSON without exposing markup or introducing unreported dates', () => {
  const rss = parseFeed(fixture('Onderzoek &amp; onderwijs'), catalog[0], now);
  assert.equal(rss[0].title, 'Onderzoek & onderwijs');
  assert.equal(rss[0].publisher, 'Redactie');
  assert.equal(rss[0].canonical_url, 'https://publication.example/verhaal');
  assert.equal(rss[0].summary, 'Beschrijving');
  const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Titel</title>' +
    '<link rel="self" href="/self"/><link rel="alternate" href="/story"/><updated>2026-12-05T05:00:00Z</updated></entry></feed>';
  const entries = parseFeed(atom, { name: 'Voorbeeld', url: 'https://publication.example/atom' }, now);
  assert.equal(entries[0].canonical_url, 'https://publication.example/story');
  assert.equal(entries[0].published_at, null);
  assert.equal(entries[0].source_updated_at, Date.parse('2026-12-05T05:00:00Z'));
  const json = parseFeed(JSON.stringify({ items: [{
    title: 'JSON-artikel', url: 'https://publication.example/json', date_published: '2026-12-05T09:00:00Z'
  }] }), catalog[0], now);
  assert.equal(json[0].published_at, Date.parse('2026-12-05T09:00:00Z'));
  assert.throws(() => parseFeed('<!DOCTYPE rss [<!ENTITY x "voorbeeld">]><rss/>', catalog[0], now), /invalid_feed/);
  assert.throws(() => parseFeed('<html/>', catalog[0], now), /invalid_feed/);
});

test('honors conditional feed requests and refuses unexpected redirect hosts', async () => {
  const source = { name: 'Voorbeeld', url: 'https://news.example/feed', etag: '"abc"' };
  const unchanged = await fetchSource(source, now, async (_url, options) => {
    assert.equal(options.headers['If-None-Match'], '"abc"');
    assert.equal(options.redirect, 'manual');
    return new Response(null, { status: 304 });
  });
  assert.equal(unchanged.status, 'not_modified');
  const refused = await fetchSource(source, now, async url => {
    assert.equal(url, source.url);
    return new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example/other' } });
  });
  assert.equal(refused.status, 'redirect_refused');
  const limited = await fetchSource(source, now, async () =>
    new Response(null, { status: 429, headers: { 'Retry-After': '60' } }));
  assert.equal(limited.retryAfter, 60000);
  assert.equal(nextFetchAt(now, limited.status, 1, limited.retryAfter), now + 12 * 60000);
});

test('runs a full catalogue round without excluding any sources', async () => {
  const db = database();
  const called = new Set();
  try {
    let count = 0;
    for (let run = 0; run < Math.ceil(catalog.length / 12); run++) {
      const result = await syncNews(db, async url => {
        called.add(url);
        return new Response(fixture('Testbericht'), { headers: { 'Content-Type': 'application/rss+xml' } });
      }, () => now);
      count += result.processed;
    }
    assert.equal(count, catalog.length);
    assert.equal(called.size, new Set(catalog.map(source => source.url)).size);
    const { sources } = await (await request('/v1/sources', db)).json();
    assert.ok(sources.every(source => source.last_result === 'ok'));
    const snapshot = await (await request('/v1/articles?limit=5', db)).json();
    assert.equal(snapshot.articles.length, 5);
    assert.equal(snapshot.cursor, catalog.length);
  } finally { db.close(); }
});

test('exposes a balanced recent feed and keeps pending sources visible', async () => {
  const db = database();
  try {
    const active = catalog.slice(0, 2);
    await registerSources(db, active);
    const recent = Date.now() - 60000;
    const older = recent - 4 * 86400000;
    for (const feed of await claimSources(db, recent, 'feed')) {
      const entries = Array.from({ length: 10 }, (_, index) => ({
        title: 'Artikel ' + index, url: 'https://publication.example/' + index,
        date_published: index === 0 ? new Date(older).toISOString() : new Date(recent - index).toISOString()
      }));
      const articles = parseFeed(JSON.stringify({ items: entries }), feed, recent);
      await saveResult(db, feed, 'feed', { status: 'ok', articles }, recent);
    }

    const response = await request('/v1/feed', db);
    assert.equal(response.status, 200);
    const { sources } = await response.json();
    assert.equal(sources.length, catalog.length);
    for (const source of sources.slice(0, 2)) {
      assert.equal(source.last_result, 'ok');
      assert.equal(source.last_success_at, recent);
      assert.deepEqual(source.articles.map(article => article.title),
        ['Artikel 1', 'Artikel 2', 'Artikel 3', 'Artikel 4', 'Artikel 5', 'Artikel 6']);
    }
    assert.equal(sources[2].last_result, 'pending');
    assert.deepEqual(sources[2].articles, []);
  } finally { db.close(); }
});

test('publishes corrections, ignores stale writers and preserves articles during an outage', async () => {
  const db = database();
  try {
    const [feed] = catalog;
    const time = now + 6 * 60000;
    await registerSources(db, [feed]);
    const [old] = await claimSources(db, now, 'old');
    assert.equal((await claimSources(db, now, 'parallel')).length, 0);
    const [fresh] = await claimSources(db, time, 'fresh');
    const result = (title, when) => ({ status: 'ok', articles: parseFeed(fixture(title), feed, when) });
    await saveResult(db, old, 'old', result('Verouderde run', time), time);
    assert.equal((await (await request('/v1/articles', db)).json()).articles.length, 0);
    await saveResult(db, fresh, 'fresh', result('Eerste editie', time), time);
    const initial = await (await request('/v1/articles', db)).json();
    assert.equal(initial.articles[0].title, 'Eerste editie');

    const next = nextFetchAt(time, 'ok', 0);
    const [correct] = await claimSources(db, next, 'correct');
    await saveResult(db, correct, 'correct', result('Gecorrigeerde editie', next), next);
    const changes = await (await request('/v1/changes?after=' + initial.cursor, db)).json();
    assert.equal(changes.articles[0].title, 'Gecorrigeerde editie');
    assert.equal(changes.cursor, initial.cursor + 1);

    const redo = nextFetchAt(next, 'ok', 0);
    const [same] = await claimSources(db, redo, 'same');
    await saveResult(db, same, 'same', result('Gecorrigeerde editie', redo), redo);
    const outage = nextFetchAt(redo, 'ok', 0);
    const [failed] = await claimSources(db, outage, 'failed');
    await saveResult(db, failed, 'failed', { status: 'http_503' }, outage);
    const after = await (await request('/v1/changes?after=' + changes.cursor, db)).json();
    assert.deepEqual(after.articles, []);
    assert.equal((await (await request('/v1/articles', db)).json()).articles[0].title, 'Gecorrigeerde editie');
    assert.equal((await request('/v1/changes?after=-1', db)).status, 400);
  } finally { db.close(); }
});
