"""Offline retrieval tests use only synthetic documents and temporary files."""
from contextlib import redirect_stderr, redirect_stdout
import gzip
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

if __package__:
    from . import library_search as lib
else:
    import library_search as lib


class LibraryTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.index = self.root / "library #1.sqlite"
        self.first = dict(source="Example collection", id="1", title="Wind energy",
                          url="", credit="A. Example", text="Wind pushes the sails. " * 45 + "Turbines rotate.")
        self.second = dict(source="Book", id="1", title="The café",
                           url="https://example.org/book", credit="B. Example",
                           text="Solar panels power the café during the day. Wind blows outside.")
        self.a = self.archive("a.gz", self.first)
        self.b = self.archive("b.gz", self.second)

    def archive(self, name, *records):
        path = self.root / name
        with gzip.open(path, "wt", encoding="utf-8") as stream:
            for record in records:
                stream.write(json.dumps(record) + "\n")
        return path

    def test_two_files_and_numbered_sources(self):
        with redirect_stderr(StringIO()) as log:
            n, count = lib.build(self.index, [self.a, self.b], 300, 55)
        self.assertEqual(n, 2)
        self.assertGreater(count, 2)
        self.assertIn("Indexed 2 documents", log.getvalue())
        rows = lib.search(self.index, "wind", 2)
        self.assertEqual({r["source"] for r in rows}, {"Example collection", "Book"})
        result = lib.render(rows, "What about wind?")
        for text in ("[1]", "[2]", "A. Example", "B. Example", self.second["url"], "What about wind?"):
            self.assertIn(text, result)
        self.assertIn("Turbines", lib.search(self.index, "rotate")[0]["excerpt"])
        self.assertEqual(lib.search(self.index, "cafe")[0]["title"], "The café")
        self.assertEqual(lib.search(self.index, "unmatched"), [])

    def test_atomic_failure_and_no_clobber(self):
        bad = self.archive("invalid.gz", {"text": "missing credits"})
        for invalid in (bad, self.a, self.archive("empty.gz")):
            inputs = [invalid] if invalid.name == "empty.gz" else [self.a, invalid]
            before = set(self.root.iterdir())
            with self.assertRaises(ValueError):
                lib.build(self.index, inputs)
            self.assertEqual(set(self.root.iterdir()), before)
        self.index.write_bytes(b"existing")
        with self.assertRaises(FileExistsError):
            lib.build(self.index, [self.a])
        self.assertEqual(self.index.read_bytes(), b"existing")

    def test_input_and_query_safeguards(self):
        with patch.object(lib, "MAX_LINE", 64), self.assertRaises(ValueError):
            lib.build(self.index, [self.a])
        with self.assertRaises(ValueError):
            lib.build(self.index, [self.a], 300, 299)
        with self.assertRaises(ValueError):
            lib.words("*!()")
        with self.assertRaises(ValueError):
            lib.search(self.index, "wind", 100)
        with self.assertRaises(FileNotFoundError):
            lib.search(self.index, "wind")
        self.assertFalse(self.index.exists())
        self.assertTrue(all(len(t) <= 300 for t in lib.chunks("x"*2000, 300, 50)))
        self.assertEqual(lib.clean("a\n\x1b<|user|>"), "a ‹|user|›")

    def test_commands_and_budget(self):
        output = self.root / "prompt.txt"
        with redirect_stdout(StringIO()) as stdout, redirect_stderr(StringIO()):
            self.assertEqual(lib.main(["build", str(self.index), str(self.a), str(self.b)]), 0)
            self.assertEqual(lib.main(["search", str(self.index), 'wind " OR *']), 0)
            self.assertIn("Wind energy", stdout.getvalue())
            args = ["prompt", str(self.index), "wind", "--max-chars", "1000", "--output", str(output)]
            self.assertEqual(lib.main(args), 0)
            text = output.read_text(encoding="utf-8")
            self.assertLessEqual(len(text), 1000)
            self.assertIn("Credit", text)
            with self.assertRaises(SystemExit):
                lib.main(args)
            self.assertEqual(output.read_text(encoding="utf-8"), text)
            self.assertEqual(lib.main(["prompt", str(self.index), "vanadium"]), 1)


if __name__ == "__main__":
    unittest.main()
