"""Generate a server-side DOAB language index from two matching offline exports.

Run python3 scripts/doab-languages.py DOAB.csv books-access.jsonl to check the
committed index. Add --write to regenerate it after reviewing the source data.
The JSONL is the input to index-doab.py. No database or network is required.
"""
import argparse
import csv
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

OUTPUT = Path(__file__).resolve().parents[1] / "server" / "doab-language-data.ts"
PREFIX = "https://directory.doabooks.org/handle/20.500.12854/"

# ISO 639-2 codes in this export and their terminology equivalents. Skip
# collective, historical and other codes without an exact ISO 639-1 mapping.
LANGUAGES = dict(pair.split(":") for pair in """
    aar:aa afr:af alb:sq amh:am ara:ar arm:hy aze:az baq:eu bel:be bos:bs
    bul:bg cat:ca che:ce chi:zh cze:cs dan:da dut:nl eng:en est:et fin:fi
    fre:fr ger:de glg:gl gre:el grn:gn hau:ha heb:he hin:hi hrv:hr hun:hu
    ice:is ind:id ita:it jav:jv jpn:ja kin:rw kur:ku lat:la lit:lt ltz:lb
    mac:mk mon:mn nno:nn nob:nb nor:no oci:oc per:fa pol:pl por:pt roh:rm
    rum:ro rus:ru san:sa slo:sk slv:sl spa:es srp:sr swa:sw swe:sv tam:ta
    tib:bo tur:tr ukr:uk wel:cy yid:yi
    bod:bo ces:cs cym:cy deu:de ell:el eus:eu fas:fa fra:fr hye:hy isl:is
    mkd:mk nld:nl ron:ro slk:sk sqi:sq zho:zh
""".split())

# Match the reviewed editions in edition-languages.py by handle AND DOI.
# Stop for fresh review if the edition or source language changes.
CORRECTIONS = {
    "27573": ("10.5281/zenodo.2600163", "spa", "pt"),
    "136779": ("10.5281/zenodo.8434909", "eng", "de"),
    "138051": ("10.5281/zenodo.10451456", "eng", "de"),
    "182853": ("10.5281/zenodo.20538149", "eng", "de"),
}
UNRESOLVED = {"98523", "182544"}


def doi(value):
    # A few exported identifiers have stacked resolver prefixes.
    return re.sub(r"^(?:(?:(?:https?://)?(?:dx\.)?doi\.org/|doi:\s*))+",
                  "", value.strip().lower())


def title(value):
    clean = unicodedata.normalize("NFC", re.sub(r"<[^>]{1,500}>", " ", value)).strip()
    # KBART changes quote punctuation and removes formatting. Preserve
    # punctuation-only titles rather than treating them all as identical.
    return re.sub(r"\W+", "", clean) or clean


def catalog(lines):
    books = {}
    for line in lines:
        book = json.loads(line)
        match = re.fullmatch(r"doab:([1-9][0-9]*(?:\.[0-9]+)*)", book["id"])
        if not match or book["url"] != PREFIX + match[1]:
            raise ValueError("Invalid DOAB ID or URL on " + book["id"])
        handle = match[1]
        if handle in books:
            raise ValueError("Duplicate catalog handle " + handle)
        name = title(book["title"])
        if not name or int(handle.split(".")[0]) > 2**53 - 1:
            raise ValueError("Missing title or unsafe numeric handle " + handle)
        books[handle] = (name, doi(book.get("doi", "")))
    return books


def index(rows, books):
    seen = set()
    result = defaultdict(list)
    for row in rows:
        if None in row or None in row.values():
            raise ValueError("Malformed DOAB CSV row")
        url = row["dc.identifier.uri"]
        handle = url[len(PREFIX):] if url.startswith(PREFIX) else ""
        if row["dc.type"] != "book":
            if handle in books:
                raise ValueError("Conflicting record type for " + handle)
            continue
        if handle not in books or handle in seen:
            raise ValueError("Unexpected or duplicate DOAB book " + url)
        seen.add(handle)
        expected, identifier = books[handle]
        name = title(row["dc.title"])
        if not name or expected not in (name, name + title(row["dc.title.alternative"])):
            raise ValueError("Title mismatch for " + handle)
        if identifier and doi(row["oapen.identifier.doi"]) != identifier:
            raise ValueError("DOI mismatch for " + handle)
        if handle in UNRESOLVED:
            continue
        raw = {code.strip().lower() for code in row["dc.language"].split(";") if code.strip()}
        codes = {LANGUAGES[code] for code in raw if code in LANGUAGES}
        if handle in CORRECTIONS:
            verified, source, corrected = CORRECTIONS[handle]
            known = raw == {source} or (len(raw) == 1 and codes == {corrected})
            if identifier != verified or not known:
                raise ValueError("Review changed correction for " + handle)
            codes = {corrected}
        for code in codes:
            result[code].append(handle)
    if seen != books.keys() or not result:
        raise ValueError(f"Missing {len(books) - len(seen)} books or no usable languages")
    return result


def encode(handles):
    integers = sorted(int(h) for h in handles if "." not in h)
    dotted = sorted((h for h in handles if "." in h),
                    key=lambda h: (tuple(map(int, h.split("."))), h))
    deltas = [str(n - previous) for n, previous in zip(integers, [0] + integers)]
    return " ".join(deltas), " ".join(dotted)


def render(data):
    lines = [
        "// Generated by scripts/doab-languages.py from DOAB CSV and KBART book metadata.",
        "// Each language stores integer handle deltas and literal dotted handles.",
        "export const languageData: Record<string, [string, string]> = {",
    ]
    for code, handles in sorted(data.items()):
        deltas, dotted = encode(handles)
        lines.append(f"  {code}: ['{deltas}', '{dotted}'],")
    return "\n".join(lines + ["}", ""])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("books", type=Path)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    csv.field_size_limit(5_000_000)
    with args.books.open(encoding="utf-8") as stream:
        books = catalog(stream)
    with args.csv.open(encoding="utf-8-sig", newline="") as stream:
        data = index(csv.DictReader(stream), books)
    content = render(data)
    covered = {h for handles in data.values() for h in handles}
    print(f"Covered {len(covered)}/{len(books)} books in {len(data)} languages "
          f"with {sum(map(len, data.values()))} memberships")
    if args.write:
        OUTPUT.write_text(content, encoding="utf-8")
    elif not OUTPUT.exists() or OUTPUT.read_text(encoding="utf-8") != content:
        raise SystemExit("Language index differs. Check the inputs before using --write.")


if __name__ == "__main__":
    main()
