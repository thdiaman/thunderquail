import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]


class PackageTests(unittest.TestCase):
    def test_store_package_keeps_the_addon_id_and_uses_standard_apis(self):
        with tempfile.TemporaryDirectory() as directory:
            overlay = Path(directory) / "overlay.xpi"
            store = Path(directory) / "store.xpi"
            packager = [sys.executable, str(ROOT / "package_extension.py")]
            subprocess.run([*packager, "--output", str(overlay)], check=True, capture_output=True)
            subprocess.run([*packager, "--channel", "atn", "--output", str(store)], check=True, capture_output=True)
            with ZipFile(overlay) as overlay_xpi, ZipFile(store) as store_xpi:
                overlay_manifest = json.loads(overlay_xpi.read("manifest.json"))
                store_manifest = json.loads(store_xpi.read("manifest.json"))
                overlay_gecko = overlay_manifest["browser_specific_settings"]["gecko"]
                store_gecko = store_manifest["browser_specific_settings"]["gecko"]
                self.assertEqual(overlay_gecko["id"], store_gecko["id"])
                self.assertEqual(overlay_manifest["version"], store_manifest["version"])
                self.assertIn("update_url", overlay_gecko)
                self.assertIn("quailOverlay", overlay_manifest["experiment_apis"])
                self.assertNotIn("update_url", store_gecko)
                self.assertNotIn("experiment_apis", store_manifest)
                self.assertFalse(any(name.startswith("overlay/") for name in store_xpi.namelist()))
                self.assertIn("VENDOR.md", store_xpi.namelist())
                self.assertNotIn("VENDOR.txt", store_xpi.namelist())
                self.assertIn(store_manifest["action"]["default_icon"], store_xpi.namelist())
                self.assertNotIn(b"quailOverlay", store_xpi.read("platform.mjs"))
