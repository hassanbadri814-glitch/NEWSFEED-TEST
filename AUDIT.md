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
| Hoog | De AI-route had geen verplichte limiter en de Worker kon onbeperkt op een bron wachten. | AI vereist de Cloudflare-limiter van 12 verzoeken per minuut per client en locatie. Uitgaande verzoeken hebben een termijn. AI- en proxy-POST-bodies worden tijdens het lezen begrensd. |
| Hoog | De algemene proxy volgde redirects zonder een nieuwe bestemmingscontrole. | Elke stap wordt gecontroleerd en optioneel beperkt tot geconfigureerde hostnamen. POST-inhoud blijft op dezelfde origin. |
| Middel | Chat en dagoverzicht hadden verschillende streamlezers. NDJSON en het laatste record konden verloren gaan. | Beide gebruiken één decoder voor SSE en NDJSON. De chat bundelt schermupdates per animatieframe. |

## Nieuwsverversing

Automatisch en handmatig verversen delen één actieve laadronde. Het opvragen en lezen van een feed vallen onder dezelfde timeout en de feedinhoud is begrensd tot 2 MiB. Een lege of onbruikbare feed schakelt alleen die bron tijdelijk uit na herhaalde fouten. Netwerk- en proxyfouten krijgen een aparte behandeling. Offline blijft eerder geladen nieuws zichtbaar en bij terugkeer van de verbinding probeert de app opnieuw. De teller voor de laatste update verspringt alleen wanneer ten minste één bron is geladen.

## Kaartbeschikbaarheid

Leaflet, MarkerCluster en de gegeneraliseerde Natural Earth-landgrenzen worden met de app geleverd en door de serviceworker opgeslagen. Rastertegels en gedetailleerde provinciegrenzen laden onafhankelijk. De kaart toont een eigen melding bij uitval van rastertegels. Provinciegrenzen worden gevalideerd en via directe bronnen opgehaald, met de bestaande WAR DESK-proxy's als alternatief. Beschikbare lokale provinciedata blijft bruikbaar zonder netwerk.

## Cloudflare-configuratie

`wrangler.toml` declareert `AI_RATE_LIMITER` voor productie en preview. Controleer vóór uitrol dat de omgeving deze binding en de bestaande `AI_BACKEND_URL` heeft. De AI-route antwoordt met HTTP 503 als de limiter of backend ontbreekt. De native limiter geldt per Cloudflare-locatie. Een bestaande `RATE_LIMIT_KV`-binding kan aanvullend de oorspronkelijke uurlimieten toepassen.

`PROXY_ALLOWED_HOSTS` accepteert een kommagescheiden lijst met exacte hostnamen, inclusief legitieme redirectbestemmingen. Zonder lijst blijft de proxy compatibel met bestaande feeds op openbare hostnamen. Inventariseer de actieve feeds, IPTV-providers en redirects in preview voordat je de lijst voor productie invult. CORS is een browserregel. Aparte server-side autorisatie blijft een open punt.

## Openstaande bevindingen

