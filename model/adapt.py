"""Train a separate QLoRA adapter on explicitly approved local data on Apple silicon."""
import argparse
import hashlib
from itertools import islice
import json
import math
import os
from pathlib import Path
import sys
import time

from corpus import CREDITS, batches, documents

os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                  TRANSFORMERS_OFFLINE="1", TOKENIZERS_PARALLELISM="false")
BASE = "mlx-community/Qwen3-8B-4bit"
REVISION = "545dc4251c05440727734bcd94334791f6ab0192"
EXPECTED = {
    "model.safetensors": "f2d29621aab300336ad645567ff38c42aac755513006ef4e8a579cf7ef5256d8",
    "tokenizer.json": "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
}
LORA = {"rank": 8, "scale": 8.0, "dropout": 0.0, "keys": ["self_attn.q_proj", "self_attn.v_proj"]}
CONFIG = {"fine_tune_type": "lora", "num_layers": 2, "lora_parameters": LORA}


def check_base(base):
    for name, digest in EXPECTED.items():
        with (base / name).open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != digest:
                raise ValueError("Unexpected model or tokenizer. Use the documented, pinned MLX release.")
    cfg = json.loads((base / "config.json").read_text())
    if cfg.get("model_type") != "qwen3" or cfg.get("quantization", {}).get("bits") != 4:
        raise ValueError("Use the 4-bit MLX release.")


def check_adapter(adapter):
    if json.loads((adapter / "adapter_config.json").read_text()) != CONFIG:
        raise ValueError("Incompatible adapter configuration.")
    report = json.loads((adapter / "run.json").read_text())
    with (adapter / "adapters.safetensors").open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != report["sha256"]:
            raise ValueError("Adapter verification failed.")
    return report


def selection(args):
    end = None if args.limit is None else args.skip + args.limit
    return islice(documents(args.library, args.source, end), args.skip, None)


