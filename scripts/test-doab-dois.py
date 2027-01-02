"""Small offline examples for DOI link recovery and ambiguity handling."""
from pathlib import Path
import runpy
import unittest

script = runpy.run_path(str(Path(__file__).with_name("doab-dois.py")))
index = script["index"]
resolver = script["resolver"]
prefix = script["validate"]["PREFIX"]
value = "10.7551/mitpress/12366.001.0001"
url = "https://doi.org/" + value


def row(handle, doi="", link=url):
    return {"dc.identifier.uri": prefix + handle, "dc.type": "book", "dc.language": "eng",
            "dc.title": "Title", "dc.title.alternative": "",
            "oapen.identifier.doi": doi, "BITSTREAM_Download_URL": link}


def kb(handle, **fields):
    return {"title_id": "20.500.12854/" + handle, "publication_type": "monograph",
            "publication_title": "Title", "title_url": url, "doi_identifier": "",
            "coverage_depth": "fulltext", **fields}


class DoabDoiTests(unittest.TestCase):
    books = {"11.2": ("Title", "")}

    def test_exact_link_and_dotted_handle(self):
        self.assertEqual(index([row("11.2")], [kb("11.2")], self.books), {"11.2": value})
        self.assertEqual(resolver(url.upper()), value)
        for bad in [url+"?abc", url+"#", url+";", url+".", url+" 2", value, url+"|"+url,
                    url.replace("doi.org", "doi.org@host"), url.replace("doi.org", "notdoi.org")]:
            self.assertIsNone(resolver(bad))

    def test_no_assumptions_for_missing_or_mismatched_records(self):
        for change in [{"title_url": url+"2"}, {"doi_identifier": value}, {"coverage_depth": "selected"}]:
            self.assertEqual(index([row("11.2")], [kb("11.2", **change)], self.books), {})
        self.assertEqual(index([row("11.2", "unexpected")], [kb("11.2")], self.books), {})
        self.assertEqual(index([row("11.2")], [], self.books), {})
        with self.assertRaisesRegex(ValueError, "title mismatch"):
            index([row("11.2")], [kb("11.2", publication_title="Different")], self.books)
        with self.assertRaisesRegex(ValueError, "duplicate"):
            index([row("11.2")], [kb("11.2")]*2, self.books)

    def test_conflicting_primary_or_shared_link(self):
        books = {**self.books, "11": ("Title", value)}
        self.assertEqual(index([row("11.2"), row("11", value, "")], [kb("11.2")], books), {})
        books["11"] = ("Title", "")
        self.assertEqual(index([row("11.2"), row("11")], [kb("11.2"), kb("11")], books), {})
        self.assertEqual(index([row("11.2"), row("11", link="")], [kb("11.2"), kb("11")], books), {})

    def test_missing_or_relabelled_source_fails(self):
        with self.assertRaisesRegex(ValueError, "Missing"):
            index([], [kb("11.2")], self.books)
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            index([{**row("11.2"), "dc.type": "chapter"}], [kb("11.2")], self.books)
        with self.assertRaisesRegex(ValueError, "Malformed"):
            index([row("11.2")], [kb("11.2", publication_type="serial")], self.books)


if __name__ == "__main__":
    unittest.main()
