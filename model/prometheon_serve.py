"""Optional CPU inference for an independently approved local model.

  python3 model/prometheon_serve.py --base EXPORT --manifest MANIFEST --manifest-sha256 HEX
  python3 model/prometheon_serve.py --checkpoint FILE --tokenizer FILE --manifest MANIFEST --manifest-sha256 HEX --confirm-architecture

Obtain HEX independently from the operator. For Transformers the UTF-8 manifest
contains name, version, context, parameters, trained_tokens and files. The last
is an exact flat mapping of file names to SHA-256 hex digests. Use the native
maximum context, count unique loaded parameters, and mirror name, version and
trained_tokens in config.json under "prometheon". Training history is an
exporter assertion. Weights alone cannot attest it.

Export config.json, tokenizer.json and model.safetensors or standard indexed
safetensors shards. Use a stable private read-only export. Requires PyTorch,
Transformers 5, tokenizers and safetensors. No remote code or training.
The input is a plain completion prompt. No chat template is executed.

The separate native checkpoint mode uses restricted PyTorch weights-only
loading. It assumes pre-norm GELU blocks and fused QKV. Before production
verify the implementation against the original trainer or reference logits.
See prometheon_native.py for the distinct manifest format.
"""
import argparse
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re
import stat

HOST, PORT = "127.0.0.1", 11437
NAME = "prometheon-3b"
HEX = re.compile(r"[a-fA-F0-9]{64}")
SHARD = re.compile(r"model-\d{5}-of-\d{5}\.safetensors", re.ASCII)
INDEX = "model.safetensors.index.json"
CORE = {"config.json", "tokenizer.json"}
EXTRA = {"tokenizer_config.json", "special_tokens_map.json", "generation_config.json",
         "added_tokens.json", "vocab.json", "merges.txt"}
META = {"name", "context", "trained_tokens", "parameters", "version"}
MAX_BODY = 256 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def parse(raw):
    def unique(pairs):
        result = dict(pairs)
        require(len(pairs) == len(result), "Duplicate JSON keys.")
        return result

    def invalid(_):
        raise ValueError("Invalid JSON number.")

    value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique, parse_constant=invalid)
    require(isinstance(value, dict), "Expected a JSON object.")
    return value


def stamp(path):
    s = path.lstat()
    require(stat.S_ISREG(s.st_mode), "Use ordinary files without symlinks.")
    return s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns


def snapshot(folder, manifest):
    return stamp(manifest), {p.name: stamp(p) for p in folder.iterdir()}


def small(path, limit=2**20):
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    require(len(data) <= limit, "Metadata exceeds its size limit.")
    return data


def check_metadata(card, config):
    provenance = config.get("prometheon")
    require(isinstance(provenance, dict) and all(
        provenance.get(key) == card[key] and type(provenance[key]) is type(card[key])
        for key in ("name", "version", "trained_tokens")
    ), "Export provenance does not match the manifest.")
    context = config.get("max_position_embeddings", config.get("n_positions"))
    require(type(context) is int and context == card["context"], "Context mismatch.")
    require(config.get("is_encoder_decoder", False) is False, "Expected a causal language model.")


def read_approval(manifest, expected, fields):
    require(HEX.fullmatch(expected), "Supply the independent manifest SHA-256 digest.")
    raw = small(manifest)
    digest = hashlib.sha256(raw).hexdigest()
    require(digest == expected.lower(), "Manifest digest mismatch.")
    card = parse(raw)
    require(set(card) == META | fields and card["name"] == NAME, "Unexpected model or manifest format.")
    require(isinstance(card["version"], str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,47}", card["version"]),
            "Invalid export version.")
    for field in ("parameters", "trained_tokens", "context"):
        require(type(card[field]) is int and 0 < card[field] < 2**53, "Invalid numeric metadata.")
    return card, digest


