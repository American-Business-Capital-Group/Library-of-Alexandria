"""Index the JSONL output of prepare-doab.py for a local installation."""
import json
import pathlib
import sqlite3
import sys
root = pathlib.Path(__file__).resolve().parents[1]
out = pathlib.Path(sys.argv[2])
if out.exists():
    sys.exit('Choose a new, unused SQLite filename.')
db = sqlite3.connect(out)
db.executescript((root/'extras/site/drizzle/0001.sql').read_text())
with db, open(sys.argv[1], encoding='utf-8') as data:
    for n, line in enumerate(data, 1):
        w = json.loads(line)
        db.execute('INSERT INTO doab_books(rowid,handle,title,credit,isbn,codes,doi,publisher,yr,pdf) VALUES (?,?,?,?,?,?,?,?,?,?)',
                   (n, w['id'][5:], w['title'], (w['authors'] or [''])[0], w.get('isbn',''),
                    ' '.join(w.get('identifiers',[])), w.get('doi',''), w.get('publisher',''), w.get('year'), w.get('pdf','')))
    db.execute("INSERT INTO doab_batches VALUES ('local',?)",(n,))
print('Indexed',db.execute('SELECT count(*) FROM doab_books').fetchone()[0])
db.close()
