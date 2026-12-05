# Centrale nieuwsbackend

Deze Cloudflare Worker haalt de feeds uit de bestaande `config.js` op en bewaart de resultaten in D1. De broncatalogus wordt gegenereerd uit de PWA-configuratie. Iedere bron houdt een eigen ophaalstatus, zodat één onbereikbare feed de overige bronnen kan blijven laten verversen. De configuratie verwijst naar een lokale database. Voor ingebruikname krijgt de Worker een eigen productieomgeving en database.

## Bronnen en verwerking

- Een geplande uitvoering claimt maximaal twaalf bronnen. D1 reserveert bronnen tijdelijk zodat gelijktijdige uitvoeringen dezelfde feed niet dubbel ophalen. Per uitvoering lopen maximaal vier verzoeken tegelijk en maximaal twee per feedhost.
- Bij succesvolle controles komt een bron na veertig minuten opnieuw in aanmerking. De planning draait iedere drie minuten. Feeds ondersteunen waar beschikbaar `ETag` en `Last-Modified`. Bij fouten groeit de wachttijd en telt `Retry-After` mee. Eerder opgeslagen artikelen blijven beschikbaar.
- RSS, Atom en JSON Feed worden omgezet naar hetzelfde formaat. Het record bewaart de feed, de oorspronkelijke uitgever, de oorspronkelijke link, de opgeschoonde link en de beschikbare datums. De opschoning verwijdert bekende trackingparameters. Redirects naar een ander hostdomein krijgen een aparte bronstatus voor review.
- Datums in de API zijn Unix-milliseconds. `published_at` is de door de bron gemelde publicatiedatum. `source_updated_at` is de bij de bron gemelde wijzigingsdatum. Een ontbrekende datum blijft `null`. `first_seen_at` en `updated_at` worden door de verzamelaar bijgehouden.
- Een artikel wordt per bron geïdentificeerd door `(source_id, canonical_url)`. Dezelfde tekst kan uit meerdere feeds komen. Daardoor kunnen afnemers herkomst bewaren bij het ontdubbelen. D1 schrijft een nieuwe wijzigingsversie zodra de bewaarde artikelgegevens veranderen.

## Lees-API

| Route | Resultaat |
| --- | --- |
| `GET /v1/articles?limit=50` | Momentopname met recente artikelen en een bijbehorende `cursor`. |
| `GET /v1/changes?after=0&limit=50` | Wijzigingen na een cursor, in volgorde, met `cursor` en `hasMore`. |
| `GET /v1/sources` | Laatste controle, laatste succes, resultaat en opeenvolgende fouten per bron. |
| `GET /v1/feed` | Bronstatus met maximaal zes recente artikelen per feed uit de laatste drie dagen. |

De grens voor `limit` is 1 tot 100. Begin met een momentopname en vervang bij wijzigingen het lokale record met dezelfde bron-ID en link. De wijzigingen geven steeds de actueel opgeslagen waarden van een artikel. Bewaar de cursor nadat alle artikelen in de pagina zijn verwerkt. Haal vervolgpagina's op zolang `hasMore` waar is. Zet `NEWS_ALLOWED_ORIGIN` op de exacte toegestane oorsprong als de PWA via een ander domein toegang krijgt.

## Lokaal ontwikkelen

Voer vanaf `news-backend/` uit met Node.js 24.

```sh
npm ci
npm test
npm run schema:local
npm run dev
```

`npm run build` bundelt de Worker zonder een deployment. Voer `npm run catalog` uit na een wijziging in de feeds in `config.js`. De tests vergelijken de gegenereerde catalogus met de PWA-configuratie en verwerken alle bronnen met gesimuleerde antwoorden.

## Nieuws en AI

De PWA en Android vragen via `/news` op de bestaande WAR DESK Worker de centrale feed op. Die Worker leest `/v1/feed` via de interne binding `NEWS_BACKEND`. Nieuws en AI delen in de app dezelfde tijdelijke cache. Een bron met een actuele, geslaagde centrale controle hoeft de app niet rechtstreeks op te vragen. Bij een ontbrekende, verouderde of mislukte controle probeert Nieuws de bestaande route voor die bron. Bij uitval van de centrale API blijven de bestaande ophaalroutes en de lokaal opgeslagen artikelen beschikbaar.

De AI selecteert bij een vraag relevante artikelen uit de centrale feed en het lokaal geladen nieuws. Het dagoverzicht gebruikt expliciete publicatiedatums van die dag. Bij een aangehaalde link toont de app de bewaarde uitgever en publicatiedatum.

Voer vanuit de hoofdmap de migraties uit op de lokale previewdatabase en start beide Workers om de servicebinding te testen.

```sh
./news-backend/node_modules/.bin/wrangler d1 migrations apply NEWS_DB --local --env preview \
  --config news-backend/wrangler.toml --persist-to news-backend/.wrangler/integration
./news-backend/node_modules/.bin/wrangler dev \
  --config wrangler.toml --config news-backend/wrangler.toml --env preview \
  --persist-to news-backend/.wrangler/integration
```

De binding staat in de previewconfiguratie. Activeer voor een productie-uitrol de binding op de daadwerkelijke WAR DESK Worker zodra de aparte nieuws-Worker met eigen D1-database is ingericht en gevuld. Meet in de doelomgeving de capaciteit en stel bewaartermijnen in voor artikelen en cursors.
