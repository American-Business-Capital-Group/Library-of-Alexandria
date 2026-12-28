#!/usr/bin/env python3
"""Report the status of an external OpenAlex metadata working directory.

   python scripts/openalex/report.py ../openalex-bulk
   python scripts/openalex/report.py ../openalex-bulk --check

The first form reports progress while the importer runs. The second verifies
every file digest and decodes each compressed JSON row. It returns a nonzero
status if a part is missing or invalid. Only the Python standard library is
needed. The later pack-openalex.py step audits duplicate work identifiers.
"""

import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import re


def verify(path, stats, totals):
    if hashlib.sha256(path.read_bytes()).hexdigest() != stats["sha256"]:
        raise ValueError(f"Checksum mismatch in {path.name}")
    books = untitled = 0
    with gzip.open(path, "rb") as stream:
        for books, line in enumerate(stream, 1):
            data = json.loads(line.decode("utf-8"))
            if not isinstance(data, list) or len(data) != 5:
                raise ValueError(f"Unexpected array in {path.name} at line {books}")
            work, title, year, access, language = data
            if not (
                isinstance(work, str) and re.fullmatch(r"W[0-9]+", work)
                and isinstance(title, str) and isinstance(access, bool)
                and (year is None or type(year) is int)
                and (language is None or isinstance(language, str))
            ):
                raise ValueError(f"Invalid book metadata in {path.name} at line {books}")
            untitled += not title.strip()
            totals["open_access"] += access
            totals["missing_year"] += year is None
            totals["missing_language"] += not language
            totals["title_oversize"] += len(title) > 1000
    if (books, untitled) != (stats["books"], stats["untitled"]):
        raise ValueError(f"Book count differs from audit in {path.name}")


def report(folder, check):
    snapshot = json.loads((folder / "manifest.json").read_bytes())
    if snapshot["entity"] != "works" or snapshot["format"] != "parquet":
        raise ValueError("Expected the OpenAlex Works Parquet manifest")
    if sum(f["meta"]["record_count"] for f in snapshot["files"]) != snapshot["record_count"]:
        raise ValueError("Manifest total differs from individual files")
    totals = Counter(parts=0, rows=0, books=0)
    missing = []
    for n, entry in enumerate(snapshot["files"]):
        audit = folder / "audit" / f"{n:04d}.json"
        path = folder / "parts" / f"{n:04d}.jsonl.gz"
        if not audit.is_file() or not path.is_file():
            missing.append(n)
            continue
        stats = json.loads(audit.read_bytes())
        if (stats["part"] != n or stats["entry"] != entry
                or stats["rows"] != entry["meta"]["record_count"]
                or path.stat().st_size != stats["output"]):
            raise ValueError(f"Unexpected part or file size for {path.name}")
        if check:
            verify(path, stats, totals)
        for field in ("rows", "books", "bytes", "calls", "untitled", "output"):
            totals[field] += stats[field]
        totals["parts"] += 1
    totals["remaining_parts"] = len(missing)
    totals["remaining_rows"] = snapshot["record_count"] - totals["rows"]
    totals["percent"] = round(totals["rows"] * 100 / snapshot["record_count"], 3)
    return dict(snapshot=snapshot["date"], checked=check, missing=missing[:30], **totals)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("directory", type=Path, help="Directory supplied to stream.py")
    parser.add_argument("--check", action="store_true", help="Verify hashes and parse each record")
    args = parser.parse_args()
    result = report(args.directory.expanduser().resolve(), args.check)
    print(json.dumps(result))
    if args.check and result["remaining_parts"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
