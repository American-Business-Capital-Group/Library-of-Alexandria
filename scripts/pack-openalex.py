#!/usr/bin/env python3
"""Pack the offline OpenAlex 2026-10-14 book parts into range-readable files.

Example invocation from the project root:
  python3 scripts/pack-openalex.py --input ../openalex-bulk/parts \
    --scratch ../openalex-bulk/sort --output ../openalex-bulk/packed

Add --stage-only while extracting. Complete groups of 32 consecutive input
parts are cached by content digest and reused on the next invocation. No
manifest is published until every part is present, IDs are verified unique,
and every bundle is written. Use a new output directory for a new dataset.
"""
import argparse
import collections
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
import contextlib
import gzip
import hashlib
import heapq
import io
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time
import unicodedata

VERSION = '2026-10-14'
ROWS = 1024
FILE_LIMIT = 2_000_000
GROUP = 32
MAX_RUN_BYTES = 32 * 1024**2
MAX_RUN_ROWS = 160_000
FAN_IN = 144
CACHE_VERSION = 'sorted-1-' + unicodedata.unidata_version
WORK_ID = re.compile(r'W[0-9]+\Z')
NON_ALNUM = re.compile(r'[\W_]+')
MARKS = None


def normalize(title):
    """Match the reader's NFKD, delete marks, lowercase, keep letters/numbers."""
    global MARKS
    if not title:
        return ''
    if not title.isascii():
        if MARKS is None:
            MARKS = {i: None for i in range(sys.maxunicode + 1)
                     if unicodedata.category(chr(i)).startswith('M')}
        title = unicodedata.normalize('NFKD', title).translate(MARKS)
    return NON_ALNUM.sub(' ', title.lower()).strip()


def fingerprint(paths, audit):
    digest = hashlib.sha256()
    expected = 0
    for path in paths:
        digest.update(path.name.encode('ascii'))
        part = hashlib.sha256()
        with path.open('rb') as source:
            while block := source.read(1024 * 1024):
                digest.update(block)
                if audit:
                    part.update(block)
        if audit:
            info = json.loads((audit / (path.name[:4] + '.json')).read_bytes())
            if info['part'] != int(path.name[:4]) or info['sha256'] != part.hexdigest():
                raise ValueError(f'Input audit mismatch for {path}')
            expected += info['books']
    return digest.hexdigest(), expected


def flush_run(folder, run_no, records, ids):
    """Rows are keyed by UTF-8 bytes (Unicode codepoint order), then by work ID.

    The tab separator sorts before every possible normalized character, including
    space, so a title sorts before its extensions. The JSON tuple is unchanged.
    """
    for suffix, lines in [('rows', records), ('ids', ids)]:
        lines.sort()
        path = folder / f'{run_no:04d}.{suffix}.gz'
        with gzip.open(path, 'wb', compresslevel=1) as compressed:
            with io.BufferedWriter(compressed, 256 * 1024) as writer:
                writer.writelines(lines)
        lines.clear()


