import test from 'node:test';
import assert from 'node:assert/strict';
import { controleerLijst, maakFeed, maakMelding, maakPlaatje, meet, meetServer, werkBij } from '../scripts/controleer.mjs';

const dienst = { id: 'website', naam: 'Website' };

test('een werkende site telt als goed', async () => {
  const r = await meet('https://x', async () => new Response('ok'));
  assert.equal(r.status, 'goed');
});

test('een foutcode telt als storing', async () => {
  const r = await meet('https://x', async () => new Response('', { status: 500 }), 1);
  assert.deepEqual(r, { status: 'storing', ms: null });
});

test('metingen van dezelfde dag worden opgeteld', () => {
  let d = werkBij(undefined, dienst, { status: 'goed', ms: 10 }, '2027-01-01');
  d = werkBij(d, dienst, { status: 'storing', ms: null }, '2027-01-01');
  assert.deepEqual(d.dagen, [{ datum: '2027-01-01', metingen: 2, goed: 1 }]);
});

test('er blijven hooguit 90 dagen bewaard', () => {
  const dagen = Array.from({ length: 90 }, (_, i) => ({ datum: `dag-${i}`, metingen: 1, goed: 1 }));
  const d = werkBij({ dagen }, dienst, { status: 'goed', ms: 1 }, 'nieuw');
  assert.equal(d.dagen.length, 90);
  assert.equal(d.dagen.at(-1).datum, 'nieuw');
});

test('reacties van onbekenden komen niet op de statuspagina', () => {
  const issue = { number: 1, title: 'T', body: 'begin', state: 'open', labels: [{ name: 'storing' }, { name: 'website' }], created_at: 'a', closed_at: null };
  const m = maakMelding(issue, [
    { author_association: 'NONE', created_at: 'b', body: 'spam' },
    { author_association: 'OWNER', created_at: 'c', body: 'opgelost' },
  ], [dienst]);
  assert.deepEqual(m.updates.map(u => u.tekst), ['opgelost', 'begin']);
  assert.equal(m.dienst, 'website');
});

test('tekst in plaatje en feed kan geen code worden', () => {
  assert.ok(!maakPlaatje('<script>', 'goed').includes('<script>'));
  assert.ok(!maakFeed([{ id: 1, titel: '<b>', open: true, begin: 'x', updates: [] }], 'https://s/').includes('<b>'));
});

test('websites van klanten worden geweigerd', () => {
  controleerLijst([{ naam: 'Eigen', url: 'https://portaal.stavanto.nl/' }]);
  for (const url of ['https://klant.nl/', 'https://nepstavanto.nl/']) assert.throws(() => controleerLijst([{ naam: 'Klant', url }]));
});

test('de stand van de server komt uit xCloud, en zonder antwoord is het geen storing', async () => {
  const vraag = (lijst, server, status = 200) => meetServer({ sleutel: 's', server }, async (url, o) => {
    assert.equal(o.headers.authorization, 'Bearer s');
    return Response.json({ data: { items: lijst } }, { status });
  }).then(m => m.status);
  assert.equal(await vraag([{ uuid: 'a', is_connected: true }]), 'goed');
  assert.equal(await vraag([{ uuid: 'a', state: 'Disconnected' }]), 'storing');
  assert.equal(await vraag([{ uuid: 'a', is_connected: true }, { uuid: 'b', is_connected: false }], 'b'), 'storing');
  assert.equal(await vraag([{ uuid: 'a' }, { uuid: 'b' }]), 'onbekend');
  assert.equal(await vraag([{ uuid: 'a' }]), 'onbekend');
  assert.equal(await vraag([], undefined, 401), 'onbekend');
  const dagen = [{ datum: 'd', metingen: 1, goed: 1 }];
  assert.deepEqual(werkBij({ dagen }, dienst, { status: 'onbekend', ms: null }, 'e').dagen, dagen);
});

test('meldingen uit het portaal blijven staan als het portaal niet antwoordt', async () => {
  const { haalPortaal } = await import('../scripts/controleer.mjs');
  const oud = [{ id: 'p1', titel: 'Onderhoud' }, { id: 7, titel: 'Van GitHub' }];
  assert.deepEqual(await haalPortaal(oud, async () => { throw new Error('weg'); }), [oud[0]]);
  assert.deepEqual(await haalPortaal(oud, async () => new Response('[]')), []);
});
