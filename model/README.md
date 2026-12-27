# Local models for the Library

[Prometheon](#prometheon) · [Search offline](#search-offline) · [Qwen3](#qwen3)

## Qwen3

The [Averruncus download](https://app.averruncus.ai/?view=library-of-alexandria#library-download) is a Windows x64 installer. Its [installation guide](https://app.averruncus.ai/library-assets/INSTALL.md) describes a one-time $19.99 purchase of the packaged application. Setup fetches Qwen3 8B through Ollama and installs separate offline reference collections. The Windows package recommends 16 GB of RAM and requires at least 90 GB of free disk space. Its full reference collection is separate from the 5.2 GB model.

## Model and limits

| Property | Details |
| --- | --- |
| Developer and type | Qwen team at Alibaba Cloud. Dense, autoregressive language model. |
| Parameters | About 8.2 billion total, including 6.95 billion outside the embedding layers. |
| Architecture | 36 layers with grouped query attention, 32 query heads and 8 key/value heads. |
| Pretraining | About 36 trillion tokens across 119 languages and dialects for the Qwen3 family. Sources included books, web and PDF text, STEM, code and synthetic examples. |
| Tokenizer | Byte-level byte pair encoding, 151,669 vocabulary entries in the technical report. |
| Context | 32,768 native tokens, up to 131,072 with separate YaRN scaling. This app requests 8,192 with at most 1,024 output tokens. |
| Ollama release | qwen3:8b, GGUF, Q4_K_M, 5,225,374,496 bytes for weights. Manifest ID 500a1f067a9f. |
| License | Apache 2.0 for the model. Reference works have their own licenses. |

The [Qwen3 technical report](https://arxiv.org/html/2505.09388v1#S3.SS1) describes family pretraining. It does not provide a title-by-title list, an exact 8B post-training token count, or evidence of exposure to a particular private library. See also the [8B model card](https://huggingface.co/Qwen/Qwen3-8B) and [Ollama release](https://ollama.com/library/qwen3:8b).

The browser sends a question and up to eight short excerpts to a loopback server after an explicit action. The model can compare the excerpts and cite source numbers. Without excerpts it uses general knowledge. Verify important claims in the original documents. Medical material is for education, and the model has no clinical validation. Sending text for a response leaves model weights unchanged. Training is a separate local operation.

## Run the original model

Start the Library locally using the project instructions. Open the local site on port 4173. A hosted site can be blocked from accessing the local server by the browser or Ollama. Use the local site to keep the default access settings.

* **Ollama on this computer** — Install [Ollama](https://ollama.com/download), open it and run `ollama pull qwen3:8b` once. Check the local connection in the Library. This downloads the model into Ollama's configured model store. If you already have an installed portable Library, the next option avoids this download.
* **Portable Library on Windows** — Open the installed Averruncus Library. Select the portable runtime in this app while that server runs on 127.0.0.1 port 11439.
* **Portable Library on Mac** — With the existing drive mounted and Ollama installed, run the command below from the project root. Replace the path with the installed folder. The Mac runs its own Ollama executable, references the portable model blobs through temporary links and uses a separate process environment. Control-C stops the helper. Stop it before disconnecting the drive.

```sh
python3 model/portable.py "/path/to/The Library of Alexandria"
```

The app checks the installed Ollama tag against the supported release digest and rejects a remote alias. The helper also checks the portable manifest and blob sizes. A new upstream revision will require review before use. The client omits credentials, rejects HTTP redirects and never sends a question to a hosted AI fallback. Other software on your computer may still have access to local services. Avoid permissive wildcard origins. Use the MLX instructions below to run an adapter.

## Apple silicon adaptation

The [MLX version of Qwen3 8B](https://huggingface.co/mlx-community/Qwen3-8B-4bit/tree/545dc4251c05440727734bcd94334791f6ab0192) uses different 4-bit weights from Ollama. This workflow freezes that base and trains a separate adapter on the query and value projections of the final two layers. It uses next-token prediction, rank 8, scale 8, Adam at 0.00001, a batch size of one and one pass through selected records. Large collections can take weeks or longer. Training can memorize sensitive material and degrade unrelated answers. Keep adapters, checkpoints and source lists private. No adapter is automatically published or installed in Ollama.

Use Python 3.13 on an Apple silicon Mac. Set `PRIVATE` to an existing, private, writable local folder outside the web project and outside public sync services. Allow at least 5 GB for the MLX base plus space for packages and working memory. Choose new directories for these commands. The first two installs and the base download need internet. Training and serving use local data only.

```sh
PRIVATE="/path/to/private/model-work"
python3.13 -m venv "$PRIVATE/venv"
source "$PRIVATE/venv/bin/activate"
python -m pip install -r model/requirements.txt
hf download mlx-community/Qwen3-8B-4bit --revision 545dc4251c05440727734bcd94334791f6ab0192 --local-dir "$PRIVATE/base"
```

Run a count before a training job. `--inspect` prints only document and character totals. `--limit` selects the first N records, including held-out examples. Omit it to stream the entire chosen collection. A holdout of zero trains on every selected record and skips validation. The launcher checks hashes for the base weights, tokenizer and recognized MedlinePlus XML archives.

```sh
LIBRARY="/path/to/The Library of Alexandria"
python model/adapt.py --inspect --library "$LIBRARY" --source medical
python model/adapt.py --library "$LIBRARY" --source medical \
  --base "$PRIVATE/base" --output "$PRIVATE/medical-pilot" \
  --limit 18 --holdout 2 --confirm-training-rights
python model/serve.py --base "$PRIVATE/base" --adapter "$PRIVATE/medical-pilot"
```

To run an adapter already provided to you, skip training and pass the directory containing its `adapter_config.json`, `adapters.safetensors` and `run.json` as `--adapter`. Keep the matching `sources.txt` with the adapter. Never load an adapter from an unknown source. The example medical job is a pipeline test. Its tiny sample cannot establish clinical usefulness.

Select the MLX adapter runtime in the Library. The server accepts the two local site origins on port 4173 and listens only on 127.0.0.1 port 11435. If you own and trust the deployed site, the optional `--allow-site` flag grants the precise origin `https://libraryofalexandria.si` access for this session. Stop the process with Control-C when finished.

## Select and verify sources

| Source flag | Scope |
| --- | --- |
| `medical` | English health-topic titles and summaries from the packaged October 15, 2026 ZIP. Third-party site links, drug monographs, encyclopedia articles and images are excluded. |
| `medical-2026-12` | Separate upstream December 26, 2026 ZIP at the same relative path, `data/medical/medlineplus-source.zip`, under a different root. Use this option only for that release. |
| `dictionary` | Definitions from the installed English Wiktionary extraction via Kaikki, in read-only SQLite. |
| `wikipedia` | Non-redirect HTML pages from the June 2026 English Wikipedia Kiwix archive. Requires a mounted, healthy drive. |
| `files` | User-approved plain text, Markdown and text-bearing PDFs immediately inside a specified folder. Hidden files, symlinks and subfolders are ignored. |

Courtesy of MedlinePlus from the National Library of Medicine. See the [public-domain summary policy](https://medlineplus.gov/about/using/usingcontent/), [XML archive](https://medlineplus.gov/xml.html) and [Averruncus source notes](https://app.averruncus.ai/library-assets/DATA_SOURCES.md). Wikipedia and English Wiktionary contributors provide text under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Retain source attribution and review the applicable terms before training or sharing adaptations. An open catalog listing or a book on a shelf alone does not establish training rights. Do not use private reader records or unapproved works.

For a long collection, work in segments. With the same stable source snapshot, `--skip 100 --limit 100` selects records 101–200. Keep the emitted adapter from each finished segment. Skipping records still parses them, so for very large datasets use a separate high-capacity training environment.

For sequential jobs, pass `--resume "$PRIVATE/medical-pilot"` with a different `--source` and a fresh `--output`. This starts from the previous adapter and resets Adam. Keep the full source lists for all stages. Review each job before using its output. The process writes one final adapter, configuration, source list and a run report with the number of predicted tokens. Evaluation compares next-token loss on the same held-out records before and after training. Lower loss on a small sample does not establish factual accuracy. A stopped run without a complete report cannot be served.

Run the component checks from the project root.

```sh
node --import tsx --test model/model.test.mjs
python -m unittest discover -s model -p 'test_*.py'
```

## Prometheon

The two Prometheon models continue text. They may produce incorrect claims, quotations or references. Select a runtime in **Local AI** and choose **Check connection**. Preview the prompt, then choose **Continue text** to send it to the local service. No model, private manifest or tokenizer is bundled. The browser does not train a model, rent hardware or use a remote fallback.

Both servers listen on loopback and accept the local app on port 4173. Use the project root as your working directory, Python 3.11 or newer and an isolated environment with current PyTorch and tokenizers. If you trust the deployed library, append `--allow-site` to the server command for that session to permit the exact origin `https://libraryofalexandria.si`. Your browser may request local network access. Exit with Control-C. Stop in the browser cancels waiting for a reply. Work already running on the device can finish.

### Private 3B release

The CPU service on port 11437 supports one approved release at a time. Keep model files, private manifests, optimizer state, credentials and signed links outside the repository and web server. Verify the manifest digest through a separate trusted channel. When a new checkpoint is approved, use a separate directory and a new manifest, restart the service and check the connection again. The page compares model identity before each submission. Its training count comes from release metadata. Tokenized source data alone cannot establish training progress.

**Native checkpoint.** Use a trusted PyTorch checkpoint and the original tokenizer JSON. Keep the three files on a stable read-only volume. The service verifies the exact size and SHA-256 hashes before restricted, memory-mapped loading on CPU. The optimizer is never run. Leave enough memory for the model, context cache and system. Do not load artifacts from unknown sources.

The private JSON manifest contains the following fields.

| Field | Required value |
| --- | --- |
| `name`, `version` | `prometheon-3b` and a short unique release label |
| `context`, `parameters`, `trained_tokens` | Native window, parameter count with tied embeddings counted once, and tokens seen by the trainer |
| `completed_steps`, `checkpoint_bytes` | Number of completed steps and exact checkpoint length |
| `configuration` | Object with positive integers `vocab`, `ctx`, `layers`, `d_model`, `heads` |
| `checkpoint_sha256`, `tokenizer_sha256` | Independent hexadecimal digests of the two artifacts |

The loader expects `model`, `config`, zero-based `step` and `tokens_seen` in the checkpoint. Confirm the trainer uses the architecture in [the native loader](prometheon_native.py), including pre-norm residual blocks, fused QKV order, learned positions, GELU, a tied output head and EOS at index zero. Compare reference output before production use. Tensor shapes alone cannot confirm the forward pass. Use the acknowledgement flag only after review.

```sh
python3 model/prometheon_serve.py --checkpoint "$CHECKPOINT" --tokenizer "$TOKENIZER" \
  --manifest "$MANIFEST" --manifest-sha256 "$APPROVED_SHA256" --confirm-architecture
```

**Transformers export.** Alternatively supply an approved native Transformers 5 causal model with a supported architecture. Install transformers and safetensors. Put config.json, tokenizer.json and model.safetensors or indexed shards together. Replace the four checkpoint-specific manifest fields with `files`, an exact filename-to-SHA-256 mapping. Store this manifest outside the export. The config needs a `prometheon` object matching the manifest's `name`, `version` and `trained_tokens`. Remote code is disabled.

```sh
python3 model/prometheon_serve.py --base "$EXPORT" --manifest "$MANIFEST" --manifest-sha256 "$APPROVED_SHA256"
```

### Proof 001

The [Proof 001 release](https://huggingface.co/Prometheon-SI/prometheon-proof-001) is a separate research model with 336,128,000 parameters and 1,199,996,928 training tokens. Its 24 layers use 16 attention heads, a 32,000-entry tokenizer and a 1,024-token context including the completion. Install safetensors for the weights-only release. Supply the genuine `proof-001-weights.safetensors` and `tokenizer.json` files. A Git LFS pointer will fail the size and hash checks. The server on port 11436 can also read the published original checkpoint using `--original-checkpoint`.

```sh
python3 model/proof_serve.py --base "$PROOF_DIRECTORY"
```

## Search offline

For full texts you have permission to use, build a private SQLite FTS5 index without training. Each input is a gzipped JSON Lines file containing strings for `id`, `source`, `title`, `url`, `text` and `credit`. The index stores plaintext passages. Keep it private. Use a fresh output path. Search finds matching words. Prompt mode prepares numbered excerpts for manual review and pasting into Local AI.

```sh
python3 model/library_search.py build shelf.sqlite books.jsonl.gz papers.jsonl.gz
python3 model/library_search.py search shelf.sqlite "renewable energy" --limit 5
python3 model/library_search.py prompt shelf.sqlite "How is energy stored?"
```

Run `node --import tsx --test model/*.test.mjs` and `python3 -B -m unittest discover -s model -p 'test_*.py'` to test the connectors with synthetic fixtures. These tests do not verify a private model's accuracy.
