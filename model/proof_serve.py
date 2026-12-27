"""Local text completion for the unmodified Prometheon Proof 001 weights.

Install torch, tokenizers and safetensors. Run from the project root with
python model/proof_serve.py --base /path/to/proof-001

The folder must contain tokenizer.json and proof-001-weights.safetensors.
Alternatively, add --original-checkpoint /path/to/ckpt_final.pt. The model
continues a prompt as plain text. Allow up to 1,024 tokens including output.
Only the two local Library origins are trusted unless --allow-site is set.
"""
import argparse
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import threading

HOST, PORT = "127.0.0.1", 11436
ORIGINS = {"http://127.0.0.1:4173", "http://localhost:4173"}
SITE = "https://libraryofalexandria.si"
NAME, CONTEXT = "prometheon-proof-001", 1024
PARAMETERS, TRAINED = 336_128_000, 1_199_996_928
TOKENIZER = "81f0ec8104a5415668e89008b461b7a4c5ea2c0cec0681cbc55798ebc10ab2f5"
WEIGHTS = "284ed2b5070e6b985940334755f8930a854e70a18505f6ea6172c79ae51e6adf"
CHECKPOINT = "5400177dab8cd33c0bbd7dedd371cb1946bcb5213589fcac264c3b17acf7be32"


def verify(path, size, expected):
    if not path.is_file() or path.stat().st_size != size:
        raise ValueError("Missing or incomplete model artifact.")
    with path.open("rb") as src:
        actual = hashlib.file_digest(src, "sha256").hexdigest()
    if actual != expected:
        raise ValueError("The file does not match the published release.")
    return actual


def shapes(width=1024, layers=24, vocab=32000, context=CONTEXT):
    expected = {"tok_emb.weight": (vocab, width), "pos_emb.weight": (context, width),
                "ln_f.weight": (width,), "ln_f.bias": (width,)}
    for i in range(layers):
        for key, dims in {"ln1.": (width,), "ln2.": (width,),
                          "attn.in_proj_": (3*width, width), "attn.out_proj.": (width, width),
                          "mlp.0.": (4*width, width), "mlp.2.": (width, 4*width)}.items():
            prefix = f"blocks.{i}." + key
            expected[prefix + "weight"] = dims
            expected[prefix + "bias"] = dims[:1]
    return expected


def load(base, original=None, device="auto"):
    token_path = base / "tokenizer.json"
    verify(token_path, 2221927, TOKENIZER)
    path = original or base / "proof-001-weights.safetensors"
    actual = verify(path, 2820426123, CHECKPOINT) if original else verify(path, 672284192, WEIGHTS)
    import torch
    from tokenizers import Tokenizer
    tokenizer = Tokenizer.from_file(str(token_path))
    if tokenizer.get_vocab_size() != 32000 or tokenizer.token_to_id("<|eos|>") != 0:
        raise ValueError("Incompatible tokenizer.")
    if original:
        ck = torch.load(path, map_location="cpu", weights_only=True)
        state = ck["model"]
        if ck["tokens_seen"] != TRAINED or not torch.equal(state.pop("head.weight"), state["tok_emb.weight"]):
            raise ValueError("Incompatible checkpoint.")
        del ck
    else:
        from safetensors.torch import load_file
        state = load_file(str(path), device="cpu")
    expected = shapes()
    source_type = torch.float32 if original else torch.bfloat16
    if (state.keys() != expected.keys() or sum(x.numel() for x in state.values()) != PARAMETERS or
            any(t.shape != expected[k] or t.dtype != source_type for k, t in state.items())):
        raise ValueError("Incompatible parameter layout.")
    if device == "auto":
        device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.bfloat16 if device == "cuda" and torch.cuda.is_bf16_supported() else torch.float32
    tensors = {k: v.detach().to(device=device, dtype=dtype) for k, v in state.items()}
    return Completion(tokenizer, tensors, actual)


class Completion:
    def __init__(self, tokenizer, tensors, digest):
        self.tokenizer, self.tensors, self.digest = tokenizer, tensors, digest

    def __call__(self, prompt, limit):
        ids = self.tokenizer.encode(prompt, add_special_tokens=False).ids
        if not ids:
            raise ValueError("Empty prompt.")
        if len(ids) + limit > CONTEXT:
            raise OverflowError("Context limit exceeded.")
        import torch
        with torch.inference_mode():
            new_tokens = decode(self.tensors, ids, limit)
        return self.tokenizer.decode(new_tokens, skip_special_tokens=True)


