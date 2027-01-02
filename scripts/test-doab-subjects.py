"""Small independent fixtures for verified subject imports."""
from pathlib import Path
import json
import runpy
import unittest

script = runpy.run_path(str(Path(__file__).with_name("doab-subjects.py")))
validate = script["validate"]
index = script["index"]
render = script["render"]
prefix = validate["PREFIX"]


def row(handle, descriptions="Arts;Music", codes="A;AV"):
    return {"dc.identifier.uri": prefix + handle, "dc.type": "book", "dc.title": "Example",
            "dc.title.alternative": "", "oapen.identifier.doi": "10.1234/example",
            "dc.subject.classification.code": codes,
            "dc.subject.classification.description": descriptions, "dc.language": "eng"}


def catalog(*handles):
    return validate["catalog"](json.dumps({"id": "doab:" + h, "title": "Example",
                                           "doi": "10.1234/example", "url": prefix + h})
                               for h in handles)


class Headings(unittest.TestCase):
    def test_label_boundaries_and_duplicates(self):
        music = "Western &quot;classical&quot; music"
        green = "Business and the environment; ‘green’ approaches to business"
        rows = [row("8", f"{music};{green};{music}", "A;B;C"), row("8.1", "", "")]
        self.assertEqual(index(rows, catalog("8", "8.1")), {"8": ('Western "classical" music', green)})

    def test_heading_code_counts_and_collisions(self):
        for change in [row("2", "Music"), row("2", "Arts;Science"), row("2", "", "A"),
                       row("2", "Arts;"), row("2", "a" * 401, "C"), row("2", "New", ""),
                       row("2", "Arts;Music;Third")]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                index([row("1"), change], catalog("1", "2"))

    def test_export_boundaries(self):
        for rows in [[], [row("1", "", "")], [row("1.0")], [row("1"), row("1")],
                     [{**row("1"), "dc.type": "chapter"}], [{**row("1"), "dc.title": "Different"}],
                     [{**row("1"), "oapen.identifier.doi": "10.1234/other"}]]:
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                index(rows, catalog("1"))

    def test_deterministic_groups_keep_literal_suffixes_and_escape_source(self):
        rows = [row("123.10"), row("123.1"), row("123", "A `quote` and ${term}", "B")]
        books = catalog("123", "123.1", "123.10")
        files = render(index(rows, books))
        self.assertEqual(files, render(index(reversed(rows), books)))
        self.assertIn("123.1 123.10\n", files["doab-subject-data-0.ts"])
        self.assertNotIn("quote", files["doab-subject-data-0.ts"])
        self.assertIn('"A `quote` and ${term}"', files["doab-subject-data.ts"])


if __name__ == "__main__":
    unittest.main()
