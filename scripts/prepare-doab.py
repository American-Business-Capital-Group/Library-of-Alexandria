#!/usr/bin/env python3
"""Stream DOAB's CC0 KBART monograph metadata into Library Work JSONL.

curl -fSL https://memo.doabooks.org/file/oapen/DOAB_KBART_books.tsv -o DOAB_KBART_books.tsv
python3 normalize.py DOAB_KBART_books.tsv > books.jsonl
See https://doabooks.org/en/librarians/doab-metadata. The metadata license does
not apply to the full texts, which remain with their providers.
"""
import csv
import json
import re
import sys
from collections import Counter
from urllib.parse import urlsplit

SOURCE = "Directory of Open Access Books"
PREFIX = "20.500.12854/"
HANDLE = re.compile(r"^20\.500\.12854/(\d+(?:\.\d+)*)$")
ISBN = re.compile(r"(?<!\d)(?:97[89]\d{10}|\d{9}[0-9X])(?!\d)",re.I)
DOI = re.compile(r"^(?:(?:https?://)?(?:dx\.)?doi\.org/|doi:\s*)?(10\.\d{4,9}/\S+)$",re.I)

def clean(value, limit):
    return " ".join(re.sub(r"<[^>]{1,500}>|[\x00-\x1f]", " ", value).split())[:limit]

def isbns(r):
    found = {}
    for field in ("online_identifier","print_identifier","other_ISBNs"):
        value = re.sub(r"[\s\u2010-\u2015\u00ad-]+","",r[field])
        for match in ISBN.finditer(value):
            found[match.group().upper()] = True
    return list(found)

def direct_pdf(link):
    if not link.startswith("https://") or len(link)>1800 or re.search(r"[\s\\]",link):
        return
    try:
        parsed = urlsplit(link)
        if parsed.hostname and parsed.username is None and parsed.port in (None,443) and parsed.path.lower().endswith(".pdf"):
            return link
    except ValueError:
        return

def record(r):
    title = clean(r["publication_title"],1000)
    handle = HANDLE.fullmatch(r["title_id"])
    if not handle or not title:
        raise ValueError("Missing DOAB handle or title")
    name = clean(r["first_author"],440)
    editor = clean(r["first_editor"],440)
    if not name and editor:
        name = editor+" (ed.)"
    book = {
        "id":"doab:"+handle[1], "title":title, "authors":[name] if name else [],
        "kind":"nonfiction", "source":SOURCE, "open":True,
        "url":"https://directory.doabooks.org/handle/"+PREFIX+handle[1], "subjects":[],
    }
    if r["coverage_depth"]!="fulltext" or not r["title_url"]:
        book["open"] = False
        book["description"] = "The directory lists individual chapters. It does not provide a full-book link."
    publisher = clean(r["publisher_name"],1000)
    if publisher:
        book["publisher"] = publisher
    year = re.fullmatch(r"[1-9]\d{3}",r["date_monograph_published_print"].strip())
    if year:
        book["year"] = int(year[0])
    numbers = isbns(r)
    if numbers:
        book["isbn"] = numbers[0]
    others = numbers[1:]
    if r["OCLC_Control_Number"].isdigit():
        others.append("OCLC:"+r["OCLC_Control_Number"])
    if others:
        book["identifiers"] = others[:40]
    doi = DOI.fullmatch(r["doi_identifier"].strip())
    if doi and len(doi[1])<=240:
        book["doi"] = doi[1].lower()
    pdf = direct_pdf(r["title_url"])
    if pdf:
        book["pdf"] = pdf
    return book

def write_books(stream,output):
    stats=Counter()
    source=csv.DictReader(stream,delimiter="\t",quoting=csv.QUOTE_NONE)
    if "title_id" not in (source.fieldnames or []):
        raise ValueError("Expected official DOAB KBART books TSV")
    seen=set()
    for r in source:
        stats["input"]+=1
        if None in r or None in r.values() or r["publication_type"]!="monograph":
            raise ValueError("Invalid KBART row "+str(source.line_num))
        book=record(r)
        if book["id"] in seen:
            raise ValueError("Duplicate handle "+book["id"])
        seen.add(book["id"])
        for field in ("isbn","doi","publisher","authors","year","pdf","open"):
            stats[field]+=bool(book.get(field))
        output.write(json.dumps(book,separators=(",",":"),ensure_ascii=False)+"\n")
        stats["output"]+=1
    return dict(stats)

if __name__=="__main__":
    if len(sys.argv)!=2:
        sys.exit("Usage: python3 normalize.py DOAB_KBART_books.tsv > books.jsonl")
    with open(sys.argv[1],"r",encoding="utf-8-sig",newline="") as stream:
        print(json.dumps(write_books(stream,sys.stdout)),file=sys.stderr)
