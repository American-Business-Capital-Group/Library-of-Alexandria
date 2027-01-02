"""Verify DOI links for books without a DOI field in the installed DOAB export.

Use the CSV and the KBART books *with download URLs* from the same release.
This index provides additional search keys only. It does not change file access.
"""
import argparse
import csv
import json
from pathlib import Path
import re
import runpy

SCRIPTS = Path(__file__).resolve().parent
OUTPUT = SCRIPTS.parent / "src" / "doab-doi-data.ts"
validate = runpy.run_path(str(SCRIPTS / "doab-languages.py"))


def resolver(url):
    """Require one bare resolver URL, with no fragments, tracking or credentials."""
    match = re.fullmatch(r"https?://(?:dx\.)?doi\.org/(10\.[0-9]{4,9}/[a-z0-9._:()/-]+)",
                         url.strip(), flags=re.ASCII | re.I)
    if match and len(match[1]) <= 160 and match[1][-1].isalnum():
        return match[1].lower()


def index(rows, links, books):
    owners = {}
    downloads = {}

    def register(handle, value):
        if value and owners.setdefault(value, handle) != handle:
            owners[value] = None

    for handle, (_, primary) in books.items():
        register(handle, primary)

    def checked_rows():
        for row in rows:
            yield row  # Check complete catalog identity with the shared validator.
            handle = row["dc.identifier.uri"].removeprefix(validate["PREFIX"])
            raw = row["BITSTREAM_Download_URL"].strip()
            register(handle, resolver(raw))
            register(handle, validate["doi"](row["oapen.identifier.doi"]))
            if (row["dc.type"] == "book" and not books[handle][1]
                    and not row["oapen.identifier.doi"].strip() and resolver(raw)):
                downloads[handle] = raw

    validate["index"](checked_rows(), books)
    seen = set()
    candidates = {}
    for row in links:
        match = re.fullmatch(r"20\.500\.12854/([1-9][0-9]*(?:\.[0-9]+)*)", row["title_id"])
        if not match or None in row or None in row.values() or row["publication_type"] != "monograph":
            raise ValueError("Malformed download metadata")
        handle = match[1]
        if handle not in books or handle in seen:
            raise ValueError("Unknown or duplicate download handle " + handle)
        seen.add(handle)
        raw = row["title_url"].strip()
        value = resolver(raw)
        register(handle, value)
        register(handle, validate["doi"](row["doi_identifier"]))
        if (not value or row["coverage_depth"] != "fulltext"
                or row["doi_identifier"].strip() or downloads.get(handle) != raw):
            continue
        if validate["title"](row["publication_title"]) != books[handle][0]:
            raise ValueError("Download title mismatch on " + handle)
        candidates[handle] = value
    # The download edition contains only a subset of the full catalog.
    return {key: value for key, value in candidates.items() if owners[value] == key}


def render(data):
    pairs = [[key, data[key]] for key in sorted(data)]
    return ("// Generated from matching DOAB book links by scripts/doab-dois.py.\n"
            "export const directoryLinks: [string, string][] = [\n"
            + "".join("  " + json.dumps(pair) + ",\n" for pair in pairs) + "]\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("downloads", type=Path)
    parser.add_argument("books", type=Path)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    csv.field_size_limit(5_000_000)
    with args.books.open(encoding="utf-8") as stream:
        books = validate["catalog"](stream)
    with (args.csv.open(encoding="utf-8-sig", newline="") as c,
          args.downloads.open(encoding="utf-8-sig", newline="") as t):
        data = index(csv.DictReader(c), csv.DictReader(t, delimiter="\t", quoting=csv.QUOTE_NONE), books)
    content = render(data)
    if not data:
        raise SystemExit("No matching download links, check the KBART edition")
    if args.write:
        OUTPUT.write_text(content, encoding="utf-8")
    elif OUTPUT.read_text(encoding="utf-8") != content:
        raise SystemExit("DOI links changed, review before regenerating")
    print(f"{len(data)} unique DOI links verified across {len(books)} DOAB books")


if __name__ == "__main__":
    main()
