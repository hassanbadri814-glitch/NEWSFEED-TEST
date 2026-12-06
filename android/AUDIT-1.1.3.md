# WAR DESK 1.1.3

De audit vergelijkt de Android-build en web-assets met versie 1.1.2 op commit `79b6a86691687738ec680f0fde86426bc44d3250`. De release gebruikt pakket `nl.wardesk.app`, versiecode 8 en dezelfde ondertekeningssleutel als de vorige test-APK.

| Onderdeel | Bevinding | Wijziging |
| --- | --- | --- |
| Android | Een opnieuw geopende webweergave startte altijd op Nieuws. Externe weblinks konden een gebruikersnaam in het URL-veld bevatten. | Android bewaart het laatste tabblad en de laatst vastgelegde scrollpositie. Expliciete snelkoppelingen krijgen voorrang. De native navigatie weigert URL's met inloggegevens in het URL-veld. |
| Opstarten | IPTV opende IndexedDB ook als de gebruiker in Nieuws bleef. VOD had drie startcontroles met timers en observatie. | Beide modules starten op dezelfde tabgebeurtenis. Expliciete IPTV-beheeracties wachten op initialisatie. |
| Nieuws | Correcties aan een artikel met één bron konden uit de offline cache wegvallen. Een oude favoriet kon verdwijnen bij opschoning. | De cache vergelijkt en schrijft gewijzigde records binnen één IndexedDB-transactie. Favorieten blijven buiten de normale limiet en leeftijdsopruiming bewaard. |
| Kaart | Een traag gedeeld archief kon de datumkeuze tegenhouden. Een archiefdatum kon afwijken van de datum van de opgeslagen peiling. | Het archiefverzoek heeft een tijdslimiet. Bij beoordeelde opnamen moet de peiling binnen de vermelde UTC-dag vallen. De lokale wereldatlas en het Arabische bronpaneel zijn meegenomen in de regressiecontrole. |
| AI | Stop werkte pas zodra het netwerkverzoek liep. Bij een herpoging werd de controller vervangen. | Eén signaal begeleidt de voorbereiding, herpogingen en het streamen. Afbreken werkt ook terwijl nieuwscontext wordt opgehaald of de app wacht op een herpoging. |
| IPTV | Eerder onthouden providergegevens stonden leesbaar in de webopslag. Een afgebroken laadactie kon na het wissen alsnog kanalen terugzetten. | Android versleutelt de gegevens met Android Keystore. De app verwijdert de oude waarde nadat de nieuwe opslag is bevestigd. Bij invoerwijzigingen blijft een actieve laadronde gekoppeld aan één account. Wissen breekt de laadronde af. |
| VOD | Een groot antwoord kon veel geheugen gebruiken. Cataloguspagina's konden de hele sessie uit de cache komen. | Media-antwoorden hebben een volumelimiet. VOD vernieuwt cache-items na tien minuten en negeert late details voor een gesloten kaart. |
| Diagnostiek | Foutmeldingen bewaarden soms URL-parameters of volledige externe links. | Lokale diagnostiek gebruikt de route zonder parameters en beperkt externe URL's tot hun origin. Verwachte afgebroken verzoeken maken geen fetch-foutlog aan. |

## Verificatie

- De JavaScript-syntax, de applicatieregressies en de testsuite van de centrale nieuwsbackend zijn uitgevoerd.
- De npm-audit rapporteerde nul bekende kwetsbaarheden in de productieafhankelijkheden van de centrale nieuwsbackend.
- Chromium met testgegevens verifieerde correcties in de offline nieuwsopslag, een oude favoriet, uitgestelde IPTV- en VOD-initialisatie, de IPTV-migratie via het opslagprotocol, een VOD-catalogus, Nederlands zoeken op de kaart en afbreken van AI tijdens de voorbereiding.
- Android Build Tools 35 verifieerde pakketnaam, versie, uitlijning, handtekening en de exacte bestanden in de APK. Het certificaat komt overeen met versie 1.1.2.

## Openstaande verificatie

- Controleer op een Android-toestel de installatie over 1.1.2, de echte Keystore-migratie, updates bij weinig vrije opslag, TalkBack en afspelen met een toegestane provider. De browsertest gebruikt een gesimuleerde opslagpoort.
- IPTV-providerverzoeken gebruiken de ingestelde WAR DESK-proxy's. De beveiliging van opgeslagen wachtwoorden geldt op het Android-toestel. Provider- en proxyverkeer vereist een aparte productieverificatie.
- De live route `/news` gaf HTTP 404 tijdens deze audit. De app blijft de bestaande feeds gebruiken. De centrale backend staat klaar in de repository. Het gedeelde kaartarchief bevat nog geen beoordeelde peildatums.