def verify(base, manifest, expected):
    base, manifest = Path(base), Path(manifest)
    require(not base.is_symlink() and base.is_dir(), "Select an ordinary local export directory.")
    require(not manifest.is_symlink() and base.resolve() not in manifest.resolve().parents,
            "Use a separate, independently approved manifest.")
    before = snapshot(base, manifest)
    card, digest = read_approval(manifest, expected, {"files"})
    files = card.pop("files")
    require(isinstance(files, dict) and files.keys() == before[1].keys() and CORE <= files.keys(),
            "The manifest must list every file in the export exactly.")
    weights = set(files) - CORE - EXTRA
    if weights != {"model.safetensors"}:
        shards = weights - {INDEX}
        require(INDEX in weights and shards and all(SHARD.fullmatch(s) for s in shards),
                "Use standard local safetensors weights only.")
    for filename, approved in files.items():
        require(isinstance(approved, str) and HEX.fullmatch(approved), "Invalid file digest.")
        actual = hashlib.sha256()
        with (base / filename).open("rb") as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                actual.update(block)
        require(actual.hexdigest() == approved.lower(), "Export file digest mismatch.")
    if INDEX in weights:
        mapping = parse(small(base / INDEX, 16 * 2**20)).get("weight_map")
        require(isinstance(mapping, dict) and all(isinstance(s, str) for s in mapping.values()) and
                set(mapping.values()) == shards, "Shard index may reference only the approved local files.")
    config = parse(small(base / "config.json"))
    require(isinstance(config.get("model_type"), str) and config["model_type"], "Missing native model type.")
    require(not {"auto_map", "quantization_config", "custom_pipelines", "configuration_files",
                 "trust_remote_code", "custom_generate"} & config.keys(), "Unsupported export configuration.")
    check_metadata(card, config)
    require(snapshot(base, manifest) == before, "Files changed during verification.")
    return {**card, "digest": digest}, before


class TooLong(ValueError):
    pass


class Runtime:
    def __init__(self, base, manifest, digest):
        self.base, self.manifest = Path(base), Path(manifest)
        self.card, self.approved = verify(self.base, self.manifest, digest)
        os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
                          HF_HUB_DISABLE_TELEMETRY="1", TOKENIZERS_PARALLELISM="false")
        from tokenizers import Tokenizer
        from transformers import AutoModelForCausalLM
        self.check()
        self.tokenizer = Tokenizer.from_file(str(self.base / "tokenizer.json"))
        self.tokenizer.no_truncation()
        self.tokenizer.no_padding()
        model, report = AutoModelForCausalLM.from_pretrained(
            str(self.base.resolve()), local_files_only=True, trust_remote_code=False,
            use_safetensors=True, weights_only=True, output_loading_info=True,
            disable_mmap=True, dtype="auto",
        )
        require(not any(report.get(k) for k in ("missing_keys", "unexpected_keys", "mismatched_keys", "error_msgs")),
                "The exported weights do not match the model architecture.")
        check_metadata(self.card, model.config.to_dict())
        require(sum(p.numel() for p in model.parameters()) == self.card["parameters"], "Parameter count mismatch.")
        self.vocab = model.get_input_embeddings().num_embeddings
        require(max(self.tokenizer.get_vocab().values()) < self.vocab, "Tokenizer vocabulary mismatch.")
        self.model = model.eval()
        self.check()

    def check(self):
        require(snapshot(self.base, self.manifest) == self.approved, "The export changed. Restart after verification.")

    def generate(self, prompt, maximum):
        import torch
        from transformers import GenerationConfig
        ids = self.tokenizer.encode(prompt).ids
        if len(ids) + maximum > self.card["context"]:
            raise TooLong
        require(ids and min(ids) >= 0 and max(ids) < self.vocab, "Invalid input tokens.")
        tokens = torch.tensor([ids], dtype=torch.long, device="cpu")
        settings = GenerationConfig(max_new_tokens=maximum, do_sample=False,
                                    pad_token_id=self.model.config.pad_token_id,
                                    eos_token_id=self.model.config.eos_token_id)
        with torch.inference_mode():
            result = self.model.generate(input_ids=tokens, attention_mask=torch.ones_like(tokens),
                                         generation_config=settings)
        return self.tokenizer.decode(result[0, len(ids):].tolist(), skip_special_tokens=True)


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def log_message(self, *_):
        pass

    def allowed(self):
        origins = self.headers.get_all("Origin", [])
        return (self.headers.get_all("Host", []) == [f"{HOST}:{PORT}"] and
                len(origins) == 1 and origins[0] in self.server.origins and
                not any(header in self.headers for header in
                        ("Authorization", "Cookie", "Proxy-Authorization", "X-API-Key", "Transfer-Encoding")))

    def send_json(self, status, value=None):
        payload = b"" if value is None else json.dumps(value, ensure_ascii=True).encode("ascii")
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Vary", "Origin")
        if self.allowed():
            self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()
        if payload:
            self.wfile.write(payload)

    def do_OPTIONS(self):
        method = {"/api/tags": "GET", "/api/generate": "POST"}.get(self.path)
        requested = self.headers.get_all("Access-Control-Request-Headers", [])
        if (not self.allowed() or not method or
                self.headers.get_all("Access-Control-Request-Method", [method]) != [method] or
                [h.strip().lower() for h in requested] not in ([], ["content-type"])):
            return self.send_json(403)
        self.send_json(204)

    def current(self):
        try:
            self.server.runtime.check()
            return True
        except (ValueError, OSError):
            return False

    def do_GET(self):
        if not self.allowed() or self.path != "/api/tags":
            return self.send_json(403)
        if not self.current():
            return self.send_json(409)
        card = self.server.runtime.card
        self.send_json(200, {"models": [{key: card[key] for key in META | {"digest"}}]})

    def do_POST(self):
        if not self.allowed() or self.path != "/api/generate":
            return self.send_json(403)
        lengths = self.headers.get_all("Content-Length", [])
        if (len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,12}", lengths[0]) or
                "Transfer-Encoding" in self.headers or len(self.headers.get_all("Content-Type", [])) != 1 or
                self.headers.get_content_type() != "application/json"):
            return self.send_json(400)
        size = int(lengths[0])
        if size > MAX_BODY:
            return self.send_json(413)
        try:
            data = self.rfile.read(size)
            require(len(data) == size, "Incomplete body.")
            body = parse(data)
            require(set(body) == {"model", "digest", "prompt", "max_tokens"}, "Invalid body.")
            question, maximum = body["prompt"], body["max_tokens"]
            require(isinstance(question, str) and question.strip() and question.encode("utf-8"), "Invalid prompt.")
            require(type(maximum) is int and 1 <= maximum <= 128, "Invalid output limit.")
        except (ValueError, RecursionError, OSError):
            return self.send_json(400)
        runtime = self.server.runtime
        digest = runtime.card["digest"]
        if body["model"] != NAME or body["digest"] != digest or not self.current():
            return self.send_json(409)
        try:
            response = runtime.generate(question, maximum)
        except (TooLong, OverflowError):
            return self.send_json(413)
        except Exception:
            return self.send_json(500)
        if not self.current():
            return self.send_json(409)
        self.send_json(200, {"model": NAME, "digest": digest, "response": response})


