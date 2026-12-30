"""Build the supplemental DOAB credits from matching offline metadata exports.

python3 scripts/doab-contributors.py DOAB.csv books-access.jsonl --kbart DOAB_KBART_books.tsv

Checks the committed data by default. Use --write after reviewing the input.
The JSONL must be the catalog used by index-doab.py. The optional full KBART
export additionally checks the first contributor of each role separately.
"""
import argparse
import bisect
import csv
import gzip
import html
import json
from pathlib import Path
import re
import runpy
import unicodedata

SCRIPTS = Path(__file__).resolve().parent
SERVER = SCRIPTS.parent / "server"
validate = runpy.run_path(str(SCRIPTS / "doab-languages.py"))
kbart = runpy.run_path(str(SCRIPTS / "prepare-doab.py"))
# Lexical handle boundaries keep unrelated rows in place between refreshes.
BOUNDARIES = ("147000", "172000", "30300", "71300")
STEM = "doab-contributor-data"
ORCID = re.compile(r"\s*\|\s*https?://orcid\.org/\d{4}-\d{4}-\d{4}-\d{3}[\dX]$", re.I)
QUOTES = str.maketrans({"“": '"', "”": '"'})
ENTITY = re.compile(r"&(?:#(?:[0-9]{1,7}|[xX][0-9A-Fa-f]{1,6})|[A-Za-z]{2,16});")
FRAGMENT = re.compile(r"&(?:#[0-9]{1,7}|[A-Za-z]{2,16})(?=,|$)")


def load_catalog(lines):
    primary = {}

    def checked_lines():
        for line in lines:
            book = json.loads(line)
            names = book["authors"]
            if not isinstance(names, list) or len(names) > 1 or (names and not isinstance(names[0], str)):
                raise ValueError("Expected one KBART credit or none on " + book["id"])
            primary[book["id"][5:]] = names[0] if names else ""
            yield line

    return validate["catalog"](checked_lines()), primary


def first_credits(lines, primary):
    first = {}
    for row in csv.DictReader(lines, delimiter="\t", quoting=csv.QUOTE_NONE):
        if None in row or None in row.values() or row["publication_type"] != "monograph":
            raise ValueError("Malformed KBART monograph")
        match = kbart["HANDLE"].fullmatch(row["title_id"])
        if not match or match[1] not in primary or match[1] in first:
            raise ValueError("Invalid or duplicate KBART handle " + row["title_id"])
        author = kbart["clean"](row["first_author"], 440)
        editor = kbart["clean"](row["first_editor"], 440)
        if primary[match[1]] != (author or (editor + " (ed.)" if editor else "")):
            raise ValueError("Installed credit differs from KBART on " + match[1])
        first[match[1]] = (author, editor)
    if first.keys() != primary.keys():
        raise ValueError("Incomplete KBART. Use the full monograph export.")
    return first


def entity(match):
    # Repair only a recognizable character, never guess the missing letters
    # of a damaged name. Decode before splitting, as an entity can end in ';'.
    raw = match[0]
    decoded = html.unescape(raw.rstrip(";") + ";")
    if len(decoded) == 1 and (decoded.isalpha() or decoded in "&'\"\xa0"):
        return decoded
    if raw.endswith(";"):
        raise ValueError("Ambiguous contributor delimiter " + raw)
    return raw


def display(value):
    value = unicodedata.normalize("NFC", FRAGMENT.sub(entity, value))
    value = re.sub("[\u00ad\u200b\ufeff]|\u200d(?=,)", "", value)
    value = kbart["clean"](value, len(value))
    value = ORCID.sub("", value).rstrip(" ,")
    # One export puts a standalone DOI URL in a coauthor slot (41989.2).
    if not value or re.match(r"^https?://\S+$", value, re.I):
        return ""
    if len(value) > 450 or any(ch in value for ch in "\t\n\r;"):
        raise ValueError("Unrepresentable contributor name")
    return value


def same_credit(installed, printed):
    # KBART and CSV differ by one curly quote on 176244 and 158888.
    return ENTITY.sub(entity, installed).translate(QUOTES) == printed.translate(QUOTES)


