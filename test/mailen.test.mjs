import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beslis, bewaarPaginas, haalLezers, leesStand, maakHtml, maakOpen, maakPost, sluitOp, verstuur } from '../scripts/mailen.mjs';
import { meetZeker } from '../scripts/controleer.mjs';

const lezers = [{ mail: 'a@example.com', sleutel: 'sa' }, { mail: 'b@example.com', sleutel: 'sb' }];
const meting = (uur, standen, meldingen) => ({ bijgewerkt: `2027-01-01T${uur}:00:00.000Z`, meldingen, diensten: Object.entries(standen).map(([id, status]) => ({ id, naam: { website: 'Website', portaal: 'Klantportaal', hosting: 'Hosting' }[id], status })) });
const leeg = { lezers, lopend: {}, post: [] };
const titels = stand => stand.post.map(p => p.titel);

test('één mail bij het begin van een storing en één bij het einde', () => {
  let s = beslis(leeg, meting('10', { website: 'storing', portaal: 'storing', hosting: 'onbekend' }));
  assert.deepEqual(titels(s), Array(2).fill('Storing: Website en Klantportaal niet goed bereikbaar'));
  s = beslis({ ...s, post: [] }, meting('11', { website: 'storing', portaal: 'onbekend', hosting: 'goed' }));
  assert.deepEqual(titels(s), []);
  s = beslis(s, meting('12', { website: 'storing', portaal: 'traag', hosting: 'goed' }));
  assert.equal(titels(s)[0], 'Opgelost: Klantportaal werkt weer');
  assert.match(s.post[0].tekst, /Nog niet goed bereikbaar: Website/);
  s = beslis({ ...s, post: [] }, meting('13', { website: 'goed', portaal: 'goed', hosting: 'goed' }));
  assert.equal(titels(s)[0], 'Opgelost: Website werkt weer');
  assert.deepEqual(s.lopend, {});
});

test('wat het portaal al meldde, mailen we niet nog eens', () => {
  const onderhoud = { id: 'p1', soort: 'onderhoud', dienst: 'hosting', begin: '2027-01-01T09:30:00.000Z', einde: '2027-01-01T10:30:00.000Z' };
  assert.deepEqual(titels(beslis(leeg, meting('10', { website: 'storing' }, [onderhoud]))), []);
  assert.equal(titels(beslis(leeg, meting('11', { website: 'storing' }, [onderhoud]))).length, 2);
  // Een issue bij GitHub mailt niemand, dus dat houdt de mail niet tegen.
  assert.equal(titels(beslis(leeg, meting('10', { website: 'storing' }, [{ id: 4, dienst: null, begin: '2027-01-01T09:00:00.000Z', einde: null }]))).length, 2);
});

test('de stand is onleesbaar zonder het geheim', async () => {
  const pakket = sluitOp(leeg, 'geheim');
  assert.doesNotMatch(pakket.toString('latin1'), /example/);
  assert.deepEqual(maakOpen(pakket, 'geheim'), leeg);
  assert.throws(() => maakOpen(pakket, 'anders'));
  const pad = join(await mkdtemp(join(tmpdir(), 'stand-')), 'stand.bin');
  assert.equal(await leesStand({ STAND_BESTAND: pad, MS_GEHEIM: 'geheim' }), null);
  await writeFile(pad, pakket);
  assert.deepEqual(await leesStand({ STAND_BESTAND: pad, MS_GEHEIM: 'geheim' }), leeg);
  assert.equal(await leesStand({ STAND_BESTAND: pad, MS_GEHEIM: 'anders' }), null);
});

test('de lijst komt met een bewijs van GitHub uit het portaal', async () => {
  const env = { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github.test/bewijs?x=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 't' }, gevraagd = [];
  const haal = async (url, { headers }) => { gevraagd.push([url, headers.authorization]); return url.startsWith('https://github.test') ? Response.json({ value: 'bewijs' }) : Response.json(lezers); };
  assert.deepEqual(await haalLezers(env, haal), lezers);
  assert.deepEqual(gevraagd, [['https://github.test/bewijs?x=1&audience=https%3A%2F%2Fmijn.stavanto.nl', 'Bearer t'], ['https://mijn.stavanto.nl/status/lezers', 'Bearer bewijs']]);
  await assert.rejects(haalLezers(env, async url => (url.startsWith('https://github') ? Response.json({ value: 'x' }) : new Response('', { status: 502 }))), /502/);
});

