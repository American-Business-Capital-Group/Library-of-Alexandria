#!/usr/bin/env python3
"""Extract CC0 OpenAlex book metadata using anonymous HTTPS byte ranges.

Use Python 3.11+ in a virtual environment. From the repository root:

    python -m pip install "pyarrow>=19,<28" "urllib3>=2.3,<3"
    python scripts/openalex/stream.py ../openalex-bulk --workers 4
    python scripts/openalex/report.py ../openalex-bulk --check

The initial run downloads the public Works manifest. Reuse the same external
working directory to resume. Use a new empty directory for a new snapshot.
For a small smoke test append --parts 0 1. A full run transfers roughly 30 GB
for the 2026-10-14 snapshot, with under 1 GB of compressed output expected.

Each parts/NNNN.jsonl.gz contains one JSON array per type=book record in
manifest order [work ID, title, publication year, open access, language].
Empty titles and null years or languages preserve records with missing fields.
The open access flag comes from the source. No full text is downloaded.

Source https://help.openalex.org/access/snapshot/
"""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import ssl
import time

import pyarrow.compute as pc
import pyarrow.parquet as pq
import urllib3

BASE = "https://openalex.s3.amazonaws.com/"
MANIFEST = BASE + "data/parquet/works/manifest.json"
PART = re.compile(r"s3://openalex/data/parquet/works/updated_date=[0-9-]+/part_[0-9]+\.parquet")
TIMEOUT = urllib3.Timeout(connect=10, read=60)
RETRY = urllib3.Retry(total=3, backoff_factor=1, status_forcelist=[429, 500, 502, 503, 504])
TAGS = ["type", "language", "publication_year"]


def manifest(folder, pool):
    """Pin a valid public manifest before creating any output parts."""
    path = folder / "manifest.json"
    if not path.is_file():
        if any(folder.iterdir()):
            raise ValueError("Choose an empty directory or a previous OpenAlex run")
        response = pool.request("GET", MANIFEST, redirect=False, timeout=TIMEOUT, retries=RETRY)
        if response.status != 200:
            raise ValueError(f"Manifest request failed with HTTP {response.status}")
        raw = response.data
    else:
        raw = path.read_bytes()
    data = json.loads(raw)
    if data.get("entity") != "works" or data.get("format") != "parquet":
        raise ValueError("Expected the OpenAlex Works Parquet manifest")
    files = data["files"]
    if not files or not all(PART.fullmatch(f["url"]) for f in files):
        raise ValueError("Unexpected OpenAlex file path")
    if data["record_count"] != sum(f["meta"]["record_count"] for f in files):
        raise ValueError("Invalid Works record count")
    if not path.exists():
        with path.open("xb") as out:
            out.write(raw)
    return data


class Remote(io.RawIOBase):
    """Seekable Parquet reader with one S3 object version per part."""

    def __init__(self, entry, pool):
        self.pool = pool
        self.size = entry["meta"]["content_length"]
        self.total = self.calls = self.pos = 0
        self.etag = None
        self.url = BASE + entry["url"].removeprefix("s3://openalex/")
        self.buffer = []
        self.tail = self.fetch(max(self.size - 200_000, 0), self.size)
        length = int.from_bytes(self.tail[-8:-4], "little") + 8
        if self.tail[-4:] != b"PAR1" or not 8 < length <= min(self.size, 8_000_000):
            raise ValueError("Invalid Parquet footer")
        if len(self.tail) < length:
            self.tail = self.fetch(self.size - length, self.size - len(self.tail)) + self.tail

    def fetch(self, start, end):
        if not 0 <= start < end <= self.size or end - start > 90_000_000:
            raise ValueError(f"Unexpected range {start} to {end}")
        span = f"{start}-{end-1}"
        headers = {"Range": "bytes=" + span, "Accept-Encoding": "identity"}
        if self.etag:
            headers["If-Match"] = self.etag
        response = self.pool.request(
            "GET", self.url, headers=headers, redirect=False,
            preload_content=False, timeout=TIMEOUT, retries=RETRY,
        )
        try:
            expected = f"bytes {span}/{self.size}"
            if response.status != 206 or response.headers.get("Content-Range") != expected:
                raise ValueError(f"Invalid range response {response.status} for {expected}")
            tag = response.headers.get("ETag")
            if not tag or (self.etag and self.etag != tag):
                raise ValueError("S3 object changed during extraction")
            self.etag = tag
            data = response.read()
            if len(data) != end - start:
                raise IOError("Truncated byte range")
            self.calls += 1
            self.total += len(data)
            return data
        finally:
            response.close()
            response.release_conn()

    def readable(self):
        return True

    def seekable(self):
        return True

    def seek(self, offset, whence=0):
        self.pos = (0, self.pos, self.size)[whence] + offset
        return self.pos

    def tell(self):
        return self.pos

    def read(self, n=-1):
        start = self.pos
        end = self.size if n < 0 else min(start + n, self.size)
        if end <= start:
            return b""
        self.pos = end
        for offset, data in [(self.size - len(self.tail), self.tail), *self.buffer]:
            if start >= offset and end <= offset + len(data):
                return data[start-offset:end-offset]
        return self.fetch(start, end)

    def prefetch(self, group, indexes):
        """Combine adjacent, small column chunks into a single HTTP request."""
        regions = []
        for index in indexes:
            col = group.column(index)
            start = col.dictionary_page_offset or col.data_page_offset
            regions.append((start, start + col.total_compressed_size))
        spans = []
        for start, end in sorted(regions):
            if spans and start <= spans[-1][1] + 8192:
                spans[-1][1] = max(end, spans[-1][1])
            else:
                spans.append([start, end])
        self.buffer = [(lo, self.fetch(lo, hi)) for lo, hi in spans]