def remaining(handle, row, primary, first=None):
    # Keep positional empties until after checking the two first-name slots.
    # E.g. 71244 starts with an empty slot and has four real editors after it.
    groups = [ENTITY.sub(entity, row["dc.contributor." + role]).split(";")
              for role in ("author", "editor")]
    heads = tuple(kbart["clean"](group[0], 440) for group in groups)
    author, editor = heads
    expected = author or (editor + " (ed.)" if editor else "")
    if not same_credit(primary, expected) or (
            first is not None and not all(map(same_credit, first, heads))):
        raise ValueError("CSV contributor mismatch on " + handle)
    # 116985 repeats the primary author's name with a decomposed accent.
    # Compare only within its own role and retain all other positions.
    skip = (display(author), "" if author else display(editor))
    # A person may be listed in both roles. Never collapse across roles,
    # truncate the list to the shelf limit, or split organizations on commas.
    return tuple([name for item in group if (name := display(item)) and name != omitted]
                 for group, omitted in zip(groups, skip))


def index(rows, books, primary, first=None):
    result = {}

    def checked_rows():
        for row in rows:
            # The shared validator checks exact URIs, unique book handles,
            # title, DOI, record type and snapshot coverage before any write.
            yield row
            if row["dc.type"] != "book":
                continue
            handle = row["dc.identifier.uri"].removeprefix(validate["PREFIX"])
            pair = remaining(handle, row, primary[handle], first[handle] if first is not None else None)
            if any(pair):
                result[handle] = pair

    validate["index"](checked_rows(), books)
    return result


def line(handle, credits):
    authors, editors = credits
    return handle + "\t" + ";".join(authors) + "\t" + ";".join(editors) + "\n"


def render(data):
    # One physical source line per record. Escape JSON control characters
    # plus the two special template-literal sequences, without folding accents.
    parts = [[] for _ in range(len(BOUNDARIES) + 1)]
    for handle in sorted(data):
        raw = json.dumps(line(handle, data[handle])[:-1], ensure_ascii=False)[1:-1]
        escaped = raw.replace("`", "\\`").replace("${", "\\${")
        parts[bisect.bisect_right(BOUNDARIES, handle)].append(escaped + "\n")
    header = "// Generated by scripts/doab-contributors.py from DOAB CSV and KBART metadata.\n"
    files = {}
    imports = []
    for n, part in enumerate(parts):
        module = f"{STEM}-{n}"
        code = header + "export default `" + "".join(part) + "`\n"
        if len(code.encode("utf-8")) >= 700_000:
            raise ValueError("Rebalance contributor chunk boundaries for " + module)
        files[module + ".ts"] = code
        imports.append(f"import part{n} from './{module}.js'\n")
    names = " + ".join(f"part{n}" for n in range(len(parts)))
    files[STEM + ".ts"] = header + "".join(imports) + f"\nexport const contributorData = {names}\n"
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("books", type=Path)
    parser.add_argument("--kbart", type=Path)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    csv.field_size_limit(5_000_000)
    with args.books.open(encoding="utf-8") as stream:
        books, primary = load_catalog(stream)
    first = None
    if args.kbart:
        with args.kbart.open(encoding="utf-8-sig", newline="") as stream:
            first = first_credits(stream, primary)
    with args.csv.open(encoding="utf-8-sig", newline="") as stream:
        data = index(csv.DictReader(stream), books, primary, first)
    files = render(data)
    raw = "".join(line(h, data[h]) for h in sorted(data)).encode("utf-8")
    print(f"{len(data)}/{len(books)} books with supplemental contributors, "
          f"{sum(len(a) for a, e in data.values())} authors, "
          f"{sum(len(e) for a, e in data.values())} editors, "
          f"{len(gzip.compress(raw, 6, mtime=0))} bytes gzipped")
    for name, content in files.items():
        path = SERVER / name
        if args.write:
            path.write_bytes(content.encode("utf-8"))
        elif not path.exists() or path.read_bytes() != content.encode("utf-8"):
            raise SystemExit(name + " differs. Check inputs before using --write.")


if __name__ == "__main__":
    main()
