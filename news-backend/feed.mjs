import { XMLParser, XMLValidator } from 'fast-xml-parser';
import provenance from '../news-provenance.js';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 40;
const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: false
});

function array(value) {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

function text(value) {
  if (typeof value !== 'string') value = value?.['#text'] || '';
  return String(value).replace(/<[^>]*>/g, ' ')
    .replace(/&(amp|quot|apos|lt|gt|nbsp);/g, (_, entity) =>
      ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' })[entity])
    .replace(/\s+/g, ' ').trim();
}

function safeUrl(value, base) {
  if (typeof value !== 'string' || !value.trim() || (!base && !/^https?:\/\//i.test(value))) return '';
  try {
    const url = new URL(value, base);
    return provenance.articleKey(url.href) ? url.href : '';
  } catch {
    return '';
  }
}

function timestamp(value) {
  if (typeof value === 'string') {
    const time = Date.parse(value);
    return Number.isSafeInteger(time) ? time : null;
  }
  return Number.isSafeInteger(value) && value > 0 ? (value < 1e11 ? value * 1000 : value) : null;
}

function articleLink(item) {
  const links = array(item.link);
  const alternate = links.find(link => link?.['@_href'] && (!link['@_rel'] || link['@_rel'] === 'alternate'));
  return alternate?.['@_href'] || text(links.find(link => typeof link === 'string' || link?.['#text'])) ||
    item.url || text(item.guid) || text(item.id);
}

export function parseFeed(body, source, now) {
  const trimmed = body.trim();
  let items;
  if (trimmed.startsWith('<')) {
    if (/<!DOCTYPE|<!ENTITY/i.test(trimmed) || XMLValidator.validate(trimmed) !== true) {
      throw new Error('invalid_feed');
    }
    const document = parser.parse(trimmed);
    if (!document.rss?.channel && !document.feed && !document.RDF) throw new Error('invalid_feed');
    items = array(document.rss?.channel?.item || document.feed?.entry || document.RDF?.item);
  } else {
    const document = JSON.parse(trimmed);
    items = Array.isArray(document) ? document : document?.items ?? document?.entries ?? document?.data?.items;
    if (!Array.isArray(items)) throw new Error('invalid_feed');
  }
  const articles = new Map();
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = { ...raw, ...raw.fields, ...raw._source };
    const title = text(item.title || item.name || item.headline).slice(0, 400);
    const url = safeUrl(articleLink(item), source.url);
    const canonical_url = provenance.articleKey(url);
    if (!title || !canonical_url || articles.has(canonical_url)) continue;
    const published = timestamp(item.pubDate || item.published || item.date_published || item.date);
    const updated = timestamp(item.updated || item.date_modified || item.modified);
    const image = array(item.thumbnail || item.image || item.enclosure)[0];
    const imageUrl = safeUrl(typeof image === 'string' ? image : image?.['@_url'] || image?.url);
    articles.set(canonical_url, {
      canonical_url, url, title,
      summary: text(item.description || item.summary || item.content_text || item.content || item.encoded).slice(0, 1200),
      publisher: (text(item.publisher || item.source) || source.name).slice(0, 120),
      image_url: imageUrl.startsWith('https:') ? imageUrl : null,
      published_at: published !== null && published <= now + 5 * 60000 ? published : null,
      source_updated_at: updated !== null && updated <= now + 5 * 60000 ? updated : null
    });
    if (articles.size >= MAX_ENTRIES) break;
  }
  if (items.length && articles.size === 0) throw new Error('invalid_feed');
  return [...articles.values()];
}

async function bodyText(response) {
  if (!response.body) throw new Error('invalid_feed');
  const reader = response.body.getReader();
  if (Number(response.headers.get('Content-Length')) > MAX_BYTES) {
    await reader.cancel();
    throw new Error('too_large');
  }
  const data = new Uint8Array(MAX_BYTES);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.byteLength > MAX_BYTES) {
        await reader.cancel();
        throw new Error('too_large');
      }
      data.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const header = response.headers.get('Content-Type') || '';
  const preamble = new TextDecoder().decode(data.subarray(0, Math.min(256, length)));
  const charset = header.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] ||
    preamble.match(/<\?xml[^>]+encoding=["']([^"']+)/i)?.[1] || 'utf-8';
  let decoder;
  try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
  return decoder.decode(data.subarray(0, length));
}

const domain = host => host.toLowerCase().replace(/^www\./, '');

export async function fetchSource(source, now, fetcher = fetch) {
  let url = new URL(source.url);
  const allowed = domain(url.hostname);
  const signal = AbortSignal.timeout(10000);
  const headers = { Accept: 'application/rss+xml, application/atom+xml, application/feed+json, application/xml, application/json',
    'User-Agent': 'WAR-DESK-News/1.0' };
  if (source.etag) headers['If-None-Match'] = source.etag;
  if (source.last_modified) headers['If-Modified-Since'] = source.last_modified;
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const response = await fetcher(url.href, { headers, signal, redirect: 'manual' });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('Location');
        await response.body?.cancel();
        if (!location) return { status: 'redirect_refused' };
        const target = new URL(location, url);
        if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password ||
            target.port || domain(target.hostname) !== allowed ||
            (url.protocol === 'https:' && target.protocol !== 'https:')) return { status: 'redirect_refused' };
        url = target;
        continue;
      }
      if (response.status === 304) return { status: 'not_modified' };
      if (!response.ok) {
        await response.body?.cancel();
        const raw = response.headers.get('Retry-After');
        const delay = raw && /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - now;
        return { status: 'http_' + response.status, retryAfter: Number.isFinite(delay) ? delay : 0 };
      }
      const payload = await bodyText(response);
      return {
        status: 'ok',
        etag: response.headers.get('ETag')?.slice(0, 512) || null,
        lastModified: response.headers.get('Last-Modified')?.slice(0, 512) || null,
        articles: parseFeed(payload, { ...source, url: url.href }, now)
      };
    }
    return { status: 'redirect_refused' };
  } catch (error) {
    if (signal.aborted) return { status: 'timeout' };
    if (error.message === 'too_large') return { status: 'too_large' };
    return { status: error instanceof SyntaxError || error.message === 'invalid_feed' ? 'invalid_feed' : 'network_error' };
  }
}
