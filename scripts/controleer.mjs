// Controleert alle diensten uit diensten.json en schrijft het resultaat naar pagina/.
// Meldingen komen uit GitHub-issues met het label "storing".
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { meetAanbieders } from './aanbieders.mjs';
import { leesStand } from './mailen.mjs';

const TRAAG_MS = 2500;
const DAGEN = 90;
const VERTROUWD = ['OWNER', 'MEMBER', 'COLLABORATOR'];

// Deze pagina is openbaar. Websites van klanten horen er niet op, dus alleen eigen adressen mogen.
export function controleerLijst(diensten) {
  for (const { naam, url, bron } of diensten) {
    if (bron === 'xcloud') continue;
    const { hostname } = new URL(url);
    if (hostname !== 'stavanto.nl' && !hostname.endsWith('.stavanto.nl')) throw new Error(`${naam}: alleen adressen van stavanto.nl mogen op de openbare statuspagina`);
  }
  return diensten;
}

export async function meet(url, haal = fetch, pogingen = 2) {
  for (let n = 1; ; n++) {
    const start = performance.now();
    try {
      const r = await haal(url, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'StavantoStatus/1.0' } });
      await r.arrayBuffer();
      const ms = Math.round(performance.now() - start);
      if (r.ok) return { status: ms > TRAAG_MS ? 'traag' : 'goed', ms };
    } catch { /* telt als mislukte poging */ }
    if (n >= pogingen) return { status: 'storing', ms: null };
    await new Promise(klaar => setTimeout(klaar, 3000));
  }
}

// Vraagt xCloud of de server verbonden is. De sleutel heeft alleen read:servers nodig.
// Het logboek van deze taak is openbaar: zet er nooit namen, adressen of antwoorden van xCloud in.
export async function meetServer({ sleutel, server }, haal = fetch) {
  const onbekend = waarom => { console.warn(`xCloud: ${waarom}`); return { status: 'onbekend', ms: null }; };
  let data;
  try {
    const r = await haal('https://app.xcloud.host/api/v1/servers?per_page=100', { signal: AbortSignal.timeout(15000), headers: { authorization: `Bearer ${sleutel}`, accept: 'application/json' } });
    if (!r.ok) return onbekend(`antwoordt met ${r.status}`);
    ({ data } = await r.json());
  } catch { return onbekend('niet bereikbaar'); }
  const lijst = data?.items ?? data?.data ?? (Array.isArray(data) ? data : []);
  const gekozen = server ? lijst.find(s => s.uuid === server) : lijst.length === 1 ? lijst[0] : null;
  if (!gekozen) return onbekend(server ? 'de server uit XCLOUD_SERVER staat niet in de lijst' : `${lijst.length} servers gevonden, vul XCLOUD_SERVER in`);
  const stand = [gekozen.state, gekozen.status].map(s => String(s ?? '').toLowerCase());
  const verbonden = gekozen.is_connected ?? (stand.includes('disconnected') || stand[0] === 'error' ? false : ['success', 'warning'].includes(stand[0]) || null);
  if (verbonden === null) return onbekend(`geen bruikbare stand, wel de velden ${Object.keys(gekozen).join(', ')}`);
  return { status: verbonden ? 'goed' : 'storing', ms: null };
}

// Een storing telt pas als hij er na een minuut nog is. Zo gaat er geen mail uit bij een hapering.
export async function meetZeker(meetEen, pauze = 60000) {
  const eerste = await meetEen();
  if (eerste.status !== 'storing') return eerste;
  await new Promise(klaar => setTimeout(klaar, pauze));
  return meetEen();
}

export function werkBij(vorige, dienst, meting, datum) {
  const dagen = (vorige?.dagen ?? []).map(d => ({ ...d }));
  // Zonder antwoord weten we niets. Dat telt dus niet als storing.
  if (meting.status === 'onbekend') return { id: dienst.id, naam: dienst.naam, ...meting, dagen };
  let vandaag = dagen.find(d => d.datum === datum);
  if (!vandaag) dagen.push(vandaag = { datum, metingen: 0, goed: 0 });
  vandaag.metingen++;
  if (meting.status !== 'storing') vandaag.goed++;
  return { id: dienst.id, naam: dienst.naam, ...meting, dagen: dagen.slice(-DAGEN) };
}

export function maakMelding(issue, reacties, diensten) {
  const labels = issue.labels.map(l => l.name);
  const updates = reacties
    .filter(r => VERTROUWD.includes(r.author_association))
    .map(r => ({ tijd: r.created_at, tekst: r.body }));
  if (issue.body) updates.unshift({ tijd: issue.created_at, tekst: issue.body });
  return {
    id: issue.number, titel: issue.title, open: issue.state === 'open',
    dienst: diensten.find(d => labels.includes(d.id))?.id ?? null,
    begin: issue.created_at, einde: issue.closed_at, updates: updates.reverse(),
  };
}

const veilig = s => String(s).replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`);

export function maakPlaatje(tekst, status) {
  const kleur = { goed: '#19E68C', traag: '#FFC23D', storing: '#FF6B5E', onbekend: '#A5A3B3' }[status];
  const breed = Math.round(46 + tekst.length * 8);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${breed}" height="32" viewBox="0 0 ${breed} 32" role="img" aria-label="${veilig(tekst)}"><path fill="#0C0C0E" d="M16 0H${breed}V16A16 16 0 0 1 ${breed - 16} 32H16A16 16 0 0 1 16 0Z"/><circle cx="19" cy="16" r="5" fill="${kleur}"/><text x="33" y="21" fill="#fff" font-family="Arial,sans-serif" font-size="14">${veilig(tekst)}</text></svg>\n`;
}

