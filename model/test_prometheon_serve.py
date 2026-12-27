"""Synthetic local tests. They do not open sockets or load real models."""
from email.message import Message
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

if __package__:
    from . import prometheon_serve as server
else:
    import prometheon_serve as server


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class ExportTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.manifest = Path(tmp.name) / "approval.json"
        self.base = Path(tmp.name) / "export"
        self.base.mkdir()
        self.identity = dict(name=server.NAME, trained_tokens=7, version="test-1")
        self.card = dict(**self.identity, context=256, parameters=13)
        self.config = dict(model_type="synthetic", max_position_embeddings=256, prometheon=self.identity)
        (self.base / "config.json").write_text(json.dumps(self.config))
        (self.base / "tokenizer.json").write_text("{}")
        self.weight = self.base / "model.safetensors"
        self.weight.write_bytes(b"synthetic fixture")
        self.sign_fixture()

    def sign_fixture(self):
        files = {p.name: digest(p) for p in self.base.iterdir()}
        self.manifest.write_text(json.dumps(dict(self.card, files=files)))
        self.approved = digest(self.manifest)

    def check(self):
        return server.verify(self.base, self.manifest, self.approved)

    def test_pinned_manifest_and_changes(self):
        card, before = self.check()
        self.assertEqual(card, dict(self.card, digest=self.approved))
        with self.assertRaises(ValueError):
            server.verify(self.base, self.manifest, "a" * 64)
        self.weight.write_bytes(b"changed")
        with self.assertRaises(ValueError):
            self.check()
        self.assertNotEqual(before, server.snapshot(self.base, self.manifest))

    def test_deny_extra_files_symlinks_and_pickle(self):
        for filename in ("model.pt", "pytorch_model.bin", "custom.py", "adapter_config.json"):
            path = self.base / filename
            path.touch()
            with self.assertRaises(ValueError):
                self.check()
            self.sign_fixture()
            with self.assertRaises(ValueError):
                self.check()
            path.unlink()
        self.weight.unlink()
        self.weight.symlink_to(self.manifest)
        with self.assertRaises(ValueError):
            self.check()

    def test_shards_and_index_reference(self):
        shard = "model-00001-of-00001.safetensors"
        self.weight.rename(self.base / shard)
        for name in (shard, "../" + shard, "bad.pt"):
            (self.base / server.INDEX).write_text(json.dumps({"weight_map": {"a": name}}))
            self.sign_fixture()
            if name == shard:
                self.check()
            else:
                with self.assertRaises(ValueError):
                    self.check()

    def test_reject_invalid_approved_metadata(self):
        for key, value in (("name", "other"), ("trained_tokens", True), ("version", "bad\n"),
                           ("version", "other"), ("context", 512), ("parameters", 0)):
            with patch.dict(self.card, {key: value}):
                self.sign_fixture()
                with self.assertRaises(ValueError):
                    self.check()
        self.config["auto_map"] = {}
        (self.base / "config.json").write_text(json.dumps(self.config))
        self.sign_fixture()
        with self.assertRaises(ValueError):
            self.check()
        with self.assertRaises(ValueError):
            server.parse(b'{"a":1,"a":2}')

    def test_loader_flags_model_checks_and_context(self):
        tokenizer, model = Mock(), Mock()
        tokenizer.get_vocab.return_value = {"a": 0}
        tokenizer.encode.return_value.ids = [0] * 129
        model.config.to_dict.return_value = self.config
        model.parameters.return_value = [SimpleNamespace(numel=lambda: 13)]
        model.get_input_embeddings.return_value.num_embeddings = 1
        loader = Mock(return_value=(model, {}))
        modules = {
            "tokenizers": SimpleNamespace(Tokenizer=SimpleNamespace(from_file=Mock(return_value=tokenizer))),
            "transformers": SimpleNamespace(AutoModelForCausalLM=SimpleNamespace(from_pretrained=loader),
                                            GenerationConfig=Mock()),
            "torch": SimpleNamespace(),
        }
        with patch.dict(os.environ), patch.dict(sys.modules, modules):
            runtime = server.Runtime(self.base, self.manifest, self.approved)
            flags = loader.call_args.kwargs
            self.assertTrue(flags["use_safetensors"] and flags["weights_only"] and flags["local_files_only"])
            self.assertFalse(flags["trust_remote_code"])
            tokenizer.no_truncation.assert_called_once()
            with self.assertRaises(server.TooLong):
                runtime.generate("question", 128)
            model.parameters.return_value = []
            with self.assertRaises(ValueError):
                server.Runtime(self.base, self.manifest, self.approved)
            self.manifest.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                runtime.check()


