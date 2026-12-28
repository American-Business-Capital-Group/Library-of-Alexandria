"""Synthetic end-to-end checks. Never read real source parts."""
import gzip
import hashlib
import json
from pathlib import Path
import random
import re
import subprocess
import sys
import tempfile
import unicodedata
import unittest

PACKER = Path(__file__).with_name('pack-openalex.py')


def expected_title(title):
    s = unicodedata.normalize('NFKD', title or '')
    s = ''.join(c for c in s if unicodedata.category(c)[0] != 'M').lower()
    return ' '.join(''.join(c if unicodedata.category(c)[0] in 'LN' else ' ' for c in s).split())


class PackTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.inputs = self.root / 'parts'
        self.inputs.mkdir()
        self.output = self.root / 'packed'
        self.scratch = self.root / 'scratch'

    def write(self, n, rows):
        with gzip.open(self.inputs / f'{n:04d}.jsonl.gz', 'wt', encoding='utf8') as f:
            for row in rows:
                f.write(json.dumps(row, ensure_ascii=False, separators=(',', ':')) + '\n')

    def pack(self, parts, *options, fail=False):
        result = subprocess.run([sys.executable, str(PACKER), '--input', str(self.inputs),
                                 '--scratch', str(self.scratch), '--output', str(self.output),
                                 '--parts', str(parts), '--jobs', '2', *options],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode != 0, fail, result.stdout + result.stderr)
        return result.stdout + result.stderr

    def unpack(self):
        manifest = json.loads((self.output / 'manifest.json').read_bytes())
        self.assertEqual(manifest['version'], '2026-10-14')
        self.assertEqual(manifest['size'], 1024)
        files, offsets, original = {}, {}, []
        for filename, expected_sha in manifest['files'].items():
            self.assertRegex(filename, re.compile(r'^\d{5}\.bin$'))
            data = (self.output / filename).read_bytes()
            self.assertLessEqual(len(data), 2000000)
            self.assertEqual(hashlib.sha256(data).hexdigest(), expected_sha)
            files[filename], offsets[filename] = data, 0
        for i, (key, filename, offset, size) in enumerate(manifest['chunks']):
            self.assertEqual(offsets[filename], offset)
            rows = json.loads(gzip.decompress(files[filename][offset:offset + size]))
            self.assertEqual(len(rows), min(1024, manifest['count'] - i * 1024))
            self.assertEqual(key, expected_title(rows[0][1]))
            offsets[filename] += size
            original.extend(rows)
        self.assertEqual({name: len(data) for name, data in files.items()}, offsets)
        self.assertEqual(len(original), manifest['count'])
        return original

    def test_unicode_paging_and_resume(self):
        titles = ['École', 'e\u0301cole', 'ECOLE', 'Z', '① Café', 'Ａ', 'Αθήνα',
                  None, '', '𐐀', '中', 'آداب', 'Times—New', 'École 3', 'फूल',
                  'A   b:c', 'F_oo', '사과', '!!!!', 'n\nb', 'q\tb']
        rows = [[f'W{n}', titles[n % len(titles)], None if n % 2 else 1990, n % 2 == 0, None] for n in range(2600)]
        rows += [[f'W{n}', 'shared title', 2001, True, 'en'] for n in range(2600, 5200)]
        random.Random(17).shuffle(rows)
        for n in range(32):
            self.write(n, rows[n::33])
        self.assertIn('Staged 32/34', self.pack(34, '--stage-only'))
        self.assertFalse(self.output.exists())
        self.assertIn('missing parts', self.pack(34, fail=True))
        self.write(32, rows[32::33])
        self.write(33, [])
        self.assertIn('"cached_groups": 1', self.pack(34))
        self.assertEqual(self.unpack(), sorted(rows, key=lambda row: (expected_title(row[1]), row[0])))
        self.assertIn('"cached_groups": 2', self.pack(34))

    def test_conflicting_ids_never_publish(self):
        self.write(0, [['W2', 'A', None, False, None]])
        self.write(1, [['W2', 'Z', 2026, True, 'es']])
        self.assertIn('Duplicate OpenAlex ID W2', self.pack(2, fail=True))
        self.assertFalse((self.output / 'manifest.json').exists())

    def test_input_fingerprint_checked_even_if_sort_is_cached(self):
        self.write(0, [['W1', 'Title', None, False, None]])
        audit = self.root / 'audit'
        audit.mkdir()
        sha = hashlib.sha256((self.inputs / '0000.jsonl.gz').read_bytes()).hexdigest()
        entry = audit / '0000.json'
        entry.write_text(json.dumps(dict(part=0, books=1, sha256=sha)))
        self.pack(1, '--audit', str(audit), '--stage-only')
        entry.write_text(json.dumps(dict(part=0, books=2, sha256=sha)))
        self.assertIn('row count differs', self.pack(1, '--audit', str(audit), fail=True))
        entry.write_text(json.dumps(dict(part=0, books=1, sha256='0' * 64)))
        self.assertIn('Input audit mismatch', self.pack(1, '--audit', str(audit), fail=True))
        self.assertFalse(self.output.exists())

    def test_multiple_bundles(self):
        rng = random.Random(8)
        rows = [[f'W{n}', rng.randbytes(96).hex(), 1905, False, 'en'] for n in range(20000)]
        self.write(0, rows)
        self.pack(1)
        self.assertGreater(len(list(self.output.glob('*.bin'))), 1)
        self.assertEqual(self.unpack(), sorted(rows, key=lambda r: r[1]))


if __name__ == '__main__':
    unittest.main()
