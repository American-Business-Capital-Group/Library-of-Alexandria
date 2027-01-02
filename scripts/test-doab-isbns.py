"""Offline fixtures for the DOAB supplemental ISBN generator."""
import json
from pathlib import Path
import runpy
import unittest

script = runpy.run_path(str(Path(__file__).with_name("doab-isbns.py")))
isbn = script["isbn"]
load_catalog = script["load_catalog"]
index = script["index"]
render = script["render"]
prefix = script["validate"]["PREFIX"]


def book(handle, primary="", others=(), doi="10.1234/example"):
    return json.dumps({"id": "doab:" + handle, "url": prefix + handle,
                       "title": "Title: Subtitle", "doi": doi, "isbn": primary,
                       "identifiers": list(others)})


def row(handle, relation="", bitstream="", doi="10.1234/example"):
    return {"dc.identifier.uri": prefix + handle, "dc.type": "book",
            "dc.title": "Title", "dc.title.alternative": "Subtitle",
            "oapen.identifier.doi": "doi:" + doi, "dc.language": "eng",
            "oapen.relation.isbn": relation, "BITSTREAM_ISBN": bitstream}


class IsbnTest(unittest.TestCase):
    def test_published_coverage_checks_the_right_handle_and_doi_without_importing(self):
        books, installed = load_catalog([book("2", "9781936126460"), book("2.1")])
        supplements = {"2": ["9783946234029"]}
        record = {"doi": "10.1234/example", "isbn": "193612646X",
                  "identifiers": ["OCLC:945783708", "W123", "9783946234029"]}
        check = script["check_published"]
        self.assertEqual(check({"doab:2": record}, books, installed, supplements), 2)
        with self.assertRaisesRegex(ValueError, "doab:2.1"):
            check({"doab:2.1": record}, books, installed, supplements)
        with self.assertRaisesRegex(ValueError, "DOI"):
            check({"doab:2": {**record, "doi": "10.1234/other"}}, books, installed, supplements)
        with self.assertRaisesRegex(ValueError, "Invalid published ISBN"):
            check({"doab:2": {**record, "isbn": "9783946234020"}}, books, installed, supplements)
        with self.assertRaisesRegex(ValueError, "9783946234029"):
            check({"doab:2": record}, books, installed, {})
        self.assertEqual(installed, {"2": {"9781936126460"}, "2.1": set()})

    def test_full_fields_and_checksums_only(self):
        self.assertEqual(isbn(" 1-936126-46-x "), "193612646X")
        self.assertEqual(isbn("978–3–030–11373–5"), "9783030113735")
        self.assertEqual(isbn("979 1 221 50067 7"), "9791221500677")
        for raw in ("", "0000000000", "1936126460", "9783030113734", "9791221500678",
                    "9790060115615", "ISBN:193612646X", "OCLC:1517907829",
                    "9781805119203 (PDF)", "978-3-515-12871-1 8", "9781805119203,9781805119180",
                    "10.1234/9783030113735", "9783030113735`${x}"):
            with self.subTest(raw=raw):
                self.assertIsNone(isbn(raw))

    def test_exact_handles_both_fields_and_deterministic_output(self):
        catalog = load_catalog([book("2", "9780192697271", ["9780192870124", "OCLC:123"]),
                                book("2.1"), book("2.10")])
        rows = [row("2", "9780192697271;9780191966507;9780192870124", "9780191966507"),
                row("2.1", "9781805119203;;9781805119180", "978-1-80511-920-3"),
                row("2.10", bitstream="1 936126 46 X")]
        data, skipped = index(rows, *catalog)
        self.assertEqual(skipped, 0)
        self.assertEqual(render(data), "export const isbnData = `2\t9780191966507\n"
                         "2.1\t9781805119180 9781805119203\n2.10\t193612646X`\n")
        self.assertEqual(index(reversed(rows), *catalog), (data, 0))

    def test_conflicts_with_existing_equivalents_and_other_new_codes(self):
        catalog = load_catalog([book("1", "193612646X"), book("2"), book("3")])
        rows = [row("1"), row("2", "9781936126460;9780191966507;9781805119203"),
                row("3", bitstream="9780191966507")]
        self.assertEqual(index(rows, *catalog), ({"2": ["9781805119203"]}, 3))
        self.assertEqual(index(reversed(rows), *catalog), ({"2": ["9781805119203"]}, 3))

    def test_only_checked_imprints_add_unlisted_isbns(self):
        doi = "10.1007/978-3-030-11373-5"
        catalog = load_catalog([book("35798", others=["OCLC:1103257203"], doi=doi),
                                book("35798.1", doi=doi)])
        rows = [row("35798", doi=doi), row("35798.1", doi=doi)]
        self.assertEqual(index(rows, *catalog), ({"35798": ["9783030113735"]}, 0))
        # The same eISBN already present on this book is redundant. If
        # installed on another edition instead, the new link is ambiguous.
        redundant = load_catalog([book("35798", "9783030113735", doi=doi)])
        self.assertEqual(index(rows[:1], *redundant), ({}, 0))
        conflict = load_catalog([book("35798", doi=doi), book("35798.1", "9783030113735", doi=doi)])
        self.assertEqual(index(rows, *conflict), ({}, 1))
        with self.assertRaisesRegex(ValueError, "imprint"):
            index([row("35798")], *load_catalog([book("35798")]))

    def test_mismatched_and_incomplete_snapshots_are_rejected(self):
        catalog = load_catalog([book("7")])
        correct = row("7", "9780191966507")
        for invalid in ([], [correct, correct], [row("7.1")], [row("7", doi="10.1234/other")],
                        [{**correct, "dc.title": "Other"}], [{**correct, "dc.type": "chapter"}],
                        [{**correct, "dc.identifier.uri": "https://example.org/7"}],
                        [{**correct, "BITSTREAM_ISBN": None}]):
            with self.subTest(rows=invalid), self.assertRaises(ValueError):
                index(invalid, *catalog)


if __name__ == "__main__":
    unittest.main()
