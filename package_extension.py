"""Build the installable Thunderbird XPI without local configuration or data."""

import argparse
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def main():
    root = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=root / "extension")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--channel", choices=("overlay", "atn"), default="overlay")
    args = parser.parse_args()

    extension = args.source
    manifest = json.loads((extension / "manifest.json").read_text(encoding="utf-8"))
    store = args.channel == "atn"
    if store:
        manifest.pop("experiment_apis", None)
        manifest["browser_specific_settings"]["gecko"].pop("update_url", None)
        manifest["host_permissions"] = ["http://127.0.0.1/*", "http://localhost/*"]
        manifest["optional_host_permissions"] = ["https://*/*"]
        manifest["action"] = {"default_title": "Open ThunderQuail", "default_icon": "quail.svg"}
        manifest["icons"] = {"48": "quail.svg", "96": "quail.svg"}
    name = "thunderquail-atn.xpi" if store else f"thunderquail-{manifest['version']}.xpi"
    output = args.output or root / "dist" / name
    output.parent.mkdir(parents=True, exist_ok=True)
    asset_types = {".css", ".html", ".js", ".json", ".mjs", ".png", ".svg", ".txt"}
    assets = {path.relative_to(extension).as_posix(): path for path in extension.rglob("*")
              if path.is_file() and not path.is_symlink()
              and not any(part.startswith(".") for part in path.relative_to(extension).parts)
              and path.suffix in asset_types}
    if store:
        assets = {name: path for name, path in assets.items() if not name.startswith("overlay/")}
        for path in (root / "atn").iterdir():
            if path.is_file() and path.suffix in asset_types:
                assets["VENDOR.md" if path.name == "VENDOR.txt" else path.name] = path
    temporary = output.with_suffix(".tmp")
    with ZipFile(temporary, "w") as archive:
        for name, path in sorted(assets.items()):
            data = path.read_bytes()
            if store and name == "manifest.json":
                data = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
            if store and name in {"vendor/marked.mjs", "vendor/purify.es.mjs"}:
                data = data.replace(b"\r\n", b"\n")
            archive.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    temporary.replace(output)
    print(output)


if __name__ == "__main__":
    main()