| Onderdeel | Bevinding en vervolg |
| --- | --- |
| Cloudflare Worker | Inventariseer de live bestemmingen vóór het activeren van de proxy-allowlist. Server-side autorisatie en afdwingbare limieten voor de algemene proxy en X-route staan nog open. |
| Worker-deployment | Verifieer de werkelijk uitgerolde configuratie, bestaande KV-binding en aparte nieuwsproxy. Test preview met een representatieve selectie van feeds. |
| Browserbeveiliging en afhankelijkheden | Inline eventhandlers en scripts vereisen momenteel een ruim CSP-beleid. Externe scripts zijn niet consequent vastgezet op exacte versies en hebben geen integriteitscontrole. Verplaats inline handlers en maak productie-assets reproduceerbaar voordat de CSP wordt aangescherpt. |
| Nieuws en AI | Controleer met vaste feed- en AI-fixtures de parsing, bronverwijzingen, vertalingen, duplicaten en foutmeldingen. Besteed bij items afkomstig van externe bronnen extra aandacht aan tekst- en URL-validatie voor HTML-rendering. |
| Informatie op de kaart | `worldmap-data.js`, `baseline.js` en kaartmodules bevatten zowel referentiegegevens als afgeleide status. Test de presentatie van bron, leeftijd en onzekerheid met vaste datasets en een uitgeputte of onbereikbare provider. |
| Prestaties en opslag | De app laadt veel globale scripts bij de start. Kaart- en mediacaches hebben geen vaste bovengrens. Meet op Android starttijd, geheugengebruik en netwerklast. Laad dure tabbladen waar mogelijk op aanvraag en baseer afzonderlijke cachelimieten op de metingen. De oude ongescopete Cache Storage-caches worden bij deze upgrade behouden, omdat hun eigenaar niet betrouwbaar kan worden vastgesteld. |
| IPTV en VOD | Test HLS, CORS en terugkeer uit de achtergrond met teststreams waarvoor toegang is toegestaan. Controleer op een los testprofiel welke providerinstellingen lokaal worden opgeslagen en hoe die worden gewist. |
| Release en regressietests | Voeg een geautomatiseerde controle voor JavaScript-syntax en de serviceworker toe aan releases. Test daarna installatie, update met meerdere geopende vensters, offline herstart, toegankelijkheid en afspelen op fysieke apparaten. |

## Verificatie

- JavaScript-syntax van alle bestanden in de hoofdmap met `node --check`.
- Serviceworker-regressies met `node --test tests/service-worker.test.cjs`. De tests voeren de worker uit met gesimuleerde browser-API's en controleren bestandsdekking, activatie, scope-isolatie en offline URL's.
- Mocktests voor AI-streamformaten, requestlimieten, doorgegeven streamtype, proxy-hostcontrole en toegestane redirects met `node --test tests/*.test.cjs`.
- Werkelijke PNG-afmetingen voor de vier launcher-iconen.
- Chromium kon in de uitvoeringssandbox niet starten. Live backendconfiguratie, providerfeeds, Android-installatie en afspelen op een telefoon zijn daardoor nog niet geverifieerd.


## Fundering voor bronverzameling en historische kaart

- De bestaande feedconfiguratie blijft integraal behouden. De laadwachtrij geeft elk domein maximaal twee gelijktijdige verzoeken, zodat drukke aggregators plaatsen vrijlaten voor andere feeds.
- De nieuwssectie bewaart artikel-URL, bron, publicerende redactie en publicatietijd bij gegroepeerde berichten. Duplicaten worden gegroepeerd via de URL of een exact genormaliseerde, voldoende specifieke kop binnen 36 uur. Deze groepering is een conservatieve eerste stap. Verschillende publicerende media kunnen nog hetzelfde persbericht gebruiken.
- Automatisch herkende veroveringsmeldingen worden als meldingen opgeslagen en passen de basiskaart niet aan. Opgeslagen automatische overschrijvingen uit eerdere versies worden bij het laden overgeslagen. Waar een handmatige voorganger bekend is, blijft die beschikbaar.
- De terreinvergelijking werkt op provinciegrenzen en lokale momentopnamen van minimaal zeven dagen oud. Ze vereist gedateerde links van twee verschillende genoemde publicaties op verschillende hosts per momentopname en twee nieuwe links voor een geschatte wissel. Betwiste schattingen blijven apart. Deze criteria tonen traceerbare berichtgeving, geen onafhankelijke verificatie van feitelijke controle.
- Oudere momentopnamen zonder bronlinks blijven beschikbaar als archief. De kaart toont bij die gegevens dat de onderbouwing onvoldoende is voor een ingekleurde vergelijking.
- Gedeelde bronverwerking, een beoordeeld historisch kaartenarchief voor nieuwe installaties en backend-synchronisatie vereisen nog een aparte implementatie. De regressies gebruiken fictieve bronnen en geometrie. Er is geen nieuwe set feitelijke terreinposities aan deze wijziging toegevoegd.
