// Kijkt of de mailservers van bekende aanbieders antwoorden. We loggen nergens in en sturen niets.
// Dit zijn diensten van anderen, dus ze tellen niet mee in "Alles werkt" bovenaan de pagina.
import net from 'node:net';
import tls from 'node:tls';

// Elke mailserver groet zelf zodra je verbinding maakt: "* OK" bij ophalen (IMAP), "220" bij versturen (SMTP).
export function groet(adres, { geduld = 12000, opties = {} } = {}) {
  const [host, poort] = adres.split(':'), veilig = poort === '993';
  return new Promise(klaar => {
    const lijn = veilig ? tls.connect({ host, port: Number(poort), servername: host, ...opties }) : net.connect({ host, port: Number(poort) });
    const stop = goed => { clearTimeout(klok); lijn.destroy(); klaar(goed); };
    const klok = setTimeout(stop, geduld, false);
    let tekst = '';
    lijn.on('data', d => {
      tekst += d;
      if (tekst.includes('\n') || tekst.length > 2000) stop((veilig ? /^\* (OK|PREAUTH)\b/i : /^220[ -]/).test(tekst));
    });
    lijn.on('error', () => stop(false));
    lijn.on('close', () => stop(false));
  });
}

const wacht = ms => new Promise(klaar => setTimeout(klaar, ms));
async function probeer(adres, vraag, pogingen, pauze) {
  for (let n = 1; ; n++) {
    if (await vraag(adres)) return true;
    if (n >= pogingen) return false;
    await wacht(pauze);
  }
}

// Google publiceert zelf storingen. Lukt dat niet, dan gaan we alleen op onze eigen meting af.
export async function meldtGoogle(haal = fetch) {
  try {
    const r = await haal('https://www.google.com/appsstatus/dashboard/incidents.json', { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return false;
    return (await r.json()).some(i => !i.end && ['SERVICE_OUTAGE', 'SERVICE_DISRUPTION'].includes(i.status_impact) && (i.affected_products ?? []).some(p => p.title === 'Gmail'));
  } catch { return false; }
}

export async function meetAanbieders(lijst, vorige, { vraag = groet, google = meldtGoogle, pogingen = 3, pauze = 5000 } = {}) {
  const gemeten = await Promise.all(lijst.map(async a => {
    const [ophalen, versturen, gemeld] = await Promise.all([probeer(a.ophalen, vraag, pogingen, pauze), probeer(a.versturen, vraag, pogingen, pauze), a.bron === 'google' && google()]);
    return { a, ophalen, versturen, gemeld };
  }));
  // Antwoordt niemand, dan ligt het aan de verbinding waarmee wij meten.
  const zelfStuk = gemeten.every(m => !m.ophalen && !m.versturen);
  return gemeten.map(({ a, ophalen, versturen, gemeld }) => {
    // Sommige aanbieders laten computers in een datacentrum niet toe. Een server die nog nooit antwoordde, noemen we dus niet stuk.
    const oud = vorige.find(v => v.id === a.id), kent = { ophalen: ophalen || Boolean(oud?.kent?.ophalen), versturen: versturen || Boolean(oud?.kent?.versturen) };
    const mis = zelfStuk ? [] : [['ophalen', ophalen], ['versturen', versturen]].filter(([k, goed]) => kent[k] && !goed).map(([k]) => k);
    const status = gemeld || mis.length ? 'storing' : zelfStuk || (!kent.ophalen && !kent.versturen) ? 'onbekend' : 'goed';
    return { dienst: { id: a.id, naam: a.naam }, meting: { status, ms: null }, extra: { kent, meer: a.meer ?? null, uitleg: mis.length === 1 ? `Mail ${mis[0]} lukt nu niet` : mis.length ? 'De mailservers antwoorden niet' : gemeld ? 'De aanbieder meldt zelf een storing' : '' } };
  });
}
