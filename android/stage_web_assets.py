"""Copy the production web app into the Android asset directory."""
import json
import re
import shutil
import sys
from pathlib import Path


def stage(repo: Path, destination: Path) -> None:
    worker = (repo / "sw.js").read_text(encoding="utf-8")
    match = re.search(r"const PRECACHE_ASSETS = \[(.*?)\];", worker, re.S)
    if not match:
        raise ValueError("PRECACHE_ASSETS ontbreekt")
    files = {path for path in re.findall(r"'\./([^']+)'", match.group(1))}
    manifest = json.loads((repo / "manifest.json").read_text(encoding="utf-8"))
    files.update(icon["src"] for icon in manifest["icons"])
    files.update(["icon-maskable.svg"])
    files.update(
        str(path.relative_to(repo))
        for path in (repo / "vendor/leaflet").rglob("*")
        if path.is_file() and path.suffix in {".png", ".txt"}
    )

    if not {"index.html", "styles.css", "map-data/countries.geojson"} <= files:
        raise ValueError("De productie-assets zijn onvolledig")

    for name in sorted(files):
        asset = Path(name)
        if asset.is_absolute() or ".." in asset.parts:
            raise ValueError(f"Ongeldig assetpad: {name}")
        source = repo / asset
        if not source.is_file() or source.is_symlink():
            raise FileNotFoundError(source)
        target = destination / asset
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)


if __name__ == "__main__":
    stage(Path(sys.argv[1]), Path(sys.argv[2]))
