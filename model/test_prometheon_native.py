"""Tiny synthetic checkpoint fixtures. No real model or external access required."""
from contextlib import nullcontext, redirect_stderr
import hashlib
import importlib.util
import io
import json
import math
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

if __package__:
    from . import prometheon_native as native
    from . import prometheon_serve as serve
else:
    import prometheon_native as native
    import prometheon_serve as serve


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Tensor:
    dtype = "float32"
    layout = "strided"
    device = SimpleNamespace(type="cpu")

    def __init__(self, shape):
        self.shape = shape

    def detach(self):
        return self

    def numel(self):
        return math.prod(self.shape)


class NativeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        folder = Path(tmp.name)
        self.paths = (folder / "synthetic.pt", folder / "tokens.json", folder / "pin.json")
        weights, tokens, _ = self.paths
        weights.write_bytes(b"synthetic mock")
        tokens.write_bytes(b"{}")
        c = dict(vocab=8, ctx=16, layers=1, d_model=4, heads=2)
        spec = native.layout(c)
        params = sum(math.prod(shape) for _, shape in spec.values())
        self.card = dict(name=serve.NAME, version="test", context=c["ctx"], parameters=params,
                         completed_steps=3, trained_tokens=9, configuration=c,
                         checkpoint_sha256=digest(weights), checkpoint_bytes=weights.stat().st_size,
                         tokenizer_sha256=digest(tokens))
        self.pin()
        self.state = {name: Tensor(shape) for name, (_, shape) in spec.items()}
        self.state["head.weight"] = Tensor((8, 4))
        self.data = dict(config=dict(c), step=2, tokens_seen=9, model=self.state, opt_state=object())
        self.torch = SimpleNamespace(Tensor=Tensor, load=Mock(return_value=self.data), float32=Tensor.dtype,
                                     strided=Tensor.layout, equal=Mock(return_value=True), inference_mode=nullcontext)
        self.tokenizer = Mock()
        self.tokenizer.get_vocab_size.return_value = 8
        self.tokenizer.get_vocab.return_value = {str(i): i for i in range(8)}
        self.tokenizer.id_to_token.return_value = "marker"
        self.tokenizer.encode.return_value.ids = [1, 2]
        self.tokenizer.decode.return_value = "completion"
        tokenizer_module = SimpleNamespace(Tokenizer=SimpleNamespace(from_file=Mock(return_value=self.tokenizer)))
        mocks = patch.dict(sys.modules, {"torch": self.torch, "tokenizers": tokenizer_module})
        mocks.start()
        self.addCleanup(mocks.stop)

    def pin(self):
        self.paths[2].write_text(json.dumps(self.card))
        self.approved = digest(self.paths[2])

    def load(self):
        return native.NativeRuntime(*self.paths, self.approved, confirm_architecture=True)

    def test_cli_requires_exact_mode_and_confirmation(self):
        common = ["--manifest", "approval", "--manifest-sha256", self.approved]
        args = ["--checkpoint", "checkpoint", "--tokenizer", "tokens"]
        confirm = ["--confirm-architecture"]
        self.assertTrue(serve.arguments(common + args + confirm).confirm_architecture)
        for version in ([], args, args + confirm + ["--base", "folder"], ["--checkpoint", "file"] + confirm,
                        ["--base", "folder"] + confirm, args + ["--confirm-arch"]):
            with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                serve.arguments(common + version)
        with self.assertRaises(ValueError):
            native.NativeRuntime(*self.paths, self.approved)
        self.torch.load.assert_not_called()

    def test_verify_every_artifact_before_loading(self):
        for path in self.paths:
            previous = path.read_bytes()
            path.write_bytes(b"?" * len(previous))
            with self.assertRaises(ValueError):
                self.load()
            path.write_bytes(previous)
        self.card["checkpoint_bytes"] += 1
        self.pin()
        with self.assertRaises(ValueError):
            self.load()
        self.torch.load.assert_not_called()

    def test_runtime_and_translation(self):
        runtime = self.load()
        self.torch.load.assert_called_once_with(self.paths[0], map_location="cpu", mmap=True, weights_only=True)
        self.assertEqual(set(runtime.card), serve.META | {"digest"})
        self.assertEqual(runtime.card["digest"], self.approved)
        self.assertNotIn("head.weight", runtime.tensors)
        self.assertIs(runtime.tensors["blocks.0.attn.in_proj_weight"], self.state["blocks.0.qkv.weight"])
        self.assertIs(runtime.tensors["blocks.0.attn.out_proj.bias"], self.state["blocks.0.attn_out.bias"])
        with patch.object(native.proof, "decode", return_value=[4]) as decode:
            self.assertEqual(runtime.generate("test", 3), "completion")
            self.tokenizer.encode.assert_called_once_with("test", add_special_tokens=False)
            decode.assert_called_once_with(runtime.tensors, [1, 2], 3, layers=1, heads=2)
            with self.assertRaises(OverflowError):
                runtime.generate("test", 15)
        self.paths[1].write_bytes(b"changed")
        with self.assertRaises(ValueError):
            runtime.check()

    def test_counters_and_shapes(self):
        for update in (dict(tokens_seen=8), dict(step=3), dict(config=dict(self.data["config"], heads=1)),
                       dict(model=dict(self.state, extra=Tensor((1,))))):
            with patch.dict(self.data, update), self.assertRaises(ValueError):
                self.load()
        self.state["head.weight"].shape = (1,)
        with self.assertRaises(ValueError):
            self.load()
        self.state["head.weight"].shape = (8, 4)
        self.torch.equal.return_value = False
        with self.assertRaises(ValueError):
            self.load()
        self.torch.equal.return_value = True
        self.state["tok_emb.weight"].dtype = "float16"
        with self.assertRaises(ValueError):
            self.load()

    def test_tokenizer_checks(self):
        self.tokenizer.id_to_token.return_value = None
        with self.assertRaises(ValueError):
            self.load()
        self.torch.load.assert_not_called()


@unittest.skipUnless(importlib.util.find_spec("torch") and importlib.util.find_spec("tokenizers"),
                     "Optional native integration needs PyTorch and tokenizers")
class NativeIntegration(unittest.TestCase):
    def test_tiny_checkpoint_to_text(self):
        import torch
        from tokenizers import Tokenizer, models
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            ckpt, tok, manifest = (base / name for name in ("toy.pt", "tokenizer.json", "toy.json"))
            config = dict(vocab=3, ctx=8, layers=1, d_model=4, heads=2)
            tokenizer = Tokenizer(models.WordLevel({"end": 0, "blue": 1, "green": 2}))
            tokenizer.save(str(tok))
            state = {key: torch.zeros(shape, dtype=torch.float32)
                     for key, (_, shape) in native.layout(config).items()}
            state["ln_f.weight"].fill_(1.0)
            state["tok_emb.weight"][1, 0] = 1.0
            parameters = sum(w.numel() for w in state.values())
            state["head.weight"] = state["tok_emb.weight"].clone()
            torch.save(dict(model=state, config=config, step=1, tokens_seen=16, opt_state={}), ckpt)
            manifest.write_text(json.dumps(dict(name=serve.NAME, version="tiny", context=config["ctx"],
                parameters=parameters, trained_tokens=16, completed_steps=2, configuration=config,
                checkpoint_bytes=ckpt.stat().st_size, checkpoint_sha256=digest(ckpt),
                tokenizer_sha256=digest(tok))))
            loaded = native.NativeRuntime(ckpt, tok, manifest, digest(manifest), confirm_architecture=True)
            self.assertEqual(loaded.generate("blue", 3), "blue blue blue")


if __name__ == "__main__":
    unittest.main()
