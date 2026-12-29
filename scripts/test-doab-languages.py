"""Synthetic checks for the offline DOAB language index."""
import json
from pathlib import Path
import runpy
import unittest

generator = runpy.run_path(str(Path(__file__).with_name("doab-languages.py")))
prefix = generator["PREFIX"]
catalog, index, render = (generator[key] for key in ("catalog", "index", "render"))


def book(handle, doi=""):
    return json.dumps({"id": "doab:" + handle, "url": prefix + handle,
                       "title": "Title : Subtitle", "doi": doi})


def row(handle, languages, doi=""):
    return {"dc.identifier.uri": prefix + handle, "dc.type": "book",
            "dc.title": "<i>Title</i>", "dc.title.alternative": "Subtitle",
            "oapen.identifier.doi": doi, "dc.language": languages}


class LanguageTest(unittest.TestCase):
    def test_multilingual_deltas_dotted_and_unknown(self):
        rows = [row("16", "eng"), row("5.10", "deu"), row("5", "ENG ; ger; deu"),
                row("5.1", "ger; mis"), row("8", "mul"), row("10", "")]
        books = catalog(book(h) for h in ("5", "16", "5.10", "5.1", "8", "10"))
        text = render(index(rows, books))
        self.assertEqual(text, render(index(reversed(rows), books)))
        self.assertIn("en: ['5 11', '']", text)
        self.assertIn("de: ['5', '5.1 5.10']", text)
        self.assertEqual(set(index(rows, books)), {"en", "de"})

    def test_reviewer_decisions_require_edition_identity(self):
        doi = "10.5281/zenodo.2600163"
        books = catalog([book("27573", doi), book("98523"), book("182544")])
        rows = [row("27573", "spa", "doi:https://doi.org/" + doi),
                row("98523", "eng"), row("182544", "eng")]
        self.assertEqual(index(rows, books), {"pt": ["27573"]})
        with self.assertRaises(ValueError):
            index([row("27573", "eng", doi), *rows[1:]], books)
        with self.assertRaises(ValueError):
            index([row("27573", "spa")], catalog([book("27573")]))

    def test_conflicts_stop_generation(self):
        original = row("15", "eng", "10.1234/example")
        books = catalog([book("15", "10.1234/example"), book("15.2")])
        second = row("15.2", "fre")
        for rows in ([original], [original, original, second], [original, second, row("16", "eng")],
                     [original, dict(second, **{"dc.type": "chapter"})],
                     [original, dict(second, **{"dc.title": "Other title"})],
                     [row("15", "eng", "10.1234/other"), second]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                index(rows, books)
        for ids in (["01"], ["9007199254740992"], ["15", "15"], ["15."]):
            with self.subTest(ids=ids), self.assertRaises(ValueError):
                catalog(book(h) for h in ids)


if __name__ == "__main__":
    unittest.main()