export function maakFeed(meldingen, basis) {
  const items = meldingen.map(m => `<entry><id>${basis}#melding-${m.id}</id><title>${veilig(m.open ? m.titel : m.titel + ' (opgelost)')}</title><link href="${basis}"/><updated>${m.updates[0]?.tijd ?? m.begin}</updated><content>${veilig(m.updates[0]?.tekst ?? '')}</content></entry>`);
  const laatst = meldingen.map(m => m.updates[0]?.tijd ?? m.begin).sort().at(-1) ?? '2026-01-01T00:00:00Z';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"><id>${basis}</id><title>Stavanto status</title><link href="${basis}"/><updated>${laatst}</updated><author><name>Stavanto</name></author>${items.join('')}</feed>\n`;
}

async function haalMeldingen(diensten, vorige) {
  const { GITHUB_REPOSITORY: repo, GITHUB_TOKEN: sleutel } = process.env;
  if (!repo || !sleutel) return vorige;
  const api = async pad => {
    const r = await fetch(`https://api.github.com/repos/${repo}/${pad}`, { headers: { authorization: `Bearer ${sleutel}`, accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error(`GitHub gaf ${r.status} op ${pad}`);
    return r.json();
  };
  try {
    const issues = (await api('issues?labels=storing&state=all&per_page=20')).filter(i => !i.pull_request);
    return await Promise.all(issues.map(async i => maakMelding(i, i.comments ? await api(`issues/${i.number}/comments?per_page=100`) : [], diensten)));
  } catch (fout) {
    console.warn('Meldingen ophalen lukte niet, de vorige blijven staan:', fout.message);
    return vorige;
  }
}

// Storingen en onderhoud uit het klantportaal. Is dat niet bereikbaar, dan blijven de vorige staan.
export async function haalPortaal(vorige, haal = fetch) {
  try {
    const r = await haal('https://mijn.stavanto.nl/status/meldingen.json', { signal: AbortSignal.timeout(15000) });
    const lijst = await r.json();
    if (!r.ok || !Array.isArray(lijst)) throw new Error(r.status);
    return lijst;
  } catch (fout) {
    console.warn('Meldingen uit het portaal ophalen lukte niet:', fout.message);
    return vorige.filter(m => String(m.id).startsWith('p'));
  }
}

async function start() {
  const map = new URL('../pagina/', import.meta.url);
  const { XCLOUD_TOKEN: sleutel, XCLOUD_SERVER: server } = process.env;
  // Zolang er geen sleutel is, staat de server niet op de pagina.
  const diensten = controleerLijst(JSON.parse(await readFile(new URL('../diensten.json', import.meta.url), 'utf8'))).filter(d => d.bron !== 'xcloud' || sleutel);
  const vorige = await readFile(new URL('status.json', map), 'utf8').then(JSON.parse).catch(() => ({ diensten: [], meldingen: [] }));
  const nu = new Date().toISOString();
  const gemeten = await Promise.all(diensten.map(async d =>
    werkBij(vorige.diensten.find(v => v.id === d.id), d, await meetZeker(() => (d.bron === 'xcloud' ? meetServer({ sleutel, server }) : meet(d.url))), nu.slice(0, 10))));
  const mail = (await meetAanbieders(JSON.parse(await readFile(new URL('../aanbieders.json', import.meta.url), 'utf8')), vorige.aanbieders ?? []))
    .map(({ dienst, meting, extra }) => ({ ...werkBij(vorige.aanbieders?.find(v => v.id === dienst.id), dienst, meting, nu.slice(0, 10)), ...extra }));
  const [portaal, github] = await Promise.all([haalPortaal(vorige.meldingen), haalMeldingen(diensten, vorige.meldingen.filter(m => !String(m.id).startsWith('p')))]);
  // Het portaal leest dit: mailen wij zelf, dan doet het portaal dat niet ook.
  const mailt = Boolean((await leesStand())?.lezers);
  const meldingen = [...portaal, ...github].sort((a, b) => (a.begin < b.begin ? 1 : -1));

  await mkdir(new URL('plaatje/', map), { recursive: true });
  const woord = { goed: 'werkt', traag: 'is traag', storing: 'heeft een storing', onbekend: 'is niet gemeten' };
  await Promise.all([
    writeFile(new URL('status.json', map), JSON.stringify({ bijgewerkt: nu, mailt, diensten: gemeten, aanbieders: mail, meldingen }, null, 1) + '\n'),
    writeFile(new URL('feed.xml', map), maakFeed(meldingen, 'https://status.stavanto.nl/')),
    ...gemeten.map(d => writeFile(new URL(`plaatje/${d.id}.svg`, map), maakPlaatje(`${d.naam} ${woord[d.status]}`, d.status))),
  ]);
  for (const d of [...gemeten, ...mail]) console.log(`${d.naam}: ${d.status}${d.ms === null ? '' : ` (${d.ms} ms)`}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await start();
