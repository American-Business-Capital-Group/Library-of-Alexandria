"""Offline fixtures for the local Proof 001 completion runtime."""
import importlib.util
import json
import math
from pathlib import Path
import socket
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

import proof_serve as api


class Tests(unittest.TestCase):
    def setUp(self):
        self.runtime = Mock(return_value="text")
        self.runtime.digest = api.WEIGHTS
        self.server = SimpleNamespace(completion=self.runtime, origins=api.ORIGINS, busy=threading.Lock())
        self.body = dict(model=api.NAME, digest=api.WEIGHTS, prompt="Complete this", max_tokens=8)

    def request(self, method="POST", path="/api/generate", body=None, **headers):
        # A socket pair exercises HTTP parsing without opening a network listener.
        payload = json.dumps(body or self.body).encode() if method == "POST" else b""
        fields = {"Host": "127.0.0.1:11436", "Origin": "http://localhost:4173",
                  "Content-Length": str(len(payload)), "Content-Type": "application/json", **headers}
        request = f"{method} {path} HTTP/1.0\r\n" + "".join(f"{k}: {v}\r\n" for k, v in fields.items())
        client, peer = socket.socketpair()
        with client, peer:
            client.sendall((request + "\r\n").encode() + payload)
            client.shutdown(socket.SHUT_WR)
            api.Handler(peer, ("127.0.0.1", 12345), self.server)
            peer.shutdown(socket.SHUT_WR)
            result = client.recv(65536)
        header, _, data = result.partition(b"\r\n\r\n")
        return int(header.split()[1]), header, json.loads(data) if data else None

    def test_protocol(self):
        status, headers, obj = self.request("GET", "/api/tags")
        self.assertEqual(status, 200)
        self.assertEqual(obj, {"models": [dict(name="prometheon-proof-001", digest=api.WEIGHTS,
                                                context=1024, parameters=336128000, trained_tokens=1199996928)]})
        self.assertIn(b"Access-Control-Allow-Origin: http://localhost:4173", headers)
        self.assertEqual(self.request("OPTIONS", **{"Access-Control-Request-Method": "POST",
                                                   "Access-Control-Request-Headers": "content-type"})[0], 204)
        status, _, result = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(result, {"model": api.NAME, "digest": api.WEIGHTS, "response": "text"})
        self.runtime.assert_called_once_with("Complete this", 8)

    def test_allowlist_and_credentials(self):
        for fields in ({"Origin": api.SITE}, {"Origin": "null"}, {"Host": "example.invalid"},
                       {"Cookie": "x"}, {"Authorization": "x"}, {"Proxy-Authorization": "x"}):
            status, headers, _ = self.request(**fields)
            self.assertEqual(status, 403)
            self.assertNotIn(b"Access-Control-Allow-Origin", headers)
        self.assertEqual(self.request("OPTIONS", **{"Access-Control-Request-Headers": "Authorization"})[0], 403)
        self.runtime.assert_not_called()
        self.server.origins = api.ORIGINS | {api.SITE}
        self.assertEqual(self.request(Origin=api.SITE)[0], 200)

    def test_validation(self):
        self.assertEqual(self.request(body=self.body | {"digest": api.CHECKPOINT})[0], 409)
        for change in ({"model": "other"}, {"max_tokens": 0}, {"max_tokens": 129},
                       {"max_tokens": True}, {"prompt": "  "}, {"prompt": 3}, {"key": "forbidden"}):
            self.assertEqual(self.request(body=self.body | change)[0], 400)
        self.runtime.assert_not_called()
        self.runtime.side_effect = OverflowError()
        self.assertEqual(self.request()[0], 413)
        self.runtime.side_effect = Exception("secret")
        self.assertNotIn("secret", str(self.request()))
        self.assertEqual(self.request()[0], 500)

    def test_missing_files_and_overflow(self):
        with tempfile.TemporaryDirectory() as d:
            fake = Path(d) / "pointer"
            fake.write_bytes(b"pointer")
            with self.assertRaises(ValueError):
                api.verify(fake, 7, api.WEIGHTS)
            with self.assertRaises(ValueError):
                api.load(Path(d))
        tokenizer = Mock()
        tokenizer.encode.return_value.ids = [3] * 1024
        with self.assertRaises(OverflowError):
            api.Completion(tokenizer, {}, "test")("a", 1)
        self.assertEqual(sum(math.prod(shape) for shape in api.shapes().values()), 336128000)

    @unittest.skipUnless(importlib.util.find_spec("torch"), "PyTorch optional for protocol tests")
    def test_inference_matches_full_sequence(self):
        import torch
        from torch.nn import functional as f
        generator = torch.Generator().manual_seed(1)
        tensors = {k: torch.randn(v, generator=generator) / 3 for k, v in api.shapes(8, 1, 21, 16).items()}
        tokens = [1, 6, 3]
        reference = []
        with torch.inference_mode():
            table = tensors["tok_emb.weight"]
            for _ in range(5):
                history = tokens + reference
                x = table[history] + tensors["pos_emb.weight"][:len(history)]
                def norm(tag, value):
                    return f.layer_norm(value, (8,), tensors[tag+".weight"], tensors[tag+".bias"])
                def linear(tag, value):
                    return f.linear(value, tensors[tag+"weight"], tensors[tag+"bias"])
                query = norm("blocks.0.ln1", x)
                qkv = linear("blocks.0.attn.in_proj_", query).reshape(-1, 3, 2, 4)
                q, k, v = qkv.permute(1, 2, 0, 3).unbind()
                a = (q @ k.transpose(-1, -2)) / 2
                a.masked_fill_(torch.ones_like(a, dtype=torch.bool).triu(1), float("-inf"))
                z = (a.softmax(-1) @ v).transpose(0, 1).reshape(-1, 8)
                x = x + linear("blocks.0.attn.out_proj.", z)
                x = x + linear("blocks.0.mlp.2.", f.gelu(linear("blocks.0.mlp.0.", norm("blocks.0.ln2", x))))
                next_id = int((norm("ln_f", x[-1]) @ table.T).argmax())
                if not next_id:
                    break
                reference.append(next_id)
            self.assertGreater(len(reference), 1)
            self.assertEqual(api.decode(tensors, tokens, 5, 1, 2), reference)


if __name__ == "__main__":
    unittest.main()
