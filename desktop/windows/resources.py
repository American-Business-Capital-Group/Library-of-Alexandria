"""Generate a Microsoft RES file directly to avoid host resource-tool dependencies."""
import struct


def wide(value):
    return (value + "\x00").encode("utf-16le")


def align(blob):
    return blob + b"\x00" * (-len(blob) % 4)


def version_block(key, value=b"", children=()):
    text = isinstance(value, str)
    if text:
        value = wide(value)
    encoded_length = len(value) // (2 if text else 1)
    body = align(struct.pack("<HHH", 0, encoded_length, int(text or not value)) + wide(key)) + value
    for child in children:
        body = align(body) + child
    return struct.pack("<H", len(body)) + body[2:]


def version_data():
    fixed = struct.pack("<13I", 0xFEEF04BD, 0x10000, 0x10000, 0x20000,
                        0x10000, 0x20000, 0x3f, 0, 0x40004, 1, 0, 0, 0)
    values = {
        "CompanyName": "American Business Capital Group, Inc.",
        "FileDescription": "The Library of Alexandria",
        "FileVersion": "1.02",
        "InternalName": "LibraryOfAlexandria",
        "LegalCopyright": "Copyright 2026 American Business Capital Group, Inc.",
        "OriginalFilename": "The Library of Alexandria.exe",
        "ProductName": "The Library of Alexandria",
        "ProductVersion": "1.02",
    }
    strings = version_block("040904b0", children=[version_block(k, v) for k, v in values.items()])
    locale = version_block("Translation", struct.pack("<HH", 0x409, 1200))
    return version_block("VS_VERSION_INFO", fixed, [
        version_block("StringFileInfo", children=[strings]),
        version_block("VarFileInfo", children=[locale]),
    ])


def entry(kind, number, data):
    # RESOURCEHEADER with numeric type and resource IDs, US English.
    return struct.pack("<IIHHHHIHHII", len(data), 32, 0xffff, kind, 0xffff, number, 0,
                       0x1030 if kind else 0, 0x409 if kind else 0, 0, 0) + align(data)


def compile_resources(work):
    ico = (work / "badge.ico").read_bytes()
    group = bytearray(ico[:6])
    count, = struct.unpack_from("<H", ico, 4)
    bundle = bytearray(entry(0, 0, b""))
    for index in range(count):
        pos = 6 + 16 * index
        size, offset = struct.unpack_from("<II", ico, pos + 8)
        group += ico[pos:pos + 12] + struct.pack("<H", index + 1)
        bundle += entry(3, index + 1, ico[offset:offset + size])
    bundle += entry(14, 1, bytes(group))
    bundle += entry(16, 1, version_data())
    bundle += entry(24, 1, (work / "app.manifest").read_bytes())
    (work / "launcher.res").write_bytes(bundle)
