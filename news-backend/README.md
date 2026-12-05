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

De PWA en de AI-Worker gebruiken momenteel hun bestaande ophaalroutes. Vóór productiegebruik moeten de nieuwe API worden gekoppeld, de capaciteit in de doelomgeving worden gemeten en bewaartermijnen voor artikelen en cursors worden ingesteld.
