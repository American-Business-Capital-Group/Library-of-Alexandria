"""Serve a local MLX adapter to the Library on the loopback interface."""
import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path

from adapt import check_adapter, check_base

PORT = 11435
TAG = "qwen3:8b"
PRODUCTION = "https://libraryofalexandria.si"
ORIGINS = {"http://127.0.0.1:4173", "http://localhost:4173"}


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def log_message(self, *_):
        pass

    def allowed(self):
        return (self.headers.get("Host") == f"127.0.0.1:{PORT}" and
                self.headers.get("Origin") in self.server.origins)

    def begin(self, status=200, content_type="application/json"):
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", content_type)
        if self.allowed():
            self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Vary", "Origin")
        self.end_headers()

    def emit(self, obj):
        self.wfile.write((json.dumps(obj) + "\n").encode("utf-8"))
        self.wfile.flush()

    def do_OPTIONS(self):
        self.begin(204 if self.allowed() else 403)

    def do_GET(self):
        if not self.allowed() or self.path != "/api/tags":
            return self.begin(403)
        self.begin()
        self.emit({"models": [{"name": TAG, "adapter": True}]})

    def do_POST(self):
        if not self.allowed() or self.path != "/api/chat":
            return self.begin(403)
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 32000 or self.headers.get_content_type() != "application/json":
                return self.begin(400)
            body = json.loads(self.rfile.read(size))
            messages = body["messages"]
            if body["model"] != TAG or [m["role"] for m in messages] != ["system", "user"]:
                return self.begin(400)
            clean = [{"role": m["role"], "content": m["content"]} for m in messages]
            if not all(isinstance(m["content"], str) for m in clean):
                return self.begin(400)
            tokens = self.server.tokenizer.apply_chat_template(
                clean, tokenize=True, return_dict=False, add_generation_prompt=True, enable_thinking=False,
            )
            if len(tokens) > 7168:
                return self.begin(413)
        except (ValueError, TypeError, KeyError, OSError):
            return self.begin(400)
        self.begin(200, "application/x-ndjson")
        try:
            from mlx_lm import stream_generate
            from mlx_lm.sample_utils import make_sampler
            for part in stream_generate(
                self.server.model, self.server.tokenizer, prompt=tokens, max_tokens=1024,
                sampler=make_sampler(temp=0.7, top_p=0.8, top_k=20),
            ):
                self.emit({"model": TAG, "message": {"role": "assistant", "content": part.text},
                           "done": bool(part.finish_reason), "done_reason": part.finish_reason})
        except OSError:
            pass
        except Exception:
            self.emit({"error": "Local inference stopped."})


class LocalServer(HTTPServer):
    def handle_error(self, *_):
        pass  # Disconnects and malformed requests should never log a user prompt.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, type=Path)
    parser.add_argument("--adapter", required=True, type=Path)
    parser.add_argument("--allow-site", action="store_true", help=f"Also trust {PRODUCTION} for this session")
    args = parser.parse_args()
    check_base(args.base)
    check_adapter(args.adapter)
    import mlx.core as mx
    from mlx_lm import load

    mx.set_cache_limit(256 * 1024 * 1024)
    with LocalServer(("127.0.0.1", PORT), Handler) as server:
        server.origins = ORIGINS | ({PRODUCTION} if args.allow_site else set())
        server.model, server.tokenizer = load(
            str(args.base.resolve()), adapter_path=str(args.adapter.resolve()),
            tokenizer_config={"trust_remote_code": False},
        )
        print(f"MLX adapter ready on 127.0.0.1:{PORT}. Press Control-C to stop.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
