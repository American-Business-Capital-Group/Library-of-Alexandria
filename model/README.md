# Local Qwen3 in the Library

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