class LocalServer(HTTPServer):
    def handle_error(self, *_):
        pass


def arguments(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--base", type=Path)
    mode.add_argument("--checkpoint", type=Path)
    parser.add_argument("--tokenizer", type=Path)
    parser.add_argument("--confirm-architecture", action="store_true",
                        help="Acknowledge the native layout assumptions documented in prometheon_native.py.")
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--allow-site", action="store_true", help="Also allow the Library site for this session.")
    args = parser.parse_args(argv)
    if args.checkpoint and not (args.tokenizer and args.confirm_architecture):
        parser.error("Native mode requires --tokenizer and --confirm-architecture.")
    if args.base and (args.tokenizer or args.confirm_architecture):
        parser.error("Use --tokenizer and --confirm-architecture only with --checkpoint.")
    return args


def main():
    args = arguments()
    ORIGINS = {"http://127.0.0.1:4173", "http://localhost:4173"}
    PRODUCTION = "https://libraryofalexandria.si"
    if args.checkpoint:
        from prometheon_native import NativeRuntime
        runtime = NativeRuntime(args.checkpoint, args.tokenizer, args.manifest, args.manifest_sha256,
                                confirm_architecture=args.confirm_architecture)
    else:
        runtime = Runtime(args.base, args.manifest, args.manifest_sha256)
    with LocalServer((HOST, PORT), Handler) as server:
        server.origins = ORIGINS | ({PRODUCTION} if args.allow_site else set())
        server.runtime = runtime
        print(f"Local completion service ready on {HOST}:{PORT}.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
