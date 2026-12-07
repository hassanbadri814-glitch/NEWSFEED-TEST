# WAR DESK voor Android

Android 6.0 (API 23) of nieuwer. Pakketnaam `nl.wardesk.app`, versie `1.2.2`, target SDK 35. De Activity draait de lokale WAR DESK-webapp in Android System WebView. De gebruikersinterface, nieuwslogica, kaartmotor, landgrenzen en classificatiebestanden zitten in de APK.

## Bouwen

Vereist Bash, Python 3, zip, Java met JDK, Android SDK Platform 35 en Android SDK Build Tools 35.0.0. Stel `ANDROID_SDK_ROOT` in en voer dit uit vanaf de hoofdmap:

```sh
./android/build-apk.sh
```

De build controleert of de ondertekende APK ieder verwacht webbestand exact bevat. De uitvoer staat standaard in `android/build/WAR-DESK-1.2.2-test.apk`. Geef een uitvoerpad als eerste argument voor een andere locatie. De build hergebruikt de lokale testsleutel in `android/.local` of de opgegeven eigen sleutel. Een ontbrekende sleutel veroorzaakt een fout. Alleen voor een bewuste nieuwe testinstallatie kan `APK_ALLOW_NEW_TEST_KEY=1` een nieuwe testsleutel maken. Voor updates: geef `APK_EXPECTED_SIGNER_SHA256` op met de SHA-256 van het bestaande ondertekeningscertificaat. Bewaar dezelfde sleutel voor updates. De sleutel en de APK-uitvoer staan buiten versiebeheer.

Gebruik voor een eigen ondertekening de omgevingsvariabelen `APK_KEYSTORE`, `APK_KEY_ALIAS`, `APK_KEYSTORE_PASS` en optioneel `APK_KEY_PASS`. Een Java-runtime zonder JDK kan Eclipse ECJ gebruiken via `ECJ_JAR`. Voor een niet-standaard SDK-installatie ondersteunen `ANDROID_PLATFORM_JAR` en `ANDROID_BUILD_TOOLS_DIR` expliciete paden.

De [audit van 1.1.3](AUDIT-1.1.3.md) beschrijft de wijzigingen per onderdeel en de uitgevoerde controles.

## Opstarten en diensten

- De verpakte bestanden gebruiken de bestaande WAR DESK-origin met het lokale pad `/__android__/`. De native app geeft op die origin uitsluitend bestanden uit de APK terug. Ontbrekende paden krijgen een lokale HTTP 404. Externe webpagina's openen in een browser.
- De Android-build beheert lokale webbestanden als onderdeel van de APK. De PWA-serviceworker en browserinstallatie-opties zijn in de Android-app uitgeschakeld.
- Opnieuw installeren of overschakelen van de browserversie neemt browserdata zoals favorieten niet automatisch over. Na een eerste online laadronde heeft de app een eigen lokale nieuwsopslag. Nieuwe feeds, kaarttegels, gedetailleerde provinciegrenzen, AI en media blijven afhankelijk van hun externe diensten.
- De VOD-catalogus opent titels in Stremio of Stremio Web. IPTV vereist een eigen provideraccount. Met de knop **Open in VLC** kan een stream naar de VLC-app worden doorgegeven.
- Locatie wordt bij gebruik van de locatieknop aangevraagd. Autoplay, browsernotificaties, microfoon en externe spelerintegraties hangen af van Android en de systeem-WebView. Zie ook [de Android-audit](AUDIT.md).

## AI ontgrendelen

Als de live Worker om een toegangscode vraagt, verschijnt het veld **AI ontgrendelen**. De code is de waarde van `AUTH_TOKEN` bij `newsfeed2` in Cloudflare. De app probeert dezelfde vraag na invoer één keer opnieuw. Na een succesvol antwoord bewaart Android de code versleuteld met Android Keystore. Een afgewezen code wordt gewist. In de browserversie geldt de code alleen voor de huidige sessie. De code hoort buiten de APK en GitHub te blijven.

## Preflight voor een nieuwe build

Voer `bash scripts/preflight.sh` uit vanuit de repository nadat de vergrendelde backendafhankelijkheden zijn geïnstalleerd (`cd news-backend && npm ci`). Zie [APEX acceptatie](../APEX-ACCEPTANCE.md). Dit is geen APK-build en vereist geen AI-sleutels.

### Ondertekening vooraf controleren (geen build)

Gebruik `bash android/build-apk.sh --check-signing` met dezelfde lokale sleutelinstellingen als voor de build. Deze controle heeft geen Android SDK nodig, maakt nooit een nieuwe sleutel aan en controleert de alias, PrivateKeyEntry en SHA-256 van het certificaat. Geef voor een bestaande installatie de SHA-256 van het huidige APK-certificaat mee via `APK_EXPECTED_SIGNER_SHA256`. Zonder die waarde is compatibiliteit met de geïnstalleerde APK niet aangetoond. De controle bewijst nog niet dat het privésleutelwachtwoord voor APK-ondertekening correct is; de daadwerkelijke ondertekening en nacontrole blijven verplicht. Gebruik de bestaande lokale sleutel, deel geen sleutelbestand of wachtwoord.

### Updatecompatibiliteit vanuit de bestaande APK

Kopieer uitsluitend de geïnstalleerde base-APK van `nl.wardesk.app` naar een toegankelijke locatie, zonder te verwijderen of appgegevens te wissen. Voer op de bestaande bouwomgeving met Android Build Tools 35 en originele sleutel `bash android/check-update.sh /pad/naar/bestaande-WAR-DESK.apk` uit. Het script verifieert de APK-handtekening, pakketnaam, oudere versiecode en overeenkomst met het lokale ondertekeningscertificaat. Alleen één ondertekenaar wordt ondersteund; sleutelrotatie wordt niet beoordeeld. De referentie moet daadwerkelijk uit de gewenste installatie komen. Het script bouwt niets en genereert nooit een nieuwe sleutel. Bij slagen wordt de te gebruiken publieke certificaatfingerprint getoond. Geef die mee aan de latere build via `APK_EXPECTED_SIGNER_SHA256`. Deel geen sleutelbestand of wachtwoord.

## Separate WAR DESK APEX installation

Select `APK_VARIANT=apex` for `nl.wardesk.apex`, launcher label WAR DESK APEX, separate Android storage and a dedicated vector/adaptive metallic A emblem. Legacy package and branding remain the default. The native source/resource transformation is temporary; both variants use the same staged web code. For APEX a persistent explicitly supplied keystore, alias and recorded public SHA-256 are mandatory before compiling. Never use the legacy debug fallback. Create the permanent key only once on the user's own build host, outside the Git repository, and keep an encrypted backup. Use `APK_VARIANT=apex bash android/build-apk.sh --check-signing` with local key settings, then set `APK_EXPECTED_SIGNER_SHA256` to the verified digest for `APK_VARIANT=apex bash android/build-apk.sh`. Output defaults to `android/build/WAR-DESK-APEX-1.2.2.apk`. The legacy app is not uninstalled, replaced or migrated. The APEX variant uses the isolated APEX Worker for AI requests. Device approval is required; the legacy application continues to use its original AI endpoint. A configured service is not evidence of live model quality. For future APEX updates use `APK_VARIANT=apex bash android/check-update.sh <APEX-reference.apk>`.