def stage(job):
    scratch, paths, audit = job
    signature, expected = fingerprint(paths, audit)
    target = scratch / (paths[0].name[:4] + '-' + signature)
    if (target / 'stats.json').is_file():
        stats = json.loads((target / 'stats.json').read_text())
        if audit and stats.get('count', 0) != expected:
            raise ValueError(f'Cached row count differs from audit for {target}')
        return target, stats, True
    stats = collections.Counter()
    with tempfile.TemporaryDirectory(dir=scratch, prefix='pending-') as tmp:
        pending = Path(tmp)
        rows, ids = [], []
        run_bytes = 0
        for path in paths:
            with gzip.open(path, 'rb') as source:
                for number, raw in enumerate(source, 1):
                    try:
                        row = json.loads(raw)
                        if not isinstance(row, list) or len(row) != 5:
                            raise ValueError('Expected a five-element JSON array')
                        work, title, year, oa, lang = row
                        if not isinstance(work, str) or not WORK_ID.fullmatch(work):
                            raise ValueError('Invalid OpenAlex work ID')
                        if title is not None and not isinstance(title, str):
                            raise ValueError('Invalid title')
                        key = normalize(title).encode('utf-8')
                    except (ValueError, TypeError) as error:
                        raise ValueError(f'{path}:{number}: {error}') from error
                    ident = work.encode('ascii')
                    line = key + b'\t' + ident + b'\t' + raw.strip() + b'\n'
                    rows.append(line)
                    ids.append(ident + b'\n')
                    run_bytes += len(line)
                    stats['count'] += 1
                    stats['untitled'] += int(not title or not title.strip())
                    stats['blank_key'] += int(not key)
                    stats['open_access'] += int(oa is True)
                    stats['missing_year'] += int(year is None)
                    stats['missing_language'] += int(not lang)
                    if run_bytes >= MAX_RUN_BYTES or len(rows) >= MAX_RUN_ROWS:
                        flush_run(pending, stats['runs'], rows, ids)
                        stats['runs'] += 1
                        run_bytes = 0
        if rows:
            flush_run(pending, stats['runs'], rows, ids)
            stats['runs'] += 1
        stats['parts'] = len(paths)
        if audit and stats['count'] != expected:
            raise ValueError(f'Row count differs from audit for {target}')
        (pending / 'stats.json').write_text(json.dumps(stats), encoding='utf8')
        pending.rename(target)
    return target, dict(stats), False


def merge_files(paths):
    with contextlib.ExitStack() as stack:
        readers = [stack.enter_context(io.BufferedReader(gzip.open(p, 'rb'), 65536)) for p in paths]
        yield from heapq.merge(*readers)


def sorted_lines(paths, scratch):
    """Keep file descriptors and memory bounded even for oversized inputs."""
    with tempfile.TemporaryDirectory(dir=scratch, prefix='merge-') as tmp:
        level = 0
        while len(paths) > FAN_IN:
            blocks = []
            for n in range(0, len(paths), FAN_IN):
                target = Path(tmp) / f'{level}-{n}.gz'
                with gzip.open(target, 'wb', compresslevel=1) as compressed:
                    with io.BufferedWriter(compressed, 256 * 1024) as writer:
                        writer.writelines(merge_files(paths[n:n + FAN_IN]))
                blocks.append(target)
            if level:
                for old in paths:
                    old.unlink()
            paths = blocks
            level += 1
        yield from merge_files(paths)


def verify_ids(paths, scratch, expected):
    previous = None
    total = 0
    for ident in sorted_lines(paths, scratch):
        if ident == previous:
            raise ValueError(f'Duplicate OpenAlex ID {ident.decode().strip()}. Correct the input parts before publication.')
        if previous is not None and previous > ident:
            raise ValueError('Unsorted ID index in scratch directory')
        previous = ident
        total += 1
    if total != expected:
        raise ValueError(f'ID audit expected {expected}, found {total}')


def chunks(lines):
    previous = b''
    items = []
    for line in lines:
        if line < previous:
            raise ValueError('Unsorted title index in scratch directory')
        previous = line
        title, _, raw = line.split(b'\t', 2)
        if not items:
            first = title.decode('utf8')
        items.append(raw[:-1])
        if len(items) == ROWS:
            yield first, len(items), b'[' + b','.join(items) + b']'
            items = []
    if items:
        yield first, len(items), b'[' + b','.join(items) + b']'


def compressed_chunks(lines, jobs):
    pending = collections.deque()
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        for first, size, payload in chunks(lines):
            pending.append((first, size, pool.submit(gzip.compress, payload, compresslevel=6, mtime=0)))
            if len(pending) >= 2 * jobs:
                key, n, future = pending.popleft()
                yield key, n, future.result()
        for key, n, future in pending:
            yield key, n, future.result()


