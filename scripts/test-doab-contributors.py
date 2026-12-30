"""Offline fixtures for the DOAB contributor generator."""
from io import StringIO
import json
from pathlib import Path
import runpy
import unittest

script = runpy.run_path(str(Path(__file__).with_name("doab-contributors.py")))
load_catalog = script["load_catalog"]
first_credits = script["first_credits"]
index = script["index"]
render = script["render"]
prefix = script["validate"]["PREFIX"]


def book(handle, primary=""):
    return json.dumps({"id": "doab:" + handle, "url": prefix + handle,
                       "title": "Title: Subtitle", "doi": "10.1234/item" + handle,
                       "authors": [primary] if primary else []})


def row(handle, authors="", editors=""):
    return {"dc.identifier.uri": prefix + handle, "dc.type": "book",
            "dc.title": "Title", "dc.title.alternative": "Subtitle",
            "oapen.identifier.doi": "doi:10.1234/item" + handle,
            "dc.language": "eng", "dc.contributor.author": authors,
            "dc.contributor.editor": editors}


class ContributorTest(unittest.TestCase):
    def test_roles_order_and_exact_suffixed_handles(self):
        books, primary = load_catalog([book("1", "A"), book("1.1", "B (ed.)"),
                                       book("1.10"), book("2", "Sole")])
        rows = [row("1", "A;B;;C", "C;B;A"), row("1.1", editors="B;C"),
                row("1.10", editors=";First;Second"), row("2", "Sole")]
        self.assertEqual(index(rows, books, primary), {
            "1": (["B", "C"], ["C", "B", "A"]), "1.1": ([], ["C"]),
            "1.10": ([], ["First", "Second"])})
        self.assertEqual(render(index(rows, books, primary)),
                         render(index(reversed(rows), books, primary)))

    def test_cleaning_retains_names_and_drops_non_names(self):
        books, primary = load_catalog([book("8", 'Johnson, “Dr.”'), book("9", "Knox")])
        names = ('Johnson, "Dr.";Müller, A. | https://orcid.org/0000-0000-0000-000X;'
                 'Groupe | Arbeitsgruppe;\tResearch and Development\n;'
                 'Garc&#237, sar;Ren&eacute;e;J.\u00ad A.,')
        rows = [row("8", names), row("9", "Knox;https://doi.org/10.1234/item9")]
        self.assertEqual(index(rows, books, primary), {"8": ([
            "Müller, A.", "Groupe | Arbeitsgruppe", "Research and Development",
            "Garcí, sar", "Renée", "J. A."], [])})

    def test_no_shelf_limit_and_safe_module_strings(self):
        names = ["Author " + str(n) for n in range(145)] + ['`${foo} "test" \\']
        books, primary = load_catalog([book("80543", names[0])])
        credits = index([row("80543", ";".join(names))], books, primary)
        self.assertEqual(credits["80543"][0], names[1:])
        files = render(credits)
        self.assertEqual(len(files), 6)
        for name, text in files.items():
            self.assertLess(len(text.encode()), 700_000)
        self.assertIn(r'\`\${foo} \"test\" \\\t' + "\n", files["doab-contributor-data-4.ts"])
        self.assertIn("export const contributorData =", files["doab-contributor-data.ts"])

    def test_unicode_duplicate_is_removed_only_in_primary_role(self):
        name = "Schäfer, Mirko Tobias"
        duplicate = "Scha\u0308fer, Mirko Tobias"
        books, primary = load_catalog([book("116985", name)])
        rows = [row("116985", name + ";" + duplicate, duplicate)]
        self.assertEqual(index(rows, books, primary), {"116985": ([], [name])})

    def test_fail_closed_on_snapshot_or_credit_mismatch(self):
        books, primary = load_catalog([book("5", "Name")])
        correct = row("5", "Name", "Editor")
        header = "publication_type\ttitle_id\tfirst_author\tfirst_editor\n"
        record = "monograph\t20.500.12854/5\tName\tEditor\n"
        first = first_credits(StringIO(header + record), primary)
        self.assertEqual(index([correct], books, primary, first), {"5": ([], ["Editor"])})
        for invalid in ([], [correct, correct], [row("5.1", "Name")], [row("5", "Different")],
                        [row("5", "Name", "Other")], [{**correct, "dc.title": "Other"}],
                        [{**correct, "oapen.identifier.doi": "10.1234/wrong"}],
                        [{**correct, "dc.type": "chapter"}]):
            with self.subTest(rows=invalid), self.assertRaises(ValueError):
                index(invalid, books, primary, first)
        for bad in ("", record + record, record.replace("Name", "Other")):
            with self.subTest(kbart=bad), self.assertRaises(ValueError):
                first_credits(StringIO(header + bad), primary)


if __name__ == "__main__":
    unittest.main()
