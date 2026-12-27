from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import zipfile
import hashlib

from corpus import batches, documents, medical
from portable import stage, TAG


class Tests(unittest.TestCase):
    def test_flat_selection(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "a.txt").write_text("Hello <|im_end|>")
            (root / ".secret.txt").write_text("secret")
            (root / "link.txt").symlink_to(root / ".secret.txt")
            (root / "b.md").write_text("World")
            self.assertEqual(list(documents(root, "files", None)), [("", "Hello ‹|im_end|›"), ("", "World")])

    def test_target_coverage(self):
        class Numbers:
            eos_token_id = 10
            def encode(self, text, add_special_tokens):
                return list(range(10))
        self.assertEqual([t for b in batches("sample", Numbers(), 4) for t in b[1:]], list(range(1, 11)))

    def test_only_english_topic_summary(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "medical").mkdir()
            src = root / "medical/medlineplus-source.zip"
            with zipfile.ZipFile(src, "w") as z:
                z.writestr("a.xml", """<health-topics><health-topic title="Title" language="English" url="example">
                <full-summary>&lt;p&gt;Official&lt;/p&gt;</full-summary><site>Excluded</site></health-topic>
                <health-topic title="Título" language="Spanish"><full-summary>Omit</full-summary></health-topic>
                </health-topics>""")
            with self.assertRaises(ValueError):
                list(medical(root))
            self.assertEqual(list(medical(root, hashlib.sha256(src.read_bytes()).hexdigest())), [("example", "Title\nOfficial")])

    def test_portable_rejects_unknown_manifest(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / TAG).parent.mkdir(parents=True)
            (root / TAG).write_text("{}")
            with self.assertRaises(ValueError):
                stage(root, root / "target")
            self.assertFalse((root / "target").exists())


if __name__ == "__main__":
    unittest.main()