def publish(path, contents):
    """Reuse complete, identical bundles on retry. Never replace unrelated files."""
    digest = hashlib.sha256(contents).hexdigest()
    if path.exists():
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f'{path} differs. Select an empty output directory.')
        return digest
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
        out.write(contents)
    try:
        os.link(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    return digest


def package(paths, scratch, output, jobs, count):
    output.mkdir(parents=True, exist_ok=True)
    files, entries = {}, []
    data = bytearray()
    processed = 0
    start = time.monotonic()
    name = '00001.bin'
    for first, size, member in compressed_chunks(sorted_lines(paths, scratch), jobs):
        if len(member) > FILE_LIMIT:
            raise ValueError('A single compressed chunk exceeds the bundle size limit')
        if data and len(data) + len(member) > FILE_LIMIT:
            files[name] = publish(output / name, data)
            data.clear()
            name = f'{len(files) + 1:05d}.bin'
        entries.append([first, name, len(data), len(member)])
        data.extend(member)
        processed += size
        if len(entries) % 1000 == 0:
            print(f'Packed {processed:,}/{count:,} in {time.monotonic() - start:.1f}s', flush=True)
    if data:
        files[name] = publish(output / name, data)
    if processed != count:
        raise ValueError(f'Row audit expected {count}, found {processed}')
    manifest = dict(version=VERSION, size=ROWS, count=count, chunks=entries, files=files)
    publish(output / 'manifest.json', json.dumps(manifest, separators=(',', ':'), ensure_ascii=False).encode())
    print(f'{processed:,} records, {len(entries):,} chunks, {len(files):,} bundles, '
          f'{sum(entry[3] for entry in entries):,} bytes', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--scratch', required=True, type=Path)
    parser.add_argument('--audit', type=Path, help='Verify extraction audit NNNN.json hashes and book counts')
    parser.add_argument('--parts', type=int, default=1898, help='Expected 0000-based part count')
    parser.add_argument('--jobs', type=int, default=3)
    parser.add_argument('--stage-only', action='store_true', help='Cache all complete groups, without packing')
    args = parser.parse_args()
    if not args.input.is_dir() or not 1 <= args.parts <= 10000 or not 1 <= args.jobs <= 16:
        parser.error('Input must be a directory. Use 1-10000 parts and 1-16 jobs.')
    if len({d.resolve() for d in [args.input, args.scratch, args.output]}) != 3:
        parser.error('Use distinct input, scratch and output directories.')
    start = time.monotonic()
    scratch = args.scratch / CACHE_VERSION
    parts = [args.input / f'{n:04d}.jsonl.gz' for n in range(args.parts)]
    missing = {p for p in parts if not p.is_file() or
               (args.audit and not (args.audit / (p.name[:4] + '.json')).is_file())}
    if missing and not args.stage_only:
        parser.error(f'{len(missing)} missing parts, starting with {min(missing)}. Use --stage-only while extracting.')
    scratch.mkdir(parents=True, exist_ok=True)
    jobs = [(scratch, parts[n:n+GROUP], args.audit) for n in range(0, len(parts), GROUP)
            if missing.isdisjoint(parts[n:n+GROUP])]
    if not jobs:
        print('No complete groups available yet.')
        return
    totals = collections.Counter()
    paths = {'rows': [], 'ids': []}
    with ProcessPoolExecutor(max_workers=min(args.jobs, len(jobs))) as pool:
        for folder, stats, cached in pool.map(stage, jobs):
            totals.update(stats)
            totals['cached_groups'] += int(cached)
            for key in paths:
                paths[key].extend(folder / f'{n:04d}.{key}.gz' for n in range(stats.get('runs', 0)))
            print(f"Staged {totals['parts']:,}/{args.parts:,} parts, {totals['count']:,} rows "
                  f"in {time.monotonic() - start:.1f}s", flush=True)
    print(json.dumps(totals, sort_keys=True), flush=True)
    if args.stage_only:
        return
    verify_ids(paths['ids'], scratch, totals['count'])
    print(f"Verified {totals['count']:,} unique work IDs in {time.monotonic() - start:.1f}s", flush=True)
    package(paths['rows'], scratch, args.output, args.jobs, totals['count'])
    print(f'Finished in {time.monotonic() - start:.1f}s', flush=True)


if __name__ == '__main__':
    main()
