"""Check the supplemental ISBN index against matching offline DOAB exports.

python3 scripts/doab-isbns.py DOAB.csv books-access.jsonl

The JSONL must be the input to index-doab.py. Add --write only after
reviewing changes in the metadata and the verified publisher imprints.
Use --deliveries to check coverage against verified publication receipts.
"""
import argparse
import csv
import json
from pathlib import Path
import re
import runpy

SCRIPTS = Path(__file__).resolve().parent
OUTPUT = SCRIPTS.parent / "server" / "doab-isbn-data.ts"
validate = runpy.run_path(str(SCRIPTS / "doab-languages.py"))

# Electronic ISBNs read from publisher PDF imprint pages during the reading
# audits. Require the exact DOAB handle and DOI. Never extract an ISBN from
# the DOI itself. The audit batch is included for each group of editions.
IMPRINTS = {
    # Batch 0078
    "97962": ("10.38107/035", "9783907297353"),
    # Batch 0081
    "39035": ("10.1007/978-3-030-43279-9", "9783030432799"),
    "28607": ("10.1007/978-3-030-26114-6", "9783030261146"),
    "35798": ("10.1007/978-3-030-11373-5", "9783030113735"),
    # Batch 0082
    "39113": ("10.1007/978-3-319-89557-4", "9783319895574"),
    "26928": ("10.1007/978-981-13-0298-5", "9789811302985"),
    # Batch 0083
    "26339": ("10.1007/978-3-030-00123-0", "9783030001230"),
    "37818": ("10.1007/978-3-030-27968-4", "9783030279684"),
    # Batch 0084
    "36024": ("10.1007/978-3-030-13363-4", "9783030133634"),
    "28002": ("10.1007/978-3-030-11735-1", "9783030117351"),
    # Batch 0085
    "37444": ("10.1007/978-3-030-32893-1", "9783030328931"),
    # Batch 0086
    "39104": ("10.1007/978-981-13-1214-4", "9789811312144"),
    # Batch 0087
    "27605": ("10.26530/oapen_603356", "9783946234029"),
    "36181": ("10.17169/langsci.b19.294", "9783944675657"),
    # Batch 0089
    "32527": ("10.1007/978-3-030-04363-6", "9783030043636"),
}


def isbn(value):
    """Accept one complete ISBN field, never a number embedded in other text."""
    code = re.sub(r"[\s\u00ad\u2010-\u2015\u2212-]", "", value).upper()
    if re.fullmatch(r"97[89][0-9]{10}", code) and not code.startswith("9790"):
        if sum(int(c) * (3 if n % 2 else 1) for n, c in enumerate(code)) % 10 == 0:
            return code
    elif re.fullmatch(r"[0-9]{9}[0-9X]", code) and code != "0000000000":
        if sum((10 if c == "X" else int(c)) * (10 - n) for n, c in enumerate(code)) % 11 == 0:
            return code
    return None


def family(code):
    # ISBN-10 and its 978 equivalent share nine payload digits. Keep 979
    # numbers separate, as they have no ten-digit counterparts.
    if len(code) == 10:
        return code[:-1]
    return code[3:-1] if code.startswith("978") else code


def load_catalog(lines):
    installed = {}

    def checked_lines():
        for line in lines:
            book = json.loads(line)
            codes = book.get("identifiers", [])
            if not isinstance(codes, list):
                raise ValueError("Invalid identifiers on " + book["id"])
            fields = [book.get("isbn", ""), *codes]
            installed[book["id"][5:]] = {code for raw in fields if (code := isbn(raw))}
            yield line

    return validate["catalog"](checked_lines()), installed


def index(rows, books, installed):
    owners = {}
    candidates = {}

    def register(handle, code):
        key = family(code)
        if owners.setdefault(key, handle) != handle:
            owners[key] = None  # Ambiguous across records, even for suggestions.

    for handle, codes in installed.items():
        for code in codes:
            register(handle, code)

    def checked_rows():
        for row in rows:
            # The shared validator checks type, URI, unique handles, titles,
            # available DOIs and coverage of the complete catalog.
            yield row
            if row["dc.type"] != "book":
                continue
            handle = row["dc.identifier.uri"].removeprefix(validate["PREFIX"])
            codes = {code for field in ("oapen.relation.isbn", "BITSTREAM_ISBN")
                     for raw in row[field].split(";") if (code := isbn(raw))}
            if handle in IMPRINTS:
                doi, code = IMPRINTS[handle]
                if books[handle][1] != doi or isbn(code) != code:
                    raise ValueError("Recheck PDF imprint on " + handle)
                codes.add(code)
            extra = codes - installed[handle]
            if extra:
                candidates[handle] = extra
                for code in extra:
                    register(handle, code)

    validate["index"](checked_rows(), books)
    result = {}
    skipped = 0
    for handle, codes in candidates.items():
        unique = sorted(code for code in codes if owners[family(code)] == handle)
        skipped += len(codes) - len(unique)
        if unique:
            result[handle] = unique
    return result, skipped


def render(data):
    lines = [handle + "\t" + " ".join(data[handle]) for handle in sorted(data)]
    return "export const isbnData = `" + "\n".join(lines) + "`\n"


def check_published(editions, books, installed, supplements):
    """Report gaps without treating a receipt as a source of new aliases."""
    missing = []
    count = 0
    for key, work in editions.items():
        handle = key.removeprefix("doab:")
        if handle not in books:
            raise ValueError(f"Directory entry missing for {key}")
        if validate["doi"](work.get("doi", "")) != books[handle][1]:
            raise ValueError(f"Check directory DOI for {key}")
        known = {family(code) for code in (*installed[handle], *supplements.get(handle, []))}
        fields = [work.get("isbn") or "", *work.get("identifiers", [])]
        codes = set()
        for position, raw in enumerate(fields):
            code = isbn(raw)
            if code:
                codes.add(code)
            elif raw and (position == 0 or re.fullmatch(r"[0-9]{9}[0-9Xx]|97[89][0-9]{10}", raw)):
                raise ValueError(f"Invalid published ISBN for {key}")
        for code in sorted(codes):
            count += 1
            if family(code) not in known:
                missing.append(f"{key} {code}")
    if missing:
        raise ValueError("Review missing directory ISBNs before release\n" + "\n".join(missing))
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("books", type=Path)
    parser.add_argument("--deliveries", type=Path)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    csv.field_size_limit(5_000_000)
    with args.books.open(encoding="utf-8") as stream:
        books, installed = load_catalog(stream)
    with args.csv.open(encoding="utf-8-sig", newline="") as stream:
        data, skipped = index(csv.DictReader(stream), books, installed)
    content = render(data).encode("utf-8")
    print(f"{sum(map(len, data.values()))} supplemental ISBNs across "
          f"{len(data)}/{len(books)} books. Skipped {skipped} ambiguous associations.")
    if args.deliveries:
        receipts = runpy.run_path(str(SCRIPTS / "edition-languages.py"))
        editions = receipts["published_books"](args.deliveries)
        count = check_published(editions, books, installed, data)
        print(f"Matched {count} ISBNs from {len(editions)} published directory editions.")
    if args.write:
        OUTPUT.write_bytes(content)
    elif not OUTPUT.is_file() or OUTPUT.read_bytes() != content:
        raise SystemExit("ISBN index differs. Check the inputs before using --write.")


if __name__ == "__main__":
    main()
