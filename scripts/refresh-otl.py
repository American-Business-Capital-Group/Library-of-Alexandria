"""Refresh Open Textbook Library CC0 metadata from two official bulk files.

Run python3 scripts/refresh-otl.py --write with Python 3 and curl installed.
No textbook content or credentials are downloaded or embedded.
"""
import argparse
import csv
import io
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

# https://open.umn.edu/opentextbooks/discovery
ROOT = 'https://open.umn.edu/opentextbooks/'
LANGUAGE = dict(enumeration.split(':') for enumeration in (
    'eng:en spa:es fre:fr fra:fr dut:nl nld:nl ger:de deu:de chi:zh zho:zh pol:pl kor:ko '
    'jpn:ja gre:el ell:el por:pt bul:bg rus:ru aze:az slv:sl ukr:uk swa:sw ita:it ara:ar '
    'hin:hi tur:tr swe:sv heb:he').split())


def bulk(ext):
    return subprocess.check_output([
        'curl', '--fail', '--silent', '--show-error', '--max-time', '90',
        '--max-filesize', '30000000', ROOT + 'download.' + ext,
    ])


def marc_records(raw):
    """The CSV omits language and additional subjects, supplied by MARC 008 and 650."""
    result = {}
    for record in raw.split(b'\x1d'):
        if not record:
            continue
        header, *values, end = record.split(b'\x1e')
        directory = header[24:]
        fields = [directory[n:n+3] for n in range(0, len(directory), 12)]
        if len(fields) != len(values) or end:
            raise ValueError('Malformed MARC directory')
        code = values[fields.index(b'001')].decode()
        if not re.fullmatch(r'OTLid\d+', code):
            raise ValueError('Unknown MARC identifier')
        key = int(code[5:])
        if key in result:
            raise ValueError('Duplicate MARC identifier')
        lang = values[fields.index(b'008')][35:38].decode()
        subjects = [part[1:].decode('utf8').strip() for tag, value in zip(fields, values)
                    if tag == b'650' for part in value.split(b'\x1f')[1:] if part.startswith(b'a')]
        result[key] = (LANGUAGE.get(lang, lang), subjects)
    return result


def direct_pdf(row):
    # An OTL "PDF" format can reference an HTML landing page. Keep only direct
    # assets or explicit Pressbooks links. Omit cookies and tracking parameters.
    for name, kind in row.items():
        if not name.startswith('Type ') or kind != 'PDF':
            continue
        target = urlsplit(row['URL ' + name[5:]].strip())
        if target.scheme != 'https' or not target.hostname or target.username or target.password:
            continue
        if target.path.lower().endswith('.pdf'):
            return urlunsplit((target.scheme, target.netloc, target.path, '', ''))
        if target.path.endswith('/open/download') and target.query in ('type=pdf', 'type=print_pdf'):
            return target.geturl()
    return None


def collect():
    records = marc_records(bulk('mrc'))
    rows = csv.DictReader(io.StringIO(bulk('csv').decode('utf-8-sig'), newline=''))
    output = {}
    for row in rows:
        key = int(row['Otl id'])
        lang, subjects = records[key]
        title = ' '.join(row['Title'].split())
        url = row['Library URL']
        slug = url[len(ROOT + 'textbooks/'):]
        if (key in output or not title or not url.startswith(ROOT + 'textbooks/')
                or not re.fullmatch('[a-zA-Z0-9%-]+', slug)):
            raise ValueError('Unexpected OTL record ' + str(key))
        contributors = [' '.join(person.rsplit(' - ', 1)[0].split()) for person in row['Contributors'].split(' / ')]
        names = [name for name in contributors if name and name != 'Contributing Authors']
        tags = [s for s in subjects if s]
        if not tags:
            tags = [row[s] for s in row if s.startswith('Subject ') and row[s]]
        isbns = [re.sub(r'[-\s]', '', row[col]).upper() for col in ('ISBN13', 'ISBN10')]
        codes = [isbn for isbn in isbns if re.fullmatch(r'(?:97[89]\d{10}|\d{9}[0-9X])', isbn)]
        if len(names) > 60 or len(tags) > 80:
            raise ValueError('Metadata exceeds bookshelf limits')
        output[key] = [key, title, names, int(row['Copyright year'] or '0') or None, lang,
                       row['Publisher'].strip() or None, list(dict.fromkeys(tags)), codes, slug, direct_pdf(row)]
    if set(output) != set(records) or len(output) < 1900:
        raise ValueError('CSV and MARC snapshots disagree or are incomplete. Try again after the next catalog update.')
    return [output[key] for key in sorted(output)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true', help='regenerate server/otl-data.ts')
    args = parser.parse_args()
    books = collect()
    print(f'{len(books)} distinct records, {sum(bool(row[-1]) for row in books)} direct PDF references')
    if args.write:
        generated = Path(__file__).resolve().parents[1] / 'server' / 'otl-data.ts'
        content = [
            '// CC0 catalog metadata from https://open.umn.edu/opentextbooks/discovery',
            '// Generated by python3 scripts/refresh-otl.py --write. No textbook content.',
            'export type OtlRow = [id:number, title:string, authors:string[], year:number|null, language:string,',
            '  publisher:string|null, subjects:string[], isbns:string[], slug:string, pdf:string|null]',
            'export const otlRows: OtlRow[] = [',
            *[json.dumps(book, ensure_ascii=False, separators=(",", ":")) + ',' for book in books],
            ']', '',
        ]
        generated.write_text('\n'.join(content), encoding='utf8')


if __name__ == '__main__':
    main()
