// Mailt de inschrijvers als de statuspagina een storing meet, en nog een keer als alles weer werkt.
// Dit draait bij GitHub, dus ook als onze eigen server plat ligt.
// Het logboek van deze taak is openbaar: zet er nooit adressen of antwoorden van anderen in.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const PORTAAL = 'https://mijn.stavanto.nl', PAGINA = 'https://status.stavanto.nl/';
const AFZENDERS = ['noreply@stavanto.nl', 'hallo@stavanto.nl'];
// Microsoft laat ongeveer 30 mails per minuut toe, en deze taak stopt na 10 minuten. De rest gaat de volgende keer.
const PER_KEER = 100;

// De lijst, de lopende storing en mails die nog weg moeten staan versleuteld in de cache van GitHub Actions.
// De sleutel komt uit het geheim van Microsoft. Verandert dat, dan begint de stand opnieuw.
const slot = geheim => Buffer.from(hkdfSync('sha256', geheim, 'stavanto-status', 'inschrijvers', 32));
export function sluitOp(stand, geheim) {
  const nonce = randomBytes(12), c = createCipheriv('aes-256-gcm', slot(geheim), nonce);
  const dicht = Buffer.concat([c.update(JSON.stringify(stand), 'utf8'), c.final()]);
  return Buffer.concat([nonce, c.getAuthTag(), dicht]);
}
export function maakOpen(pakket, geheim) {
  const d = createDecipheriv('aes-256-gcm', slot(geheim), pakket.subarray(0, 12));
  d.setAuthTag(pakket.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(pakket.subarray(28)), d.final()]).toString('utf8'));
}
export async function leesStand({ STAND_BESTAND: pad, MS_GEHEIM: geheim } = process.env) {
  if (!pad || !geheim) return null;
  try { return maakOpen(await readFile(pad), geheim); } catch { return null; }
}

// GitHub ondertekent een bewijs dat dit echt deze repository is. Daarmee geeft het portaal de lijst.
export async function haalLezers(env = process.env, haal = fetch) {
  const bewijs = await haal(`${env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(PORTAAL)}`, { headers: { authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` }, signal: AbortSignal.timeout(15000) });
  if (!bewijs.ok) throw new Error(`GitHub geeft geen bewijs (${bewijs.status})`);
  const r = await haal(`${PORTAAL}/status/lezers`, { headers: { authorization: `Bearer ${(await bewijs.json()).value}` }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`het portaal geeft ${r.status}`);
  const lijst = await r.json();
  if (!Array.isArray(lijst) || !lijst.every(l => typeof l?.mail === 'string' && typeof l?.sleutel === 'string')) throw new Error('het portaal geeft geen lijst');
  return lijst.map(({ mail, sleutel }) => ({ mail, sleutel }));
}

const namen = lijst => new Intl.ListFormat('nl').format(lijst);
const moment = t => new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(t));

// Een storing of onderhoud uit het portaal is daar al gemaild. Hosting raakt alles.
const gemeld = (meldingen, id, tijd) => meldingen.some(m => String(m.id).startsWith('p') && m.soort !== 'bericht' && [null, undefined, 'hosting', id].includes(m.dienst) && m.begin <= tijd && tijd <= (m.einde ?? tijd));

/** Vergelijkt de meting met de vorige stand en geeft de nieuwe stand met de mails die weg moeten. */
export function beslis(stand, { bijgewerkt: tijd, diensten, meldingen = [] }) {
  const lopend = { ...stand.lopend }, post = [];
  const naam = id => diensten.find(d => d.id === id)?.naam ?? lopend[id];
  const nieuw = diensten.filter(d => d.status === 'storing' && !lopend[d.id] && !gemeld(meldingen, d.id, tijd)).map(d => d.id);
  const goed = Object.keys(lopend).filter(id => ['goed', 'traag'].includes(diensten.find(d => d.id === id)?.status));
  const zet = (titel, tekst) => { for (const { mail } of stand.lezers) post.push({ mail, titel, tekst, pogingen: 0 }); };
  if (goed.length) {
    const terug = goed.map(naam);
    for (const id of goed) delete lopend[id];
    const nog = Object.keys(lopend).map(naam);
    zet(`Opgelost: ${namen(terug)} werkt weer`, `Onze automatische controle ziet sinds ${moment(tijd)} dat ${namen(terug)} weer werkt.${nog.length ? `\n\nNog niet goed bereikbaar: ${namen(nog)}.` : ''}`);
  }
  if (nieuw.length) {
    zet(`Storing: ${namen(nieuw.map(naam))} niet goed bereikbaar`, `Onze automatische controle zag dit op ${moment(tijd)}. Je krijgt weer een mail als het is opgelost.`);
    for (const id of nieuw) lopend[id] = naam(id);
  }
  return { ...stand, lopend, post: [...(stand.post ?? []), ...post] };
}

const veilig = s => String(s).replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`);
export function maakHtml({ titel, tekst, sleutel }) {
  const letter = "font-family:Onest,'Segoe UI',Helvetica,Arial,sans-serif";
  const inhoud = tekst.split('\n\n').map(a => `<p style="margin:0 0 18px">${veilig(a)}</p>`).join('');
  return `<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${veilig(titel)}</title></head>
<body style="margin:0;padding:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:12px 0 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;text-align:left">
<tr><td bgcolor="#4B2BFF" style="background:#4B2BFF;border-radius:36px 0 0 0;padding:28px 32px;${letter};font-size:23px;line-height:34px;font-weight:700;color:#ffffff">Stavanto</td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;padding:36px 32px 22px;${letter};font-size:17px;line-height:27px;color:#0C0C0E">
<h1 style="margin:0 0 18px;font-size:28px;line-height:34px;font-weight:700;color:#0C0C0E">${veilig(titel)}</h1>${inhoud}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td bgcolor="#4B2BFF" style="background:#4B2BFF;border-radius:26px"><a href="${PAGINA}" style="display:inline-block;padding:15px 28px;${letter};font-size:17px;line-height:22px;font-weight:600;color:#ffffff;text-decoration:none">Bekijk de statuspagina</a></td></tr></table>
<p style="margin:0 0 14px"><a href="${PORTAAL}/statusmail/${encodeURIComponent(sleutel)}" style="color:#4B2BFF;font-weight:600">Afmelden voor deze mails</a></p>
<p style="margin:26px 0 14px">Groet,<br>Stavanto</p></td></tr></table></td></tr></table></body></html>`;
}

// Microsoft Graph: https://learn.microsoft.com/en-us/graph/api/user-sendmail
export function maakPost({ MS_TENANT: tenant, MS_APP: app, MS_GEHEIM: geheim }, haal = fetch, wacht = s => new Promise(klaar => setTimeout(klaar, s * 1000))) {
  let pas;
  const haalPas = async () => {
    const r = await haal(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method: 'POST', signal: AbortSignal.timeout(20000),
      body: new URLSearchParams({ client_id: app, client_secret: geheim, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
    });
    if (!r.ok) throw new Error(`Microsoft weigert de app (${r.status})`);
    return (await r.json()).access_token;
  };
  return async (aan, onderwerp, inhoud) => {
    pas ??= await haalPas();
    let status;
    for (const van of AFZENDERS) {
      const vraag = () => haal(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(van)}/sendMail`, {
        method: 'POST', signal: AbortSignal.timeout(20000), headers: { authorization: `Bearer ${pas}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: { subject: onderwerp, body: { contentType: 'HTML', content: inhoud }, toRecipients: [{ emailAddress: { address: aan } }], replyTo: [{ emailAddress: { address: 'hallo@stavanto.nl' } }] }, saveToSentItems: false }),
      });
      let r = await vraag();
      if (r.status === 429) { await wacht(Math.min(Number(r.headers.get('retry-after')) || 30, 60)); r = await vraag(); }
      if (r.ok) return;
      status = r.status;
      if (![403, 404].includes(status)) break; // Alleen als dit postvak niet bestaat of niet mag, proberen we het volgende.
    }
    throw new Error(`Microsoft verstuurt de mail niet (${status})`);
  };
}