class ProtocolTests(unittest.TestCase):
    def setUp(self):
        self.origin = "http://localhost:4173"
        self.host = f"{server.HOST}:{server.PORT}"
        self.card = {"name": server.NAME, "digest": "a" * 64, "context": 256, "parameters": 13,
                     "trained_tokens": 7, "version": "test-1"}
        self.body = {"model": server.NAME, "digest": self.card["digest"], "prompt": "example", "max_tokens": 128}
        self.runtime = SimpleNamespace(card=self.card, check=Mock(), generate=Mock(return_value="answer"))

    def call(self, method="POST", path="/api/generate", body=None, host=None, origin=None, headers=None):
        request = object.__new__(server.Handler)
        request.server = SimpleNamespace(origins={self.origin}, runtime=self.runtime)
        request.path = path
        request.headers = Message()
        request.headers["Host"] = self.host if host is None else host
        request.headers["Origin"] = self.origin if origin is None else origin
        request.headers["Content-Type"] = "application/json"
        raw = json.dumps(self.body if body is None else body).encode()
        request.headers["Content-Length"] = str(len(raw))
        for key, value in (headers or {}).items():
            request.headers[key] = value
        request.rfile = BytesIO(raw)
        request.wfile = BytesIO()
        request.request_version = "HTTP/1.1"
        request.requestline = method + " " + path + " HTTP/1.1"
        getattr(request, "do_" + method)()
        headers, content = request.wfile.getvalue().split(b"\r\n\r\n")
        self.assertNotIn(b"example", headers)
        return int(headers.split()[1]), json.loads(content) if content else None

    def test_endpoints(self):
        self.runtime.card = dict(self.card, checkpoint_sha256="unpublished", configuration={"internal": True})
        self.assertEqual(self.call("GET", "/api/tags"), (200, {"models": [self.card]}))
        self.assertEqual(self.call("OPTIONS")[0], 204)
        self.assertEqual(self.call(), (200, {"model": server.NAME, "digest": self.card["digest"], "response": "answer"}))

    def test_no_credentials_or_ambiguous_requests(self):
        for name in ("Host", "Origin", "Cookie", "Authorization", "Proxy-Authorization", "X-API-Key", "Transfer-Encoding"):
            self.assertEqual(self.call(headers={name: "invalid"})[0], 403)
            self.assertEqual(self.call("GET", "/api/tags", headers={name: "invalid"})[0], 403)
        self.assertEqual(self.call("OPTIONS", headers={"Access-Control-Request-Headers": "Authorization"})[0], 403)
        self.runtime.generate.assert_not_called()

    def test_rejections(self):
        for args in ({"origin": ""}, {"origin": "null"}, {"host": "localhost"}, {"path": "/api/chat"}):
            self.assertEqual(self.call(**args)[0], 403)
        for body in (dict(self.body, digest="b" * 64), dict(self.body, model="other")):
            self.assertEqual(self.call(body=body)[0], 409)
        for body in (dict(self.body, max_tokens=True), dict(self.body, max_tokens=129),
                     dict(self.body, prompt=""), dict(self.body, extra=True)):
            self.assertEqual(self.call(body=body)[0], 400)
        self.runtime.generate.assert_not_called()
        self.runtime.generate.side_effect = server.TooLong
        self.assertEqual(self.call()[0], 413)
        self.runtime.check.side_effect = ValueError()
        self.assertEqual(self.call("GET", "/api/tags")[0], 409)
        self.assertEqual(self.call()[0], 409)


if __name__ == "__main__":
    unittest.main()
