"""Verify the delivered APK includes exactly the staged web assets."""
import sys
from pathlib import Path
from zipfile import ZipFile


apk = Path(sys.argv[1])
stage = Path(sys.argv[2])
prefix = "assets/wardesk/"
expected = {
    prefix + file.relative_to(stage).as_posix(): file
    for file in stage.rglob("*")
    if file.is_file()
}
required = {
    "index.html", "styles.css", "icons/icon-192.png", "map-data/countries.geojson",
    "map-atlas.js", "map-sources.js", "map-data/atlas-places.json", "map-data/territory-archive.json",
    "map-data/atlas-towns.json",
    "ai-access.js", "ai-chat.js", "ai-library-view.js", "ai-history.js", "ai-memory.js", "ai-context.js", "ai-stream.js",
    "news-central.js", "news-provenance.js", "news-network.js", "news-v27.js", "iptv-credentials.js", "iptv-v8.js", "vod-v24.js",
}
if {prefix + name for name in required} - expected.keys():
    raise SystemExit("De productiebundel mist een vereiste module.")

with ZipFile(apk) as package:
    names = package.namelist()
    if len(names) != len(set(names)) or package.testzip() is not None:
        raise SystemExit("De APK bevat dubbele of beschadigde bestanden.")
    actual = {name for name in names if name.startswith("assets/") and not name.endswith("/")}
    if actual != expected.keys():
        raise SystemExit("De APK-assets komen niet overeen met de productie-assets.")
    for name, file in expected.items():
        if package.read(name) != file.read_bytes():
            raise SystemExit(f"Afwijkend APK-bestand: {name}")
    if not package.read("classes.dex").startswith(b"dex\n") or "AndroidManifest.xml" not in names:
        raise SystemExit("Android-bytecode of manifest ontbreekt.")
print(f"APK-bundel geverifieerd: {len(expected)} webbestanden.")
