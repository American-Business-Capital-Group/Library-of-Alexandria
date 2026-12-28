"""Check numbered OpenAlex volumes under a new edition folder and generate its registry."""
import argparse
import hashlib
import json
from pathlib import Path
import re


def registry(folder, complete):
    volumes = []
    total = 0
    version = '2026-10-14'
    for manifest in sorted(folder.glob('[0-9][0-9][0-9][0-9]/manifest.json')):
        volume = manifest.parent
        meta = json.loads(manifest.read_bytes())
        if (volume.name != f'{len(volumes)+1:04d}' or meta['version'] != version
                or meta['size'] != 1024 or meta['count'] < 1
                or len(meta['chunks']) != (meta['count'] + 1023) // 1024):
            raise ValueError(f'Unexpected volume or layout in {volume}')
        ends = {}
        for _, name, offset, length in meta['chunks']:
            if not re.fullmatch(r'[0-9]{5}\.bin', name) or offset != ends.get(name, 0) or length <= 0:
                raise ValueError(f'Invalid range in {volume}')
            ends[name] = offset + length
        if set(ends) != set(meta['files']):
            raise ValueError(f'Invalid file set in {volume}')
        for name, digest in meta['files'].items():
            data = (volume / name).read_bytes()
            if len(data) != ends[name] or hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(f'Checksum or size mismatch in {volume / name}')
        total += meta['count']
        volumes.append(dict(id=volume.name, count=meta['count']))
    if not total:
        raise ValueError('Missing catalog volumes')
    return dict(version=version, volumes=volumes, count=total, complete=complete)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--partial', action='store_true', help='Mark the current edition incomplete')
    args = parser.parse_args()
    data = registry(args.folder, not args.partial)
    with (args.folder / 'registry.json').open('x') as out:
        json.dump(data, out, separators=(',', ':'))
    print(f"Checked {data['count']:,} records across {len(data['volumes'])} volumes.")
