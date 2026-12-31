# Stavanto status

De statuspagina draait bewust niet op de eigen server. Valt die uit, dan blijft deze pagina werken.

## In gebruik nemen

1. Zet de inhoud van deze map in een eigen, **openbare** repository, bijvoorbeeld `stavanto-status`. Bij een openbare repository zijn GitHub Actions en GitHub Pages gratis.
2. Kies onder Settings > Pages bij Source voor "GitHub Actions" en vul bij Custom domain `status.stavanto.nl` in.
3. Maak bij je domein een CNAME-record `status` aan dat verwijst naar `rxmedianl.github.io`.
4. Maak een issue-label `storing` aan, en per dienst een label met het `id` uit `diensten.json`.

## Diensten

Voeg een regel toe aan `diensten.json`. Het `id` mag alleen kleine letters, cijfers en streepjes bevatten.
Zet hier geen klanten in. De lijst en de meldingen zijn openbaar. De controle weigert daarom elk adres buiten `stavanto.nl`. Noem in een melding ook geen klantnamen.

### De server, via xCloud

`"bron": "xcloud"` vraagt aan xCloud of de server verbonden is. Alleen dat komt op de pagina, geen namen en geen websites.

1. Maak in xCloud onder Settings > Developers > API Tokens een sleutel met alleen `read:servers`.
2. Zet hem in deze repository onder Settings > Secrets and variables > Actions als `XCLOUD_TOKEN`. Nooit in een bestand.
3. Heb je meer servers in xCloud, zet dan ook `XCLOUD_SERVER` met de uuid van de server erbij.

Zonder sleutel blijft deze dienst weg. Geeft xCloud geen antwoord, dan staat er "Niet gemeten" en telt het niet als storing.

### Mailaanbieders

In `aanbieders.json` staan bekende mailaanbieders. We kijken of hun servers voor ophalen en versturen antwoorden, zonder in te loggen. Bij Gmail tellen ook storingen mee die Google zelf meldt. Een server die nog nooit antwoordde, telt niet als storing: sommige aanbieders laten computers in een datacentrum niet toe. Zet hier geen mailservers van klanten in.

## Automatische statusmails

Meet deze pagina een storing die er na een minuut nog is, dan krijgen inschrijvers een mail. Ook als alles weer werkt. Dat gebeurt hier, zodat het ook werkt als onze eigen server plat ligt. Wat al in het klantportaal gemeld is, mailt het portaal zelf.

1. Zet `MS_TENANT`, `MS_APP` en `MS_GEHEIM` onder Settings > Secrets and variables > Actions. Nooit in een bestand. Zonder deze drie mailt het portaal, zolang dat bereikbaar is.
2. Kies Actions > Status bijwerken > Run workflow met het vinkje voor een testmail. Die gaat naar hallo@stavanto.nl.

De lijst met inschrijvers komt uit het portaal en staat versleuteld in de cache van GitHub Actions, nooit in deze repository. Een oude lijst verdwijnt daar vanzelf. Zie `scripts/mailen.mjs`.

## Een storing of onderhoud melden

Normaal doe je dit in het klantportaal, onder Beheer > Storing of onderhoud melden. Deze pagina haalt de meldingen daar op, en het portaal mailt iedereen die is ingeschreven.

Ligt de server met het portaal eruit? Dan kan het hier:

Open een issue en geef het label `storing`, eventueel met het label van de dienst. Reacties worden updates. Sluit je het issue, dan staat de storing op opgelost. Dit werkt ook in de GitHub-app op je telefoon.

## Wat anderen kunnen gebruiken

| Bestand | Waarvoor |
| --- | --- |
| `status.json` | Alle metingen en meldingen |
| `plaatje/<id>.svg` | Plaatje voor in een mail of README |
| `feed.xml` | Abonneren op meldingen |

GitHub start geplande taken soms later dan ingesteld, vooral op drukke momenten.
