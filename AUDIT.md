# WAR DESK — repositoryaudit

Gecontroleerde basisversie: `bf59066891c2324944ed87526e54d3a4e081fc2c`.

WAR DESK is een Nederlandstalige Progressive Web App met JavaScript-modules voor nieuws, kaartweergave, AI, IPTV en VOD. De repository bevat een webmanifest, serviceworker en Cloudflare Worker. De telefooninstallatie gebruikt de webapp.

## Verbeteringen in deze wijziging

| Prioriteit | Bevinding | Wijziging |
| --- | --- | --- |
| Hoog | Een syntaxfout verhindert het laden van de classifierbridge. | De syntax is hersteld en alle JavaScript-bestanden in de hoofdmap zijn gecontroleerd. |
| Hoog | De serviceworker zocht offline naar versies met `?v=`, terwijl de vooraf opgeslagen scripts geen querystring hadden. Ook ging een launcher-snelkoppeling met `?tab=` offline naar de fallbackpagina. | Versie-URL's kunnen terugvallen op het bijbehorende lokale script. Snelkoppelingen gebruiken offline de opgeslagen app-shell. |
| Hoog | De serviceworker kon nieuwe versies gedeeltelijk installeren, activeerde direct en ruimde caches van andere apps op dezelfde origin op. De updateknop herlaadde na een vaste wachttijd. | De vooraf te laden bestanden vormen één installatie-eenheid. Updates wachten op activering. Herladen volgt zodra de nieuwe worker de pagina beheert. Cache-opruiming blijft binnen de eigen scope. |
| Middel | Het manifest gebruikte geen 192px- en 512px-iconen, hoewel ze in de repository staan. | Beide afmetingen zijn opgenomen, inclusief afzonderlijke maskable iconen. Het manifest heeft een stabiele relatieve app-ID. |
| Middel | De IndexedDB-opruimer probeerde bestaande databases met een expliciete versie 1 te openen, terwijl twee eigenaars versies 2 en 4 gebruiken. | De opruimer opent de huidige versie, voorkomt aanmaak van een lege database en telt alleen bevestigde verwijderingen. |
| Middel | De zichtbare tab en de status voor schermlezers konden uiteenlopen. De tablijst miste de gebruikelijke pijltjestoetsnavigatie. | Selectie, focus en paneelkoppeling worden samen bijgewerkt. Pijltjes, Home en End werken via dezelfde actie als tikken. |

## Openstaande bevindingen

| Onderdeel | Bevinding en vervolg |
| --- | --- |
| Cloudflare Worker | De broncode gebruikt CORS- en origincontrole voor browsertoegang, een algemene URL-proxy en een KV-limiet die bij ontbrekende of onbereikbare KV doorgaat. Controleer eerst welke hosts en routes live gebruikt worden. Introduceer vervolgens een expliciet beleid voor proxybestemmingen en redirects, server-side autorisatie waar passend en een afdwingbare limiter voor de AI-route. |
| Worker-deployment | `wrangler.toml` bevat een placeholder voor de KV-ID en een lege backend-URL. Leg per omgeving vast welke bindings worden verwacht. Verifieer de werkelijk uitgerolde configuratie en de aparte nieuwsproxy. |
| Browserbeveiliging en afhankelijkheden | Inline eventhandlers en scripts vereisen momenteel een ruim CSP-beleid. Externe scripts zijn niet consequent vastgezet op exacte versies en hebben geen integriteitscontrole. Verplaats inline handlers en maak productie-assets reproduceerbaar voordat de CSP wordt aangescherpt. |
| Nieuws en AI | Controleer met vaste feed- en AI-fixtures de parsing, bronverwijzingen, vertalingen, duplicaten en foutmeldingen. Besteed bij items afkomstig van externe bronnen extra aandacht aan tekst- en URL-validatie voor HTML-rendering. |
| Informatie op de kaart | `worldmap-data.js`, `baseline.js` en kaartmodules bevatten zowel referentiegegevens als afgeleide status. Test de presentatie van bron, leeftijd en onzekerheid met vaste datasets en een uitgeputte of onbereikbare provider. |
| Prestaties en opslag | De app laadt veel globale scripts bij de start. Kaart- en mediacaches hebben geen vaste bovengrens. Meet op Android starttijd, geheugengebruik en netwerklast. Laad dure tabbladen waar mogelijk op aanvraag en baseer afzonderlijke cachelimieten op de metingen. De oude ongescopete Cache Storage-caches worden bij deze upgrade behouden, omdat hun eigenaar niet betrouwbaar kan worden vastgesteld. |
| IPTV en VOD | Test HLS, CORS en terugkeer uit de achtergrond met teststreams waarvoor toegang is toegestaan. Controleer op een los testprofiel welke providerinstellingen lokaal worden opgeslagen en hoe die worden gewist. |
| Release en regressietests | Voeg een geautomatiseerde controle voor JavaScript-syntax en de serviceworker toe aan releases. Test daarna installatie, update met meerdere geopende vensters, offline herstart, toegankelijkheid en afspelen op fysieke apparaten. |

## Verificatie

- JavaScript-syntax van alle bestanden in de hoofdmap met `node --check`.
- Serviceworker-regressies met `node --test tests/service-worker.test.cjs`. De tests voeren de worker uit met gesimuleerde browser-API's en controleren bestandsdekking, activatie, scope-isolatie en offline URL's.
- Werkelijke PNG-afmetingen voor de vier launcher-iconen.
- Chromium kon in de uitvoeringssandbox niet starten. Live backendconfiguratie, providerfeeds, Android-installatie en afspelen op een telefoon zijn daardoor nog niet geverifieerd.