test('wat mislukt blijft staan, en wie zich afmeldt krijgt niets meer', async () => {
  const post = ['a@example.com', 'b@example.com', 'weg@example.com'].map(mail => ({ mail, titel: 'T', tekst: 'x', pogingen: 0 })), gehad = [];
  const uit = await verstuur({ ...leeg, post }, async aan => { if (aan[0] === 'b') throw new Error('stuk'); gehad.push(aan); });
  assert.deepEqual(gehad, ['a@example.com']);
  assert.deepEqual(uit.stand.post, [{ mail: 'b@example.com', titel: 'T', tekst: 'x', pogingen: 1 }]);
  assert.deepEqual([uit.weg, uit.mis], [1, 1]);
});

test('bestaat noreply niet als postvak, dan gaat de mail via hallo', async () => {
  const naar = [];
  let druk = true;
  const haal = async url => {
    naar.push(url);
    if (url.includes('login.')) return Response.json({ access_token: 'pas' });
    if (url.includes('noreply')) return new Response('', { status: 404 });
    if (druk) { druk = false; return new Response('', { status: 429, headers: { 'retry-after': '5' } }); }
    return new Response('', { status: 202 });
  };
  const gewacht = [];
  await maakPost({ MS_TENANT: 't', MS_APP: 'a', MS_GEHEIM: 'g' }, haal, async s => gewacht.push(s))('a@example.com', 'T', 'x');
  assert.equal(naar.length, 4);
  assert.match(naar[3], /hallo/);
  assert.deepEqual(gewacht, [5]);
});

test('de mail heeft een afmeldlink en maakt tekst veilig', () => {
  const html = maakHtml({ titel: '<b>', tekst: 'een\n\ntwee', sleutel: 'abc' });
  assert.match(html, /mijn\.stavanto\.nl\/statusmail\/abc"/);
  assert.doesNotMatch(html, /<b>/);
});

test('een hapering van minder dan een minuut telt niet als storing', async () => {
  const om = ['storing', 'goed'];
  assert.equal((await meetZeker(async () => ({ status: om.shift() }), 0)).status, 'goed');
  assert.equal((await meetZeker(async () => ({ status: 'storing' }), 0)).status, 'storing');
});

test('geheimen staan alleen bij de stappen die ze nodig hebben', async () => {
  const w = await readFile(new URL('../.github/workflows/status.yml', import.meta.url), 'utf8');
  assert.equal(w.match(/secrets\.MS_GEHEIM/g).length, 3);
  assert.match(w, /always\(\) && github\.ref == 'refs\/heads\/main'\n\s+run: node scripts\/mailen\.mjs/);
});

test('elke mail is ook een pagina, zonder afmeldlink of adres, en die is na 30 dagen weg', async () => {
  const map = pathToFileURL(`${await mkdtemp(join(tmpdir(), 'pagina-'))}/`), { post } = beslis(leeg, meting('10', { website: 'storing' }));
  assert.equal(post[0].web, 'mail/202701011000-storing.html');
  assert.match(maakHtml({ ...post[0], sleutel: 'abc' }), /status\.stavanto\.nl\/mail\/202701011000-storing\.html/);
  await bewaarPaginas(post, map, new Date('2027-01-01T10:00:00Z'));
  const html = await readFile(new URL(post[0].web, map), 'utf8');
  assert.match(html, /noindex/);
  assert.doesNotMatch(html, /Afmelden|statusmail|example/);
  await bewaarPaginas([], map, new Date('2027-01-30T10:00:00Z')); assert.equal((await readdir(new URL('mail/', map))).length, 1);
  await bewaarPaginas([], map, new Date('2027-02-01T10:00:00Z')); assert.equal((await readdir(new URL('mail/', map))).length, 0);
});
