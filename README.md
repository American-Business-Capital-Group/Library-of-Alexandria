<p align="center"><img src="public/badge.png" width="120" alt="The Library of Alexandria"></p>

# The Library of Alexandria

**All the world’s knowledge — never lost again.**

[Open the library](https://libraryofalexandria.si) · [Local model and training](model/README.md) · [Hosting adapter](extras/site/README.md)

Search nonfiction, textbooks and papers in one place. Save records, take private notes and track reading progress. Full texts stay at their sources until you choose to open them. Access to a record does not guarantee permission to download, train on or distribute its text.

## Website and desktop downloads

[Home](https://libraryofalexandria.si/) · [About](https://libraryofalexandria.si/about) · [Download](https://libraryofalexandria.si/download) · [Sign in](https://libraryofalexandria.si/sign-in) · [Create an account](https://libraryofalexandria.si/create-account) · [American Business Capital Group, Inc.](https://abc-angels.com)

The public homepage uses a silent 10-second loop generated in Higgsfield with Kling 4.5 Preview from the existing reading-room image. The original photograph remains visible when motion is reduced or playback fails. Use the player button to pause or resume. The public pages do not fetch your private shelf. Opening `/library` requires a session.

Both preview packages use the hosted service and need internet access. They include no books or model weights. The [Mac app](desktop/mac/README.md) uses WebKit on macOS 13 and later for Intel and Apple silicon. It has an ad hoc signature and has not been notarized by Apple. The [Windows x64 app](desktop/windows/README.md) opens Microsoft Edge in app mode and is unsigned. If your system blocks a preview, use the web version.

The release archives in `public/downloads/` are the only ZIP files bundled into the Worker. To rebuild, use a fresh scratch copy without the prebuilt archive for that platform. Verify package integrity before distributing a new release.

## Start on your computer

Use Node 22.16 or later with npm. The local edition runs on the loopback interface. Its accounts and shelves are separate from the hosted service.

```sh
npm ci
npm run build
npm start
```

Open [the local app](http://127.0.0.1:4173) and create an account. Every registration creates a basic user. For development, use `npm run dev`. Run `npm test` for catalog and account checks. The local edition uses SQLite and keeps its key, database and optional bootstrap profile in `.private/`. Keep a protected backup of that directory. Losing the key makes the records unreadable.

To provision one local administrator, **before opening registration** pipe one JSON line from a trusted secret manager into `node --import tsx scripts/owner.ts` on standard input. Supply strings named `firstName`, `lastName`, `phone`, `city`, `state`, `country`, `email` and `password` (12–128 characters). Restart the app. Never put real credentials in source code, command arguments or issues. A profile is reserved at startup. Registering the same email cannot elevate an account. Change the password from My account after provisioning.

## Find and read

- Type part of a title, author, ISBN, DOI, PubMed ID, Open Library ID, OpenAlex ID or arXiv ID. Try `arXiv:1706.03762`, `9780374275631` or `10.1038/171737a0`.
- Choose a category and refine by provider, language, year range, author, subject, publisher, access or PDF availability. Results reflect source metadata, which can be incomplete or misclassified. The 24 opening recommendations are metadata records.
- Open a provider page or an available PDF. Save a work and add notes or export citations from your shelf.
- Search terms, filters and partial suggestions go to relevant catalog providers. These include [Open Library](https://openlibrary.org/), [Open Textbook Library](https://open.umn.edu/opentextbooks/), [OpenAlex](https://openalex.org/), [Crossref](https://www.crossref.org/) and [arXiv](https://arxiv.org/) records via scholarly indexes. Providers may rate-limit queries. The app reports incomplete results.
- In Local AI, choose [Prometheon 3B or Proof 001](model/README.md#prometheon) to continue a passage, or Qwen3 8B to ask a question. Use **Check connection** to identify the selected local service. A model must be supplied separately. Only the passages, record details and notes you select are sent to your local model. Check generated citations against the original sources.

## Administration and privacy

The AI training data form is for custom quotes. The server validates company information, EIN, model, work type and token count. Submissions are encrypted and placed in the administrator’s Quote inbox. The inbox supports review status changes. No automatic email, invoicing or data delivery is configured. Confirm licensing and tokenizer requirements before offering any collection.

The server requires same-origin JSON requests with a custom header, hashes passwords and issues revocable 12-hour HttpOnly cookies. Production cookies require HTTPS. Reader data and quotes are encrypted with AES-256-GCM. The administrator manages requests and has no user interface for reading other users’ notes. Email and phone entries are self-reported. There is no automated email verification or password recovery. Rate limits apply. Each shelf is limited to 3 MB of JSON including notes. Before expanding usage, establish a retention and recovery process, monitoring, backups and abuse controls.

For hosted builds see [the Worker instructions](extras/site/README.md). The optional Node API uses a private Vercel Blob store when deployed on Vercel. It expects a private store token, a high-entropy `LIBRARY_KEY` and a server-only `LIBRARY_ADMIN` profile with a scrypt hash. Do not share storage or password hashes across the two deployment modes. The Node preview command is for local use only.

## License and credits

The source code is available under the [MIT License](LICENSE). American Business Capital Group, Inc. retains its name, badge and brand rights. Replace branding when distributing an independent service. Fonts, model weights, linked publications and datasets retain their own licenses. The app includes no full-text archive, production records, administrator credentials or model weights.

The Library of Alexandria v1.02 · Artificial Intelligence Designed Exclusively by the American Business Capital Group, Inc. © 2026 All Rights Reserved
