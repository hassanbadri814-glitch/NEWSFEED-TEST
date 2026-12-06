"""Prepare Android sources/resources in a temporary build directory."""
from pathlib import Path
import shutil
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent
NS = "http://schemas.android.com/apk/res/android"
ET.register_namespace("android", NS)

def prepare(variant: str, dest: Path) -> None:
    if variant not in ("legacy", "apex"):
        raise ValueError("Unknown variant")
    dest.mkdir(parents=True, exist_ok=False)
    shutil.copytree(ROOT / "res", dest / "res")
    manifest = ROOT / "AndroidManifest.xml"
    source = ROOT / "src/nl/wardesk/app"
    if variant == "legacy":
        shutil.copyfile(manifest, dest / "AndroidManifest.xml")
        shutil.copytree(source, dest / "src/nl/wardesk/app")
        return
    tree = ET.parse(manifest)
    root = tree.getroot()
    if root.attrib.get("package") != "nl.wardesk.app":
        raise ValueError("Unexpected base package")
    root.set("package", "nl.wardesk.apex")
    app = root.find("application")
    activity = app.find("activity")
    activity.set(f"{{{NS}}}name", "nl.wardesk.apex.MainActivity")
    app.set(f"{{{NS}}}icon", "@drawable/apex_launcher")
    tree.write(dest / "AndroidManifest.xml", encoding="utf-8", xml_declaration=True)
    target = dest / "src/nl/wardesk/apex"
    target.mkdir(parents=True)
    for java in sorted(source.glob("*.java")):
        text = java.read_text(encoding="utf-8")
        if text.count("package nl.wardesk.app;") != 1:
            raise ValueError(f"Unexpected Java package: {java.name}")
        (target / java.name).write_text(text.replace("package nl.wardesk.app;", "package nl.wardesk.apex;", 1), encoding="utf-8")
    resources = dest / "res/values/styles.xml"
    values = ET.parse(resources)
    for entry in values.getroot().findall("string"):
        if entry.get("name") == "app_name":
            entry.text = "WAR DESK APEX"
        elif entry.get("name") == "retry_webview":
            entry.text = "WAR DESK APEX opnieuw openen"
    values.write(resources, encoding="utf-8", xml_declaration=True)
    shutil.copytree(ROOT / "apex-res", dest / "res", dirs_exist_ok=True)

if __name__ == "__main__":
    prepare(sys.argv[1], Path(sys.argv[2]))