def decode(weights, ids, limit, layers=24, heads=16):
    """Prefill once. Keep each layer’s keys and values only for this request."""
    import torch
    from torch.nn import functional as f
    table = weights["tok_emb.weight"]
    width = table.shape[1]
    cache, result = {}, []
    offset = 0

    def norm(x, tag):
        return f.layer_norm(x, (width,), weights[tag+".weight"], weights[tag+".bias"])

    def affine(x, tag):
        return f.linear(x, weights[tag+"weight"], weights[tag+"bias"])

    for _ in range(limit):
        length = len(ids)
        x = table[ids] + weights["pos_emb.weight"][offset:offset+length]
        for i in range(layers):
            key = f"blocks.{i}."
            projection = affine(norm(x, key+"ln1"), key+"attn.in_proj_")
            q, k, v = projection.reshape(length, 3, heads, width // heads).permute(1, 2, 0, 3).unbind()
            if offset:
                prev_k, prev_v = cache[i]
                k, v = torch.cat((prev_k, k), 1), torch.cat((prev_v, v), 1)
            cache[i] = k, v
            attended = f.scaled_dot_product_attention(q, k, v, is_causal=offset == 0)
            x = x + affine(attended.transpose(0, 1).reshape(length, width), key+"attn.out_proj.")
            x = x + affine(f.gelu(affine(norm(x, key+"ln2"), key+"mlp.0.")), key+"mlp.2.")
        # The release shares its output projection with the token embeddings.
        next_id = f.linear(norm(x[-1], "ln_f"), table).argmax().item()
        if next_id == 0:
            break
        result.append(next_id)
        offset += length
        ids = [next_id]
    return result


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def log_message(self, *_):
        pass

    def allowed(self):
        return (self.headers.get_all("Host") == [f"{HOST}:{PORT}"] and
                self.headers.get_all("Origin") == [self.headers.get("Origin")] and
                self.headers.get("Origin") in self.server.origins and
                not any(k in self.headers for k in ("Authorization", "Cookie", "Proxy-Authorization",
                                                    "X-API-Key", "Transfer-Encoding")))

    def reply(self, status, obj=None):
        body = b"" if obj is None else json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Vary", "Origin")
        if self.allowed():
            self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        method = {"/api/tags": "GET", "/api/generate": "POST"}.get(self.path)
        requested = self.headers.get("Access-Control-Request-Headers", "").strip().lower()
        ok = (self.allowed() and method and self.headers.get("Access-Control-Request-Method", method) == method
              and requested in ("", "content-type"))
        self.reply(204 if ok else 403)

    def do_GET(self):
        if not self.allowed() or self.path != "/api/tags":
            return self.reply(403)
        self.reply(200, {"models": [{"name": NAME, "digest": self.server.completion.digest, "context": CONTEXT,
                                     "parameters": PARAMETERS, "trained_tokens": TRAINED}]})

    def do_POST(self):
        if not self.allowed() or self.path != "/api/generate":
            return self.reply(403)
        if self.headers.get_content_type() != "application/json" or len(self.headers.get_all("Content-Length", [])) != 1:
            return self.reply(400)
        try:
            size = int(self.headers["Content-Length"])
            if not 0 < size <= 65536:
                return self.reply(413)
            data = json.loads(self.rfile.read(size).decode("utf-8"))
            if not isinstance(data, dict) or data.keys() != {"model", "prompt", "max_tokens", "digest"}:
                return self.reply(400)
            prompt, n = data["prompt"], data["max_tokens"]
            if data["model"] != NAME or type(n) is not int or not 1 <= n <= 128 or not isinstance(prompt, str) or not prompt.strip():
                return self.reply(400)
            prompt.encode("utf-8")
        except (ValueError, OSError, RecursionError):
            return self.reply(400)
        if data["digest"] != self.server.completion.digest:
            return self.reply(409)
        if not self.server.busy.acquire(blocking=False):
            return self.reply(429)
        try:
            response = self.server.completion(prompt, n)
        except OverflowError:
            return self.reply(413, {"error": "The prompt and output must fit in 1,024 tokens."})
        except ValueError:
            return self.reply(400)
        except Exception:
            return self.reply(500, {"error": "Local completion failed."})
        finally:
            self.server.busy.release()
        self.reply(200, {"model": NAME, "digest": self.server.completion.digest, "response": response})


class Server(ThreadingHTTPServer):
    def handle_error(self, *_):
        pass


def main():
    p = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    p.add_argument("--base", type=Path, required=True)
    p.add_argument("--original-checkpoint", type=Path)
    p.add_argument("--device", choices=("auto", "cpu", "cuda"), default="auto")
    p.add_argument("--allow-site", action="store_true", help=f"Also allow {SITE} for this session.")
    args = p.parse_args()
    try:
        completion = load(args.base, args.original_checkpoint, args.device)
    except (OSError, RuntimeError, KeyError, ImportError, ValueError):
        p.error("Check the published Proof 001 model files, tokenizer, device and Python packages.")
    with Server((HOST, PORT), Handler) as server:
        server.completion = completion
        server.busy = threading.Lock()
        server.origins = ORIGINS | ({SITE} if args.allow_site else set())
        print("Proof 001 is ready. Press Control-C to stop.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
