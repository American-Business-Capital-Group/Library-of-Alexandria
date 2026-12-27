"""On macOS, supply Zig 0.14.1, Python 3.10+, and the system sips utility."""
from pathlib import Path
import hashlib
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile
from resources import compile_resources

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PUBLIC = ROOT / "public"
NAME = "The Library of Alexandria.exe"
OUT = PUBLIC / "downloads" / "The-Library-of-Alexandria-Windows.zip"


def icon(work):
    # Store the unaltered badge in Windows ICO format at standard icon sizes.
    sizes = [16, 24, 32, 48, 64, 128, 256]
    entries = bytearray(struct.pack("<HHH", 0, 1, len(sizes)))
    data = bytearray()
    for size in sizes:
        png = work / f"{size}.png"
        subprocess.run(["sips", "-Z", str(size), PUBLIC / "badge.png", "--out", png],
                       check=True, stdout=subprocess.DEVNULL)
        blob = png.read_bytes()
        assert struct.unpack_from(">II", blob, 16) == (size, size)
        offset = 6 + len(sizes) * 16 + len(data)
        entries.extend(struct.pack("<BBBBHHII", size % 256, size % 256,
                                   0, 0, 1, 32, len(blob), offset))
        data.extend(blob)
    (work / "badge.ico").write_bytes(entries + data)


def check(exe):
    assert exe[:2] == b"MZ"
    pos, = struct.unpack_from("<I", exe, 60)
    assert exe[pos:pos+6] == b"PE\x00\x00\x64\x86"  # AMD64
    assert struct.unpack_from("<H", exe, pos + 24)[0] == 0x20b
    assert struct.unpack_from("<H", exe, pos + 24 + 68)[0] == 2  # Windows GUI
    assert b"asInvoker" in exe and b"\x89PNG\r\n\x1a\n" in exe
    for text in ["--app=https://libraryofalexandria.si/library", "msedge.exe", "1.02"]:
        assert text.encode("utf-16le") in exe
    assert b"ShellExecuteW" in exe and b"SHGetFolderPathW" in exe


def build(out):
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        for name in ["launcher.c", "app.manifest"]:
            shutil.copyfile(HERE / name, work / name)
        icon(work)
        compile_resources(work)
        subprocess.run(["zig", "cc", "-target", "x86_64-windows-gnu", "-std=c11",
                        "-Os", "-g0", "-s", "-Wl,--subsystem,windows", "-Wall", "-Wextra",
                        "-Werror", "launcher.c", "launcher.res", "-lshell32", "-luser32",
                        "-lole32", "-o", NAME], check=True, cwd=work)
        exe = (work / NAME).read_bytes()
        check(exe)
        out.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(out, "x") as z:
            for name, data in [(NAME, exe), ("README.txt", (HERE / "README.txt").read_bytes()),
                               ("LICENSE.txt", (ROOT / "LICENSE").read_bytes())]:
                info = zipfile.ZipInfo(name, (2026, 12, 27, 0, 0, 0))
                info.create_system = 0
                info.external_attr = 32
                z.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
        with zipfile.ZipFile(out) as z:
            assert z.testzip() is None
            check(z.read(NAME))
        print(out.name, out.stat().st_size, hashlib.sha256(out.read_bytes()).hexdigest())


if __name__ == "__main__":
    build(Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else OUT)