def extract(source, entry, output):
    reader = pq.ParquetFile(source, pre_buffer=False, buffer_size=0, page_checksum_verification=True)
    meta = reader.metadata
    if meta.num_rows != entry["meta"]["record_count"]:
        raise ValueError("Parquet row count differs from manifest")
    columns = {meta.schema.column(n).path: n for n in range(meta.num_columns)}
    rows = books = untitled = 0
    for n in range(meta.num_row_groups):
        group = meta.row_group(n)
        source.prefetch(group, [columns[tag] for tag in TAGS])
        tags = reader.read_row_group(n, columns=TAGS, use_threads=False)
        source.buffer.clear()
        if tags.num_rows != group.num_rows:
            raise ValueError("Truncated row group")
        rows += tags.num_rows
        mask = pc.equal(tags["type"], "book")
        if not pc.any(mask).as_py():
            continue
        tags = tags.filter(mask)
        data = reader.read_row_group(
            n, columns=["id", "title", "open_access.is_oa"], use_threads=False,
        ).filter(mask)
        access = pc.struct_field(data["open_access"], "is_oa")
        values = zip(
            data["id"].to_pylist(), data["title"].to_pylist(),
            tags["publication_year"].to_pylist(), access.to_pylist(),
            tags["language"].to_pylist(), strict=True,
        )
        for work, title, year, flag, lang in values:
            key = work.rsplit("/", 1)[-1]
            if not re.fullmatch(r"W[0-9]+", key):
                raise ValueError("Unexpected OpenAlex work ID")
            if not title or not title.strip():
                untitled += 1
            record = [key, title or "", year, bool(flag), lang]
            output.write((json.dumps(record, separators=(",", ":"), ensure_ascii=False) + "\n").encode())
            books += 1
    if rows != meta.num_rows:
        raise ValueError("Row groups do not cover the shard")
    return rows, books, untitled


def write_part(folder, pool, n, entry):
    started = time.monotonic()
    out = folder / "parts" / f"{n:04d}.jsonl.gz"
    stats = folder / "audit" / f"{n:04d}.json"
    if stats.is_file() and out.is_file():
        old = json.loads(stats.read_bytes())
        if old["entry"] != entry or old["part"] != n:
            raise ValueError("Mismatched manifest. Use a separate working directory.")
        if old["sha256"] == hashlib.sha256(out.read_bytes()).hexdigest():
            return old | {"skip": True}
    if shutil.disk_usage(folder).free < 1_000_000_000:
        raise ValueError("Less than 1 GB free in the working directory")
    partial = out.with_suffix(".tmp")
    with Remote(entry, pool) as source, partial.open("wb") as raw:
        with gzip.GzipFile(filename="", fileobj=raw, mode="wb", compresslevel=3, mtime=0) as fp:
            rows, books, untitled = extract(source, entry, fp)
    with gzip.open(partial, "rb") as fp:
        if sum(1 for _ in fp) != books:
            raise ValueError("Output record count mismatch")
    result = dict(
        part=n, rows=rows, books=books, untitled=untitled, bytes=source.total,
        calls=source.calls, seconds=round(time.monotonic() - started, 2), entry=entry,
        etag=source.etag, sha256=hashlib.sha256(partial.read_bytes()).hexdigest(),
        output=partial.stat().st_size,
    )
    check = stats.with_suffix(".tmp")
    check.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
    os.replace(partial, out)
    os.replace(check, stats)
    return result


def run_part(folder, pool, n, entry):
    for retry in range(4):
        try:
            return write_part(folder, pool, n, entry)
        except (urllib3.exceptions.HTTPError, OSError):
            if retry == 3:
                raise
            time.sleep(2**retry)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("directory", type=Path, help="Dedicated folder outside the repository")
    parser.add_argument("--workers", type=int, choices=range(1, 9), default=4)
    parser.add_argument("--parts", type=int, nargs="+", help="Only these zero-based part numbers")
    args = parser.parse_args()
    folder = args.directory.expanduser().resolve()
    if folder.is_relative_to(Path(__file__).resolve().parents[2]):
        parser.error("Keep downloaded data outside the source repository")
    folder.mkdir(parents=True, exist_ok=True)
    context = ssl.create_default_context()
    if not context.get_ca_certs() and Path("/etc/ssl/cert.pem").is_file():
        context.load_verify_locations("/etc/ssl/cert.pem")
    pool = urllib3.PoolManager(maxsize=args.workers, block=True, ssl_context=context)
    snapshot = manifest(folder, pool)
    files = snapshot["files"]
    ids = sorted(set(args.parts)) if args.parts else list(range(len(files)))
    if ids[0] < 0 or ids[-1] >= len(files):
        parser.error("Part number outside the manifest")
    for name in ("parts", "audit"):
        (folder / name).mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=args.workers) as workers:
        jobs = {workers.submit(run_part, folder, pool, i, files[i]): i for i in ids}
        try:
            for num, task in enumerate(as_completed(jobs), 1):
                info = task.result()
                print(json.dumps(dict(
                    done=num, requested=len(ids), part=info["part"],
                    books=info["books"], reused=info.get("skip", False),
                )), flush=True)
        finally:
            for job in jobs:
                job.cancel()


if __name__ == "__main__":
    main()