/** Verstuurt wat klaarstaat. Wat mislukt, blijft staan voor de volgende keer, tot tien keer toe. */
export async function verstuur(stand, stuur) {
  const sleutels = new Map(stand.lezers.map(l => [l.mail, l.sleutel])), over = [];
  let weg = 0, mis = 0, opRij = 0;
  for (const p of stand.post) {
    if (!sleutels.has(p.mail)) continue; // Intussen afgemeld.
    if (weg + mis >= PER_KEER || opRij >= 3) { over.push(p); continue; }
    try { await stuur(p.mail, p.titel, maakHtml({ ...p, sleutel: sleutels.get(p.mail) })); weg++; opRij = 0; }
    catch (e) { mis++; opRij++; console.warn(`Mail niet verstuurd: ${/^Microsoft /.test(e.message) ? e.message : 'geen verbinding'}`); if (p.pogingen < 9) over.push({ ...p, pogingen: p.pogingen + 1 }); }
  }
  return { stand: { ...stand, post: over }, weg, mis };
}

async function start(env = process.env) {
  if (!(env.MS_TENANT && env.MS_APP && env.MS_GEHEIM)) return console.log('Mailen staat uit: MS_TENANT, MS_APP en MS_GEHEIM zijn niet ingevuld.');
  const stuur = maakPost(env);
  if (env.TESTMAIL) {
    await stuur('hallo@stavanto.nl', 'Test van de statusmails', maakHtml({ titel: 'Test van de statusmails', tekst: 'Deze mail komt van GitHub. Het versturen werkt.', sleutel: 'test' }));
    return console.log('De testmail is verstuurd.');
  }
  const oud = await leesStand(env);
  let lezers;
  try { lezers = await haalLezers(env); } catch (e) { console.warn(`De lijst met inschrijvers is niet opgehaald: ${/^(GitHub|het portaal) /.test(e.message) ? e.message : 'geen verbinding'}`); }
  if (!lezers && !oud) return console.warn('Er is nog geen lijst met inschrijvers.');
  const status = JSON.parse(await readFile(new URL('../pagina/status.json', import.meta.url), 'utf8'));
  let stand = { lopend: {}, post: [], ...oud, lezers: lezers ?? oud.lezers };
  // Zonder `mailt` mailt het portaal nog. Dan bewaren we alleen de lijst.
  if (status.mailt) stand = beslis(stand, status);
  const uit = await verstuur(stand, stuur);
  await mkdir(dirname(env.STAND_BESTAND), { recursive: true });
  await writeFile(env.STAND_BESTAND, sluitOp(uit.stand, env.MS_GEHEIM));
  console.log(`Statusmails verstuurd: ${uit.weg}. Mislukt: ${uit.mis}.`);
  if (uit.mis) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await start();
