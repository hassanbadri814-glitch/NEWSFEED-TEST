"""Maak de lokale plaatsnamenindex uit de Natural Earth GeoJSON-bestanden."""
import json
import sys
from pathlib import Path

DISPLAY_NAMES = {
    1159149317: ("Taïz", "Taiz"),
}


def properties(path):
    collection = json.loads(Path(path).read_text(encoding="utf-8"))
    return [feature["properties"] for feature in collection["features"]]


def names(row):
    original = row.get("NAME_NL") or row["NAME"]
    preferred, *extra = DISPLAY_NAMES.get(row["NE_ID"], (original,))
    aliases = dict.fromkeys(
        name.strip() for key in ("NAME", "NAME_EN", "NAMEASCII", "NAMEALT", "NAME_AR")
        for name in (row.get(key) or "").split("|") if name.strip() and name.strip() != preferred
    )
    aliases.update(dict.fromkeys(name for name in [original, *extra] if name != preferred))
    return preferred, list(aliases)


def place(row, kind, latitude, longitude, zoom, priority, country=""):
    name, aliases = names(row)
    return {
        "id": str(row["NE_ID"]), "name": name, "aliases": aliases, "kind": kind,
        "lat": round(latitude, 3), "lng": round(longitude, 3),
        "zoom": zoom, "priority": priority, "country": country
    }


def build(countries, cities):
    primary = []
    additional = []
    country_names = {row["ADM0_A3"]: names(row)[0] for row in countries}
    for row in countries:
        zoom = max(2, round(row["MIN_LABEL"]))
        entry = place(row, "land", row["LABEL_Y"], row["LABEL_X"], zoom, 20 - row["LABELRANK"])
        entry["code"] = row["ADM0_A3"]
        primary.append(entry)

    for row in cities:
        capital = row["ADM0CAP"] == 1
        code = row["ADM0_A3"]
        population = row["POP_MAX"]
        rank = row["SCALERANK"]
        if capital:
            zoom = 3 if rank <= 1 else 4
        elif population >= 500000 or rank <= 2:
            zoom = 4
        elif rank <= 5:
            zoom = 5
        elif rank <= 7:
            zoom = 6
        else:
            zoom = 7
        entry = place(row, "hoofdstad" if capital else "stad", row["LATITUDE"], row["LONGITUDE"],
                      zoom, (14 if capital else 9) - rank, country_names.get(code, row["ADM0NAME"]))
        if capital or population >= 150000 or code in {"NLD", "BEL", "MAR", "YEM"}:
            primary.append(entry)
        else:
            additional.append(entry)
    return primary, additional


def write_index(output, entries):
    Path(output).write_text("[\n" + ",\n".join(
        json.dumps(place, ensure_ascii=False, separators=(",", ":")) for place in entries
    ) + "\n]\n", encoding="utf-8")


if __name__ == "__main__":
    _, countries_file, cities_file, main_file, towns_file = sys.argv
    primary, towns = build(properties(countries_file), properties(cities_file))
    write_index(main_file, primary)
    write_index(towns_file, towns)
