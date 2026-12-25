import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { groet, meetAanbieders, meldtGoogle } from '../scripts/aanbieders.mjs';

const A = { id: 'a', naam: 'A', ophalen: 'a:993', versturen: 'a:587' }, B = { id: 'b', naam: 'B', ophalen: 'b:993', versturen: 'b:587' };
const meet = async (werkt, vorige = [], lijst = [A, B]) => (await meetAanbieders(lijst, vorige, { vraag: async x => werkt.includes(x), google: async () => true, pogingen: 1 })).map(m => [m.meting.status, m.extra.uitleg]);
const kende = [{ id: 'a', kent: { ophalen: true, versturen: true } }];

test('een aanbieder is pas stuk als zijn server eerder wel antwoordde', async () => {
  assert.deepEqual(await meet(['a:993', 'a:587', 'b:993']), [['goed', ''], ['goed', '']]);
  assert.equal((await meet(['b:993', 'b:587']))[0][0], 'onbekend');
  assert.deepEqual((await meet(['b:993', 'b:587'], kende))[0], ['storing', 'De mailservers antwoorden niet']);
  assert.deepEqual((await meet(['a:993', 'b:993'], kende))[0], ['storing', 'Mail versturen lukt nu niet']);
});

test('antwoordt niemand, dan is het onze eigen verbinding', async () => {
  assert.deepEqual((await meet([], kende)).map(x => x[0]), ['onbekend', 'onbekend']);
});

test('een storing die Google meldt telt mee, een oude of andere niet', async () => {
  assert.equal((await meet(['a:993', 'a:587'], [], [{ ...A, bron: 'google' }]))[0][0], 'storing');
  const vraag = i => meldtGoogle(async () => Response.json([{ status_impact: 'SERVICE_OUTAGE', affected_products: [{ title: 'Gmail' }], ...i }]));
  assert.equal(await vraag({}), true);
  assert.equal(await vraag({ end: '2026-01-01' }), false);
  assert.equal(await vraag({ affected_products: [{ title: 'Google Meet' }] }), false);
  assert.equal(await meldtGoogle(async () => { throw new Error('weg'); }), false);
});

test('de groet van een mailserver', async t => {
  const start = tekst => new Promise(k => { const s = net.createServer(l => { l.on('error', () => {}); if (tekst) l.write(tekst); }).listen(0, '127.0.0.1', () => k(`127.0.0.1:${s.address().port}`)); t.after(() => s.close()); });
  assert.equal(await groet(await start('220 klaar\r\n')), true);
  assert.equal(await groet(await start('554 geweigerd\r\n')), false);
  assert.equal(await groet(await start(''), { geduld: 100 }), false);
  assert.equal(await groet('127.0.0.1:1'), false);
});

test('de lijst klopt en heeft elke dienst maar één keer', () => {
  const lijst = JSON.parse(readFileSync(new URL('../aanbieders.json', import.meta.url), 'utf8'));
  assert.equal(new Set(lijst.map(a => a.id)).size, lijst.length);
  for (const a of lijst) { assert.match(a.id, /^[a-z0-9-]+$/); assert.match(a.ophalen, /^[a-z0-9.-]+:993$/); assert.match(a.versturen, /^[a-z0-9.-]+:587$/); }
});
