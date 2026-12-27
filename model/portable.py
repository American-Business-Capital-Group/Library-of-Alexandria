"""Use an installed Library's Qwen3 package without changing the default Ollama server."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

TAG = Path("manifests/registry.ollama.ai/library/qwen3/8b")
DIGEST = "500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41"


def stage(source, dest):
    manifest = (source / TAG).read_bytes()
    if hashlib.sha256(manifest).hexdigest() != DIGEST:
        raise ValueError("Unexpected model manifest. Use the supported official qwen3:8b package.")
    meta = json.loads(manifest)
    (dest / TAG).parent.mkdir(parents=True)
    (dest / TAG).write_bytes(manifest)
    (dest / "blobs").mkdir()
    for layer in [meta["config"], *meta["layers"]]:
        name = layer["digest"].replace(":", "-")
        path = source / "blobs" / name
        if not path.is_file() or path.stat().st_size != layer["size"]:
            raise ValueError("The Qwen3 model is incomplete. Finish the original installation first.")
        (dest / "blobs" / name).symlink_to(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("library", type=Path, help="Installed Library root containing data/models")
    args = parser.parse_args()
    binary = shutil.which("ollama")
    if not binary:
        raise SystemExit("Install Ollama for macOS first.")
    with tempfile.TemporaryDirectory(prefix="alexandria-ollama-") as tmp:
        dest = Path(tmp) / "models"
        stage(args.library.resolve(strict=True) / "data/models", dest)
        env = {k: os.environ[k] for k in ("PATH", "LANG", "TMPDIR") if k in os.environ}
        env.update(HOME=tmp, OLLAMA_MODELS=str(dest), OLLAMA_HOST="127.0.0.1:11439",
                   OLLAMA_NO_CLOUD="1", OLLAMA_NOPRUNE="1", OLLAMA_NUM_PARALLEL="1",
                   OLLAMA_MAX_LOADED_MODELS="1", OLLAMA_KEEP_ALIVE="0")
        print("Starting Qwen3 on 127.0.0.1:11439. Press Control-C to stop.", flush=True)
        proc = subprocess.Popen([binary, "serve"], env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            if proc.wait():
                raise SystemExit("Ollama stopped. Check that port 11439 is available.")
        except KeyboardInterrupt:
            proc.terminate()
            proc.wait(timeout=15)


if __name__ == "__main__":
    main()
