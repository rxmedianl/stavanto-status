// Mailt de inschrijvers als de statuspagina een storing meet, en nog een keer als alles weer werkt.
// Dit draait bij GitHub, dus ook als onze eigen server plat ligt.
// Het logboek van deze taak is openbaar: zet er nooit adressen of antwoorden van anderen in.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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

// Elke mail staat ook als pagina op de statuspagina, zonder iets over de ontvanger.
const mailpad = (tijd, titel) => `mail/${tijd.slice(0, 16).replace(/\D/g, '')}-${/^\w+/.exec(titel)[0].toLowerCase()}.html`;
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
  const zet = (titel, tekst) => { for (const { mail } of stand.lezers) post.push({ mail, titel, tekst, web: mailpad(tijd, titel), pogingen: 0 }); };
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
const LETTER = "font-family:Onest,'Segoe UI',Helvetica,Arial,sans-serif", TABEL = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
const LOGO = `<table ${TABEL}><tr>
<td style="padding-right:11px"><table ${TABEL} width="30"><tr><td class="s1" width="30" height="14" bgcolor="#4B2BFF" style="width:30px;height:14px;background:#4B2BFF;border-radius:7px 0 7px 7px;font-size:0;line-height:0">&nbsp;</td></tr><tr><td height="2" style="height:2px;font-size:0;line-height:0">&nbsp;</td></tr><tr><td width="30" height="14" bgcolor="#9A86FF" style="width:30px;height:14px;background:#9A86FF;border-radius:7px 7px 7px 0;font-size:0;line-height:0">&nbsp;</td></tr></table></td>
<td class="st" style="${LETTER};font-size:22px;line-height:30px;font-weight:700;letter-spacing:-.5px;color:#0C0C0E">Stavanto</td></tr></table>`;
// Overdag wit, en donker als het mailprogramma daarom vraagt. Programma's die dit niet kennen, tonen de lichte versie.
const DONKER = '<style>a[x-apple-data-detectors],.sv a[href^="tel"]{color:inherit!important;text-decoration:none!important}@media (prefers-color-scheme:dark){.sa{background:#121117!important}.sk{background:#211E2D!important}.sc{background:#312C45!important}.sv{background:#2F2948!important}.st{color:#F1EFFA!important}.sg,.sg a{color:#D3D0E0!important}.sx{color:#F1EFFA!important}.sl{color:#BDB0FF!important}.sr{border-color:#3E3954!important}.so{border-color:#D3D0E0!important}.s1{background:#ffffff!important}}</style>';
// Zelfde ontwerp als de mails van het portaal (portaal/src/mailontwerp.mjs). Het eerste woord van de titel wordt een gekleurd label.
// De voet en het vlak erboven vormen samen de twee balken van ons logo. Gelijk aan het portaal.
const VOETLINKS = [['Account', PORTAAL, 'account'], ['Support', 'https://stavanto.nl/support/', 'support'], ['Status', PAGINA, 'status']].map(([t, u, i]) => `<td class="sk" width="31%" align="center" bgcolor="#F6F4FF" style="background:#F6F4FF;border-radius:18px 0 18px 18px"><a class="st" href="${u}" style="display:block;padding:16px 4px 13px;${LETTER};font-size:15px;line-height:20px;font-weight:600;color:#0C0C0E;text-decoration:none"><img src="https://stavanto.nl/beeld/mail/${i}-violet.png" width="44" height="44" alt="" style="display:block;margin:0 auto 9px;border:0">${t}</a></td>`).join('<td width="3%" style="font-size:0;line-height:0">&nbsp;</td>');
const KLEIN = `${LETTER};font-size:14px;line-height:22px;color:#3F3C4E`;
const GEGEVENS = `<table ${TABEL} width="100%"><tr><td class="sg" valign="top" style="${KLEIN}"><b class="st" style="font-weight:600;color:#0C0C0E">Stavanto</b><br>Handelsnaam van<br>RX Media Productions</td><td class="sg" valign="top" style="padding-left:16px;${KLEIN}">Postbus 6006<br>3130 DA Vlaardingen<br>KVK 91021812</td></tr></table>`;
const voet = af => `<tr><td height="8" style="height:8px;font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td class="sv sg" bgcolor="#E6E1FF" style="background:#E6E1FF;border-radius:32px 32px 32px 0;padding:28px 26px 26px;${LETTER};font-size:15px;line-height:24px;color:#3F3C4E">
<p class="st" style="margin:0 0 2px;font-size:19px;line-height:27px;font-weight:700;letter-spacing:-.3px;color:#0C0C0E">Heb je een vraag?</p>
<p style="margin:0 0 18px">Mail ons op <a href="mailto:hallo@stavanto.nl" style="color:#3F3C4E">hallo@stavanto.nl</a>.</p>
<table ${TABEL} width="100%" style="margin:0 0 22px"><tr>${VOETLINKS}</tr></table>
<table ${TABEL} width="100%"><tr><td class="sr sg" style="border-top:1px solid #C3B9EE;padding:18px 0 0;${LETTER};font-size:15px;line-height:24px;color:#3F3C4E">${GEGEVENS}${af && `<table ${TABEL} style="margin:18px 0 0"><tr>${af}</tr></table>`}</td></tr></table></td></tr>`;
const LABEL = { Storing: ['#FDE7E4', '#A3221A'], Opgelost: ['#D9F8E9', '#0A5C39'] };
export function maakHtml({ titel, tekst, sleutel, web }) {
  const [, woord, rest = titel] = titel.match(/^(Storing|Opgelost): (.+)$/s) ?? [], kop = rest[0].toUpperCase() + rest.slice(1);
  const inhoud = tekst.split('\n\n').map(a => `<p style="margin:0 0 18px">${veilig(a)}</p>`).join('');
  const label = woord ? `<table ${TABEL} style="margin:0 0 16px"><tr><td bgcolor="${LABEL[woord][0]}" style="background:${LABEL[woord][0]};border-radius:9px 0 9px 9px;padding:5px 12px;${LETTER};font-size:14px;line-height:20px;font-weight:600;color:${LABEL[woord][1]}">${woord}</td></tr></table>` : '';
  const af = sleutel ? `<td class="so" style="border:1px solid #3F3C4E;border-radius:12px 12px 12px 0"><a class="sx" href="${PORTAAL}/statusmail/${encodeURIComponent(sleutel)}" style="display:inline-block;padding:9px 18px;${LETTER};font-size:15px;line-height:22px;font-weight:600;color:#0C0C0E;text-decoration:none">Afmelden</a></td>` : '';
  return `<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="format-detection" content="telephone=no,address=no,date=no"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${veilig(titel)}</title>${DONKER}</head>
<body class="sa" style="margin:0;padding:0;background:#ffffff"><table ${TABEL} class="sa" width="100%" bgcolor="#ffffff" style="background:#ffffff"><tr><td align="center" style="padding:28px 12px 36px">
<table ${TABEL} width="100%" style="max-width:580px;text-align:left"><tr><td style="padding:0 14px 20px"><table ${TABEL} width="100%"><tr><td>${LOGO}</td>${web ? `<td class="sg" align="right" style="padding-left:10px;${LETTER};font-size:14px;line-height:20px"><a href="${PAGINA}${web}" style="color:#3F3C4E;text-decoration:underline">Lees in je browser</a></td>` : ''}</tr></table></td></tr>
<tr><td class="sk st" bgcolor="#F6F4FF" style="background:#F6F4FF;border-radius:32px 0 32px 32px;padding:34px 26px 14px;${LETTER};font-size:17px;line-height:27px;color:#0C0C0E">
${label}<h1 class="st" style="margin:0 0 18px;font-size:29px;line-height:35px;font-weight:700;letter-spacing:-.7px;color:#0C0C0E">${veilig(kop)}</h1>${inhoud}
<table ${TABEL} style="margin:10px 0 14px"><tr><td bgcolor="#4B2BFF" style="background:#4B2BFF;border-radius:18px 0 18px 18px"><a href="${PAGINA}" style="display:inline-block;padding:16px 28px;${LETTER};font-size:17px;line-height:22px;font-weight:600;color:#ffffff;text-decoration:none">Bekijk de statuspagina</a></td></tr></table><p class="sg" style="margin:0 0 26px;font-size:15px;line-height:23px;color:#3F3C4E;overflow-wrap:anywhere;word-break:break-word">Werkt de knop niet? Open dan deze link:<br><a class="sl" href="${PAGINA}" style="color:#4B2BFF;text-decoration:underline">${PAGINA}</a></p>
<p style="margin:26px 0 18px">Groet,<br><b style="font-weight:600">Stavanto</b></p></td></tr>
${voet(af)}</table></td></tr></table></body></html>`;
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

/** Bewaart de mails als pagina, en gooit ze na 30 dagen weg. */
export async function bewaarPaginas(post, map, nu = new Date()) {
  const los = new URL('mail/', map), oud = new Date(nu - 30 * 864e5).toISOString().slice(0, 16).replace(/\D/g, '');
  for (const naam of await readdir(los).catch(() => [])) if (naam.slice(0, 12) < oud) await rm(new URL(naam, los));
  if (!post.length) return;
  await mkdir(los, { recursive: true });
  for (const p of new Map(post.map(x => [x.web, x])).values()) await writeFile(new URL(p.web, map), maakHtml({ titel: p.titel, tekst: p.tekst }).replace('<title>', '<meta name="robots" content="noindex"><title>'));
}

const bewaarStand = async (stand, env) => {
  await mkdir(dirname(env.STAND_BESTAND), { recursive: true });
  await writeFile(env.STAND_BESTAND, sluitOp(stand, env.MS_GEHEIM));
};

// Eerst zetten we de mails klaar, dan komt de pagina online en pas daarna gaan ze weg. Zo werkt de link in de mail meteen.
async function zetKlaar(env = process.env) {
  if (!(env.MS_TENANT && env.MS_APP && env.MS_GEHEIM)) return;
  const oud = await leesStand(env);
  let lezers;
  try { lezers = await haalLezers(env); } catch (e) { console.warn(`De lijst met inschrijvers is niet opgehaald: ${/^(GitHub|het portaal) /.test(e.message) ? e.message : 'geen verbinding'}`); }
  if (!lezers && !oud) return console.warn('Er is nog geen lijst met inschrijvers.');
  const map = new URL('../pagina/', import.meta.url), status = JSON.parse(await readFile(new URL('status.json', map), 'utf8'));
  let stand = { lopend: {}, post: [], ...oud, lezers: lezers ?? oud.lezers };
  const stond = stand.post.length;
  // Zonder `mailt` mailt het portaal nog. Dan bewaren we alleen de lijst.
  if (status.mailt) stand = beslis(stand, status);
  await bewaarPaginas(stand.post.slice(stond), map);
  await bewaarStand(stand, env);
}

async function start(env = process.env) {
  if (!(env.MS_TENANT && env.MS_APP && env.MS_GEHEIM)) return console.log('Mailen staat uit: MS_TENANT, MS_APP en MS_GEHEIM zijn niet ingevuld.');
  const stuur = maakPost(env);
  if (env.TESTMAIL) {
    await stuur('hallo@stavanto.nl', 'Test van de statusmails', maakHtml({ titel: 'Test van de statusmails', tekst: 'Deze mail komt van GitHub. Het versturen werkt.', sleutel: 'test' }));
    return console.log('De testmail is verstuurd.');
  }
  const stand = await leesStand(env);
  if (!stand) return;
  const uit = await verstuur(stand, stuur);
  await bewaarStand(uit.stand, env);
  console.log(`Statusmails verstuurd: ${uit.weg}. Mislukt: ${uit.mis}.`);
  if (uit.mis) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await (process.argv[2] === 'klaarzetten' ? zetKlaar() : start());
