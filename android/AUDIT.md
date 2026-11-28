# WAR DESK — audit Android-testbuild

De Android-app bundelt de geaudite PWA uit NEWSFEED-TEST. Zie ook [de repositoryaudit](../AUDIT.md).

| Onderdeel | Uitkomst |
| --- | --- |
| Build en distributie | Herhaalbare lokale build met AAPT2, Java, D8, zipalign en apksigner. De APK heeft een Android-manifest, `classes.dex`, launchericoon en lokale web-assets. Een eigen ondertekeningssleutel is ondersteund. |
| WebView en navigatie | Het vaste HTTPS-pad wordt lokaal afgehandeld. Bestandspaden worden gevalideerd en ontbrekende bestanden vallen terug op een lokale 404. Externe HTTP(S)-pagina's openen in de browser. Classifier, kaart en nieuws gebruiken hun bestaande webmodules. |
| Android-beveiliging | Bestands- en contenttoegang, gemengde inhoud en appback-ups zijn uitgeschakeld. De app heeft geen JavaScript-bridge. De Launcher-Activity is het enige geëxporteerde component en opent een vaste startpagina. Locatie wordt pas tijdens gebruik gevraagd. Andere WebChrome-permissies worden geweigerd. |
| Mobiele UI | De Android-host verwerkt schermranden en toetsenbord op Android 15 en hoger, systeem-terugnavigatie en WebView-video in volledig scherm. |
| Offline | De verpakte bestanden zijn onafhankelijk van een CDN. De basiskaart bevat 177 Natural Earth-landgrenzen. De online tegelbron OpenStreetMap werkt zonder API-sleutel. Eerder geladen nieuws blijft beschikbaar via de eigen IndexedDB-opslag van de app. |
| Media en afhankelijkheden | HLS.js is vastgezet op 1.7.4. Het script wordt pas bij gebruik geladen, met integriteitscontrole, een begrensde laadtijd en een nieuwe poging bij later gebruik. |
| VOD en externe spelers | De Cinemeta-catalogus gebruikt pagina's van 50, correcte zoek- en genreparameters, afbreekbare verzoeken en herstel bij een mislukte pagina. VOD geeft een titel door aan Stremio of de webversie. IPTV ondersteunt een expliciete VLC-overdracht op Android. De APK levert geen films, series of IPTV-abonnement mee. |
| Nieuws en AI | De assistent selecteert relevante nieuwsartikelen, gebruikt context bij vervolgvragen en toont alleen door de dienst opgegeven bronlinks die overeenkomen met meegegeven artikelen. Bij uitval toont de app relevante lokale artikelen. De bestaande feed-fallbacks en AI-streamdecoder zijn opgenomen. De publieke `/health`-route van de bestaande Worker gaf tijdens de build HTTP 404. De live configuratie komt daarom niet aantoonbaar overeen met `worker-ai.js`. |
| IPTV en accountgegevens | Onthouden staat standaard uit. Oude kanaalcaches met inloglinks worden gewist of omgezet naar metadata. Afspeellinks worden pas bij afspelen opgebouwd. De bestaande proxy kan bij het ophalen van kanalen nog providergegevens ontvangen. Verifieer IPTV met een toegestane provider en testaccount. |
| Testgrenzen | De APK is statisch gecontroleerd op pakketnaam, launcher, native bytecode, verwachte assets, uitlijning en handtekening. Installatie, media, locatie en achtergrondgedrag zijn nog niet op een echt Android-toestel getest. |

De verspreide build is ondertekend met een lokale testsleutel. Een productieversie kan een andere sleutel en pakketstrategie vereisen.
