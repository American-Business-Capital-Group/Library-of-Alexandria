"""Private CPU completion for a trusted, digest-pinned PyTorch checkpoint.

Start via prometheon_serve.py --checkpoint FILE --tokenizer FILE --manifest
MANIFEST --manifest-sha256 HEX --confirm-architecture. Obtain the manifest
digest independently. Use a stable read-only local volume for the entire
session. Requires a current PyTorch with restricted weights-only loading and
tokenizers. The memory map still needs sufficient RAM for inference.

The private manifest includes name, version, context, parameters (count tied
weights once), trained_tokens, completed_steps, checkpoint_bytes,
checkpoint_sha256, tokenizer_sha256 and configuration. Configuration has
integer fields vocab, ctx, layers, d_model and heads. The checkpoint step is
zero-based. Counts are checked for consistency, not independently audited.

Native mode assumes learned absolute positions, pre-norm residual blocks,
fused Q/K/V in that order, causal attention, GELU, default LayerNorm epsilon,
a tied output head and EOS at zero. Parameter shapes cannot prove these
choices. Compare reference logits or completions with the original trainer
before production. The flag acknowledges the assumptions. No optimizer runs.
"""
import hashlib
import math
from pathlib import Path

if __package__:
    from . import proof_serve as proof
    from .prometheon_serve import HEX, META, read_approval, require, stamp
else:
    import proof_serve as proof
    from prometheon_serve import HEX, META, read_approval, require, stamp

FIELDS = {"checkpoint_sha256", "tokenizer_sha256", "checkpoint_bytes",
          "completed_steps", "configuration"}
CONFIG = {"vocab", "ctx", "layers", "d_model", "heads"}


def check_digest(path, approved):
    require(isinstance(approved, str) and HEX.fullmatch(approved), "Invalid artifact digest.")
    with path.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    require(actual == approved.lower(), "Artifact digest mismatch.")


def layout(configuration):
    c = configuration
    expected = proof.shapes(c["d_model"], c["layers"], c["vocab"], c["ctx"])
    return {key.replace("attn.in_proj_", "qkv.").replace("attn.out_proj.", "attn_out."): (key, dims)
            for key, dims in expected.items()}


def verify(paths, digest):
    checkpoint, tokenizer, manifest = paths
    before = tuple(stamp(path) for path in paths)
    require(len({p.resolve() for p in paths}) == 3, "Use three separate local files.")
    card, pin = read_approval(manifest, digest, FIELDS)
    for field in ("completed_steps", "checkpoint_bytes"):
        require(type(card[field]) is int and card[field] > 0, "Invalid checkpoint metadata.")
    require(before[0][2] == card["checkpoint_bytes"], "Checkpoint size mismatch.")
    require(0 < before[1][2] <= 256 * 1024 * 1024, "Invalid tokenizer size.")
    c = card["configuration"]
    require(isinstance(c, dict) and c.keys() == CONFIG and
            all(type(n) is int and n > 0 for n in c.values()), "Invalid checkpoint configuration.")
    require(c["ctx"] == card["context"] and c["layers"] <= 1024 and c["d_model"] % c["heads"] == 0,
            "Invalid context, layer count or attention geometry.")
    spec = layout(c)
    require(sum(math.prod(dims) for _, dims in spec.values()) == card["parameters"],
            "Parameter count does not match the architecture.")
    check_digest(tokenizer, card["tokenizer_sha256"])
    check_digest(checkpoint, card["checkpoint_sha256"])
    require(tuple(stamp(p) for p in paths) == before, "Model files changed during verification.")
    return card, pin, before, spec


def unpack(container, card, spec, torch):
    require(isinstance(container, dict) and isinstance(container.get("config"), dict) and
            isinstance(container.get("model"), dict), "Unexpected checkpoint format.")
    config = container["config"]
    require(all(type(config.get(k)) is int and config[k] == n
                for k, n in card["configuration"].items()), "Checkpoint configuration mismatch.")
    require(type(container.get("step")) is int and container["step"] + 1 == card["completed_steps"] and
            type(container.get("tokens_seen")) is int and container["tokens_seen"] == card["trained_tokens"],
            "Checkpoint counters do not match the approved manifest.")
    state = container["model"]
    require(state.keys() == spec.keys() | {"head.weight"}, "Unexpected model keys.")
    for key, value in state.items():
        expected = spec["tok_emb.weight" if key == "head.weight" else key][1]
        require(isinstance(value, torch.Tensor) and value.dtype == torch.float32 and
                value.layout == torch.strided and value.device.type == "cpu" and tuple(value.shape) == expected,
                "Incompatible model tensor.")
    require(torch.equal(state["head.weight"], state["tok_emb.weight"]), "The output head is not tied.")
    tensors = {canonical: state[key].detach() for key, (canonical, _) in spec.items()}
    require(sum(t.numel() for t in tensors.values()) == card["parameters"], "Parameter count mismatch.")
    return tensors


class NativeRuntime:
    def __init__(self, checkpoint, tokenizer, manifest, digest, *, confirm_architecture=False):
        require(confirm_architecture is True, "Confirm the architecture assumptions first.")
        self.paths = tuple(Path(p) for p in (checkpoint, tokenizer, manifest))
        card, pin, self.approved, spec = verify(self.paths, digest)
        self.card = {key: card[key] for key in META}
        self.card["digest"] = pin
        self.config = card["configuration"]
        import torch
        from tokenizers import Tokenizer
        self.check()
        self.tokenizer = Tokenizer.from_file(str(self.paths[1]))
        self.tokenizer.no_truncation()
        self.tokenizer.no_padding()
        vocab = self.config["vocab"]
        require(self.tokenizer.get_vocab_size() == vocab and self.tokenizer.id_to_token(0) is not None
                and set(self.tokenizer.get_vocab().values()) == set(range(vocab)),
                "The vocabulary must match the checkpoint with an EOS slot at zero.")
        self.check()
        container = torch.load(self.paths[0], map_location="cpu", mmap=True, weights_only=True)
        self.tensors = unpack(container, card, spec, torch)
        del container
        self.check()

    def check(self):
        require(tuple(stamp(p) for p in self.paths) == self.approved,
                "Model files changed. Restart after verification.")

    def generate(self, prompt, maximum):
        import torch
        require(type(maximum) is int and 1 <= maximum <= 128, "Invalid completion length.")
        self.check()
        ids = self.tokenizer.encode(prompt, add_special_tokens=False).ids
        if len(ids) + maximum > self.card["context"]:
            raise OverflowError("Context exceeded.")
        require(ids and min(ids) >= 0 and max(ids) < self.config["vocab"], "Invalid input tokens.")
        with torch.inference_mode():
            new = proof.decode(self.tensors, ids, maximum, layers=self.config["layers"], heads=self.config["heads"])
        self.check()
        return self.tokenizer.decode(new, skip_special_tokens=True)
