const assert = require('node:assert/strict');
const { test } = require('node:test');
const { channelMetadata, providerUrl, streamUrl, catalogPath } = require('../media-support.js');

test('strips credentials and legacy playback URLs from cached IPTV channels', () => {
  assert.deepEqual(channelMetadata({
    id: 42, name: 'Voorbeeld', group: 'Nieuws', logo: 'https://provider.example/logo.png',
    url: 'https://provider.example/live/secret/private/42.m3u8', password: 'private'
  }), { id: '42', name: 'Voorbeeld', group: 'Nieuws', logo: 'https://provider.example/logo.png' });
  assert.equal(channelMetadata({ id: '../stream' }), null);
});

test('builds IPTV playback URLs with isolated credential segments', () => {
  assert.equal(streamUrl('https://provider.example/sub/', 'account/a', 'test?#', { id: '42' }),
    'https://provider.example/sub/live/account%2Fa/test%3F%23/42.m3u8');
  assert.equal(streamUrl('https://provider.example', 'account', '', { id: '42' }), '');
  assert.equal(providerUrl('https://user:pass@provider.example'), null);
  assert.equal(providerUrl('https://provider.example?ignored=1'), null);
});

test('combines Cinemeta search, genres and page cursors in one extra parameter segment', () => {
  assert.equal(catalogPath('movie/top', '', 0), '/catalog/movie/top.json');
  assert.equal(catalogPath('series/top/genre=Comedy', '', 100), '/catalog/series/top/genre=Comedy&skip=100.json');
  assert.equal(catalogPath('movie/top', 'A & B', 100), '/catalog/movie/top/search=A%20%26%20B&skip=100.json');
});
