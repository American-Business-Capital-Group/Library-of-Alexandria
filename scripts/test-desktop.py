"""Check both published desktop ZIPs offline, without extracting or launching them."""
import hashlib
import plistlib
import stat
import struct
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
DOWNLOADS = ROOT / "public" / "downloads"
WINDOWS = ROOT / "desktop" / "windows"


class DesktopPackages(unittest.TestCase):
    def package(self, platform, members):
        archive = ZipFile(DOWNLOADS / f"The-Library-of-Alexandria-{platform}.zip")
        self.addCleanup(archive.close)
        self.assertCountEqual(archive.namelist(), members)  # Also reject duplicate paths.
        for item in archive.infolist():
            self.assertFalse(stat.S_ISLNK(item.external_attr >> 16), item.filename)
            if not item.is_dir():
                self.assertGreater(item.file_size, 0, item.filename)
        self.assertIsNone(archive.testzip())
        return archive

    def test_mac(self):
        app = "The Library of Alexandria.app/"
        root = app + "Contents/"
        exe = root + "MacOS/Library"
        archive = self.package("Mac", [
            app, root, root + "Info.plist", root + "MacOS/", exe,
            root + "Resources/", root + "Resources/Library.icns",
            root + "_CodeSignature/", root + "_CodeSignature/CodeResources",
        ])
        info = plistlib.loads(archive.read(root + "Info.plist"))
        self.assertEqual(info, plistlib.loads((ROOT / "desktop/mac/Info.plist").read_bytes()))
        self.assertEqual(info["CFBundleExecutable"], "Library")
        self.assertEqual(info["CFBundleIconFile"], "Library.icns")
        icon = archive.read(root + "Resources/Library.icns")
        self.assertEqual(struct.unpack_from(">4sI", icon), (b"icns", len(icon)))
        seal = plistlib.loads(archive.read(root + "_CodeSignature/CodeResources"))
        self.assertEqual(seal["files2"]["Resources/Library.icns"]["hash2"], hashlib.sha256(icon).digest())

        self.assertTrue((archive.getinfo(exe).external_attr >> 16) & stat.S_IXUSR)
        data = archive.read(exe)
        # Each big-endian fat_arch entry must point to its own 64-bit Mach-O executable.
        magic, count = struct.unpack_from(">II", data)
        self.assertEqual((magic, count), (0xCAFEBABE, 2))
        cpus = set()
        for index in range(count):
            cpu, _, offset, size, _ = struct.unpack_from(">5I", data, 8 + index * 20)
            self.assertGreaterEqual(size, 32)
            self.assertLessEqual(offset + size, len(data))
            self.assertEqual(struct.unpack_from("<II4xI", data, offset), (0xFEEDFACF, cpu, 2))
            cpus.add(cpu)
        self.assertEqual(cpus, {0x01000007, 0x0100000C})  # x86_64 and arm64

    def test_windows(self):
        # Reuse the build's PE, GUI subsystem, fixed URL and launcher API checks.
        with patch.object(sys, "path", [str(WINDOWS), *sys.path]), patch.object(sys, "dont_write_bytecode", True):
            from build import NAME, check
            from resources import version_data

        archive = self.package("Windows", [NAME, "README.txt", "LICENSE.txt"])
        exe = archive.read(NAME)
        check(exe)
        self.assertTrue((WINDOWS / "app.manifest").read_bytes() in exe, "Wrong application manifest")
        self.assertTrue(version_data() in exe, "Wrong version resource")
        self.assertTrue(archive.read("README.txt") == (WINDOWS / "README.txt").read_bytes(), "Stale README")
        self.assertTrue(archive.read("LICENSE.txt") == (ROOT / "LICENSE").read_bytes(), "Stale license")


if __name__ == "__main__":
    unittest.main()
