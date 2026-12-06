import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const input = new URL('../config.js', import.meta.url);
const output = new URL('./source-catalog.json', import.meta.url);

export async function buildCatalog() {
  const script = await readFile(input, 'utf8');
  const window = {};
  runInNewContext(script, { window, console: {}, wdLog: { info() {} } }, { timeout: 1000 });
  if (!Array.isArray(window.FEEDS) || !window.FEEDS.length) {
    throw new Error('config.js bevat geen nieuwsfeeds');
  }

  const seen = new Set();
  return Array.from(window.FEEDS, feed => {
    const { n: name, lang: language, cat: category, url } = feed;
    const endpoint = new URL(url);
    if (![name, language, category, url].every(value => typeof value === 'string' && value.trim()) ||
        !['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
      throw new Error('Ongeldige bron in config.js: ' + name);
    }
    const id = createHash('sha256').update(JSON.stringify([name, language, category, url]))
      .digest('hex').slice(0, 24);
    if (seen.has(id)) throw new Error('Dubbele bron: ' + name);
    seen.add(id);
    return { id, name, language, category, url };
  });
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const serialized = JSON.stringify(await buildCatalog(), null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (await readFile(output, 'utf8') !== serialized) {
      throw new Error('Genereer source-catalog.json opnieuw vanuit config.js');
    }
  } else {
    await writeFile(output, serialized);
  }
}
