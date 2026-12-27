"""Read only the specifically selected, approved collection. Never follow linked articles."""
from contextlib import closing
import hashlib
from itertools import islice
import json
from pathlib import Path
import sqlite3
from urllib.parse import quote
import xml.etree.ElementTree as ET
import zipfile

MEDLINE_SHA = "58ba36822592916e3f2db5fdfce10319a440fbd76bd2a924fe0541e708f9f966"
DEC_SHA = "96f21159024397d6b9005feca2b3b8d1580fdc488c8435b746bc97970fdc5f2f"
CREDITS = {
    "medical-2026-12": "Courtesy of MedlinePlus from the National Library of Medicine. English health topic summaries, 2026-12-26. https://medlineplus.gov/xml/mplus_topics_compressed_2026-12-26.zip",
    "medical": "Courtesy of MedlinePlus from the National Library of Medicine. English health topic summaries, 2026-10-15. https://medlineplus.gov/about/using/usingcontent/",
    "dictionary": "English Wiktionary contributors via Kaikki / Wiktextract. CC BY-SA 4.0. https://kaikki.org/dictionary/rawdata.html",
    "wikipedia": "Wikipedia contributors. English Wikipedia via Kiwix, 2026-06. CC BY-SA 4.0. https://en.wikipedia.org/wiki/Wikipedia:Copyrights",
    "files": "Owner-approved text, Markdown and PDF files. Keep their original source records.",
}


def parse_html(html):
    from bs4 import BeautifulSoup
    root = BeautifulSoup(html, "html.parser")
    for tag in root.select("script,style,nav,footer,sup.reference,ol.references,.reflist,.navbox"):
        tag.decompose()
    return " ".join(root.stripped_strings)


def medical(data, digest=MEDLINE_SHA):
    # Accept the selected snapshot only. Do not follow any links in the XML.
    source = data / "medical/medlineplus-source.zip"
    with source.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != digest:
            raise ValueError("Unexpected MedlinePlus snapshot. Check the release and reuse terms first.")
    with zipfile.ZipFile(source) as z:
        xml, = [entry for entry in z.infolist() if entry.filename.endswith(".xml")]
        if xml.file_size > 64 * 1024**2:
            raise ValueError("Unexpected XML size.")
        with z.open(xml) as stream:
            for _, elem in ET.iterparse(stream):
                if elem.tag != "health-topic":
                    continue
                if elem.get("language") == "English":
                    text = parse_html(elem.findtext("full-summary") or "")
                    if text:
                        yield elem.get("url"), elem.get("title") + "\n" + text
                elem.clear()


def dictionary(data):
    db = data / "dictionary/dictionary.sqlite3"
    with closing(sqlite3.connect(db.as_uri() + "?immutable=1&mode=ro", uri=True)) as conn:
        conn.execute("PRAGMA query_only=ON")
        conn.execute("PRAGMA trusted_schema=OFF")
        for word, language, pos, text in conn.execute("SELECT word,language,pos,definitions FROM entries"):
            if text.strip():
                yield "https://en.wiktionary.org/wiki/" + quote(word), f"{word} ({language}, {pos})\n{text}"


def wikipedia(data):
    from libzim.reader import Archive
    archive = Archive(str(data / "wikipedia_en_all_nopic_2026-06.zim"))
    for entry in archive:
        if entry.is_redirect:
            continue
        item = entry.get_item()
        if item.mimetype != "text/html":
            continue
        text = parse_html(bytes(item.content).decode("utf-8", errors="replace"))
        if text:
            yield "https://en.wikipedia.org/wiki/" + quote(entry.title.replace(" ", "_")), text


def files(folder):
    # Deliberately flat. A selected directory never causes a home-directory crawl.
    for path in sorted(folder.iterdir()):
        if path.is_symlink() or not path.is_file() or path.name.startswith("."):
            continue
        if path.suffix.lower() in (".txt", ".md"):
            text = path.read_text(encoding="utf-8")
        elif path.suffix.lower() == ".pdf":
            from pypdf import PdfReader
            pdf = PdfReader(path)
            if pdf.is_encrypted:
                raise ValueError("Encrypted PDFs cannot be used.")
            text = "\n".join(p.extract_text() or "" for p in pdf.pages)
        else:
            continue
        if not text.strip():
            raise ValueError("No usable text in a file. Check scans for an OCR text layer.")
        yield "", text


def documents(root: Path, source: str, limit: int | None):
    folder = root.resolve(strict=True)
    if source != "files":
        folder /= "data"
    reader = {"medical": medical, "medical-2026-12": lambda base: medical(base, DEC_SHA), "dictionary": dictionary, "wikipedia": wikipedia, "files": files}[source]
    for url, text in islice(reader(folder), limit):
        yield url, text.strip().replace("<|", "‹|").replace("|>", "|›")


def batches(text, tokenizer, window):
    # Reuse the last token as context so each token after the first is a target once.
    tokens = tokenizer.encode(text, add_special_tokens=False) + [tokenizer.eos_token_id]
    for at in range(0, len(tokens) - 1, window):
        yield tokens[at:at + window + 1]
