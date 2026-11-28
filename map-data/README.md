# Kaartgegevens

- `countries.geojson` bevat 177 gegeneraliseerde landgrenzen uit Natural Earth 1:110m, versie 5.1.2. Natural Earth publiceert deze data als publiek domein. Het bestand bevat de oorspronkelijke polygonen met coördinaten afgerond op vier decimalen, plus de namen en codes die de app gebruikt. De dataset levert een basislaag voor oriëntatie. [Bronbestand](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_110m_admin_0_countries.geojson)
- De app levert Leaflet 1.9.4 en MarkerCluster 1.5.3 mee. Hun licenties staan in `vendor/leaflet`. [Leaflet](https://github.com/Leaflet/Leaflet/tree/v1.9.4) · [MarkerCluster](https://github.com/Leaflet/Leaflet.markercluster/tree/v1.5.3)
- De installatie van de serviceworker slaat de kaartmotor en de gegeneraliseerde grenzen lokaal op. CARTO levert aanvullende rastertegels. Regionale grenzen laden apart, via een directe bron of de bestaande WAR DESK-proxy's, en worden opgeslagen in IndexedDB.