def train(args):
    from mlx_lm import load
    import mlx.core as mx
    import mlx.nn as nn
    import mlx.optimizers as optim
    from mlx.utils import tree_flatten
    from mlx_lm.tuner.utils import linear_to_lora_layers

    if args.output.exists():
        raise ValueError("Choose a new adapter directory.")
    check_base(args.base)
    parent = check_adapter(args.resume) if args.resume else None
    mx.set_cache_limit(256 * 1024 * 1024)
    mx.random.seed(42)
    model, tokenizer = load(str(args.base.resolve()), tokenizer_config={"trust_remote_code": False})
    model.freeze()
    linear_to_lora_layers(model, CONFIG["num_layers"], LORA)
    if args.resume:
        model.load_weights(str(args.resume / "adapters.safetensors"), strict=False)
    weights = dict(tree_flatten(model.trainable_parameters()))
    if len(weights) != 8 or any(not k.endswith((".lora_a", ".lora_b")) for k in weights):
        raise ValueError("Unexpected trainable layers.")
    optimizer = optim.Adam(learning_rate=1e-5)
    stream = selection(args)
    held_out = [text for _, text in islice(stream, args.holdout)]

    def loss(net, ids):
        logits = net(ids[:, :-1])
        return nn.losses.cross_entropy(logits, ids[:, 1:]).astype(mx.float32).mean()

    def evaluate():
        if not held_out:
            return None
        model.eval()
        total, count = 0.0, 0
        for doc in held_out:
            for block in batches(doc, tokenizer, args.window):
                total += loss(model, mx.array([block])).item() * (len(block) - 1)
                count += len(block) - 1
        return total / count

    start = time.monotonic()
    baseline = evaluate()
    model.train()
    gradient = nn.value_and_grad(model, loss)
    steps = targets = docs = 0
    total = 0.0
    args.output.mkdir(mode=0o700)
    with (args.output / "sources.txt").open("x", encoding="utf-8") as refs:
        refs.write(CREDITS[args.source] + "\n")
        for url, text in stream:
            if url:
                refs.write(url + "\n")
            for block in batches(text, tokenizer, args.window):
                value, gradients = gradient(model, mx.array([block]))
                optimizer.update(model, gradients)
                mx.eval(model.trainable_parameters(), optimizer.state, value)
                scalar = value.item()
                if not math.isfinite(scalar):
                    raise ValueError("Non-finite loss. No adapter has been saved.")
                total += scalar * (len(block) - 1)
                targets += len(block) - 1
                steps += 1
                if steps == 1 or steps % 10 == 0:
                    print(f"Step {steps:,}, {targets:,} next-token targets", flush=True)
            docs += 1
    if not steps:
        raise ValueError("No usable examples remained after selection.")
    final = evaluate()
    weights = dict(tree_flatten(model.trainable_parameters()))
    if not all(mx.all(mx.isfinite(tensor)).item() for tensor in weights.values()):
        raise ValueError("Non-finite parameters. No adapter has been saved.")
    if not any(mx.any(tensor != 0).item() for k, tensor in weights.items() if k.endswith(".lora_b")):
        raise ValueError("The adapter did not update.")
    path = args.output / "adapters.safetensors"
    mx.save_safetensors(str(path), weights)
    report = {
        "base": BASE, "revision": REVISION, "method": "MLX 4-bit QLoRA, next-token prediction",
        "parent_sha256": parent["sha256"] if parent else None,
        "source": args.source, "credit": CREDITS[args.source], "limit": args.limit, "skipped": args.skip,
        "train_documents": docs, "held_out_documents": len(held_out), "updates": steps,
        "target_tokens": targets, "window": args.window, "optimizer": "Adam", "learning_rate": 1e-5,
        "trainable_parameters": sum(w.size for w in weights.values()), "seed": 42,
        "mean_training_loss": total / targets, "held_out_loss_before": baseline, "held_out_loss_after": final,
        "seconds": round(time.monotonic() - start, 2), "peak_mlx_bytes": mx.get_peak_memory(),
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }
    for name, content in [("adapter_config", CONFIG), ("run", report)]:
        (args.output / (name + ".json")).write_text(json.dumps(content, indent=2) + "\n")
    print(json.dumps(report, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--library", type=Path, required=True, help="Portable Library root or folder of approved files")
    parser.add_argument("--source", choices=CREDITS, required=True)
    parser.add_argument("--base", type=Path, help="Local MLX Qwen3-8B-4bit checkpoint directory")
    parser.add_argument("--resume", type=Path, help="Continue from a previous adapter with a new optimizer")
    parser.add_argument("--output", type=Path, help="New adapter directory inside a private working folder")
    parser.add_argument("--skip", type=int, default=0, help="Skip this many records before selecting a shard")
    parser.add_argument("--limit", type=int, help="Select at most this many records, including any held out")
    parser.add_argument("--holdout", type=int, default=0, help="Reserve the first N records for evaluation")
    parser.add_argument("--window", type=int, choices=[64, 128, 256, 512], default=256)
    parser.add_argument("--confirm-training-rights", action="store_true",
                        help="I am authorized to train on every selected record")
    parser.add_argument("--inspect", action="store_true", help="Count selected documents and characters only")
    args = parser.parse_args()
    if args.skip < 0:
        parser.error("Skip must be zero or positive.")
    if args.holdout < 0 or args.holdout > 100 or (args.limit is not None and args.limit <= args.holdout):
        parser.error("Use a holdout of 0–100 and a limit greater than the holdout.")
    if args.inspect:
        docs = chars = 0
        for _, text in selection(args):
            docs += 1
            chars += len(text)
        print(json.dumps({"selected_documents": docs, "characters": chars}))
        return
    if not args.confirm_training_rights or not args.base or not args.output:
        parser.error("Training requires --confirm-training-rights, --base and --output.")
    os.umask(0o077)
    train(args)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, KeyError, ImportError) as exc:
        sys.exit(f"Stopped ({type(exc).__name__}). Check inputs, package versions, free memory and output folder.")
