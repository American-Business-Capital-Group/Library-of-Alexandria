<p align="center"><img src="public/badge.png" width="120" alt="The Library of Alexandria"></p>

# The Library of Alexandria

**All the world’s knowledge — never lost again.**

[Open the library](https://libraryofalexandria.si) · [Local model and training](model/README.md) · [Hosting adapter](extras/site/README.md)

Search nonfiction, textbooks and papers in one place. Save records, take private notes and track reading progress. Choose **Hosted books** for complete copies whose redistribution terms have been checked. Other works link to their sources. Access to a record does not guarantee permission to download, train on or distribute its text.

## Website and desktop downloads

[Home](https://libraryofalexandria.si/) · [About](https://libraryofalexandria.si/about) · [Download](https://libraryofalexandria.si/download) · [Sign in](https://libraryofalexandria.si/sign-in) · [Create an account](https://libraryofalexandria.si/create-account) · [American Business Capital Group, Inc.](https://abc-angels.com)

The public homepage uses a silent 10-second loop generated in Higgsfield with Kling 4.5 Preview from the existing reading-room image. The original photograph remains visible when motion is reduced or playback fails. Use the player button to pause or resume. The public pages do not fetch your private shelf. Opening `/library` requires a session.

Both preview packages use the hosted service and need internet access. They include no books or model weights. The [Mac app](desktop/mac/README.md) uses WebKit on macOS 13 and later for Intel and Apple silicon. It has an ad hoc signature and has not been notarized by Apple. The [Windows x64 app](desktop/windows/README.md) opens Microsoft Edge in app mode and is unsigned. If your system blocks a preview, use the web version.

The release archives in `public/downloads/` are the only ZIP files bundled into the Worker. To rebuild, use a fresh scratch copy without the prebuilt archive for that platform. Verify package integrity before distributing a new release.

Mac preview 1.0.4 opens hosted PDFs separately so your search, reading position and draft stay in place. Choose **Return to reader** or press Escape to close the preview. Both desktop packages can now be saved from the Mac app. To upgrade from an earlier Mac preview, open the [download page](https://libraryofalexandria.si/download) in your browser.

Run `python3 -B scripts/test-desktop.py` to verify the release archives, Mac bundle metadata and architecture slices, and the Windows executable and resources. The bundled Worker tests compare both served ZIPs with the release files.

## Start on your computer

Use Node 22.16 or later with npm. The local edition runs on the loopback interface. Its accounts and shelves are separate from the hosted service.

```sh
npm ci
npm run build
npm start
```

Open [the local app](http://127.0.0.1:4173) and create an account. Every registration creates a basic user. For development, use `npm run dev`. Run `npm test` for catalog and account checks. The local edition uses SQLite and keeps its key, database and optional bootstrap profile in `.private/`. Keep a protected backup of that directory. Losing the key makes the records unreadable.

For the optional offline reader test, build first, install `playwright-core` with `npm install --no-save --package-lock=false playwright-core` and run `CHROME_BIN="/path/to/chrome" node scripts/test-reader.mjs`. It loads a synthetic book and shelf in isolated browser contexts at two widths with selected newer JavaScript APIs disabled. It never signs in to the live library.

Run `CHROME_BIN="/path/to/chrome" node scripts/test-draft.mjs` with the same setup to check draft recovery on desktop and mobile. It simulates expired sessions, failed sign-ins, account changes and concurrent bookshelf edits offline.

To provision one local administrator, **before opening registration** pipe one JSON line from a trusted secret manager into `node --import tsx scripts/owner.ts` on standard input. Supply strings named `firstName`, `lastName`, `phone`, `city`, `state`, `country`, `email` and `password` (12–128 characters). Restart the app. Never put real credentials in source code, command arguments or issues. A profile is reserved at startup. Registering the same email cannot elevate an account. Change the password from My account after provisioning.

## Find and read

- Type part of a title, author, ISBN, DOI, PubMed ID, Open Library ID, OpenAlex ID or arXiv ID. Try `arXiv:1706.03762`, `9780374275631` or `10.1038/171737a0`.
- In **Academic papers**, search all sources for a paper to see reading links from matching records. **Read in PMC** opens a PubMed Central article. **arXiv PDF** opens the repository version, which may differ from the published article. The library keeps the original citation and saves matching identifiers with the paper. A PMCID alone cannot confirm that the article is available to read.
- Choose a matching identifier from the suggestions to search for the full number in the catalog or on your bookshelf. Try `arXiv:1810.0480`, `PMID:26918` or `PMC1182`. The list depends on available metadata, and some sources require the full number. A [modern arXiv ID](https://info.arxiv.org/help/arxiv_identifier.html) has five digits after the period from January 2015 onward.
- In Open Library, try `OL27740089` and select the work (W) or edition (M) you want. You can also enter a numeric Library of Congress Control Number like `LCCN:2011027143`. A confirmed edition opens its own source page. Open Library groups metadata by work, so check the edition page for specific publication details. The bookshelf keeps one entry per Open Library work.
- Enter either `1-936126-46-X` or `9781936126460` to find the same textbook. Suggestions accept prefixes. A submitted ISBN matches a complete catalog number or its check-digit-verified equivalent. ISBNs beginning with 979 have no ten-digit equivalent. Results retain the source’s number.
- Enter `OCLC:1258396827` or paste a WorldCat record link to find a cataloged control number. Include the OCLC prefix to distinguish it from an ISBN. A directory search can return several editions with the same control number. Publisher and subject filters accept separated words, so `Cambridge Press` also finds Cambridge University Press.
- Choose a category and refine by provider, language, year range, author, subject, publisher, access or PDF availability. Results reflect source metadata, which can be incomplete or misclassified. Browse across catalogs or choose a source. Use the page box to jump directly to any part of an indexed collection. The displayed source count can include overlapping editions and records later removed by filters.
- Choose **Directory of Open Access Books** and enter `Political economy` in **Subject**. This finds *The Ethics of Medical Data Donation* even though the subject is absent from its title. Each word can match the beginning of a word in the title or a subject heading. You can also filter **Hosted books** and your private bookshelf by subject. Open a book’s details to see its headings.
- In **Directory of Open Access Books**, try `W300797` and choose `W3007972327`. **View source** opens the individual chapters. The **Open access** and **PDF available** filters exclude known chapter-only links. A separate publisher may still have a complete edition.
- In **Open Textbook Library** and **Directory of Open Access Books**, **PDF available** includes verified library copies even when the source has no direct PDF link. Try `OTL:154` or `DOAB:147895` and choose **Read library PDF**.
- Paste an Open Textbook Library book link or an OpenStax book, details or chapter link into Library or Bookshelf. For example, [Calculus Volume 1](https://openstax.org/books/calculus-volume-1) finds `OPENSTAX:74`. The browser checks the installed edition list and sends just the record number and your filters to the library. Bookshelf matches stay on your device.
- Open a provider page or an available PDF. Save a work and add notes or export citations from your shelf.
- Search terms, filters and partial suggestions go to relevant catalog providers. The hosted site indexes books from the [Directory of Open Access Books](https://doabooks.org/en/librarians/doab-metadata), [Open Textbook Library](https://open.umn.edu/opentextbooks/discovery) and [OpenStax](https://openstax.org/subjects). External catalogs include [PubMed Central](https://pmc.ncbi.nlm.nih.gov/), [Open Library](https://openlibrary.org/), [OpenAlex](https://openalex.org/), [Crossref](https://www.crossref.org/) and [arXiv](https://arxiv.org/) records via scholarly indexes. Providers may rate-limit queries. The app reports incomplete results.
- In Local AI, choose [Prometheon 3B or Proof 001](model/README.md#prometheon) to continue a passage, or Qwen3 8B to ask a question. Use **Check connection** to identify the selected local service. A model must be supplied separately. Only the passages, record details and notes you select are sent to your local model. Check generated citations against the original sources.

## Browse collections and read PDFs

Choose **Collections** on the Library page to see the number of installed records by provider, open an individual catalog or switch to the latest online results. Totals count source records. One publication can have several IDs. Hosted files are counted separately and never added to the book record total.

Select **Hosted PDFs**, choose a title, and select **Read library PDF**. The reader loads its [PDF.js](https://github.com/mozilla/pdf.js) code from the same site. Its search runs on your device. Use the left and right arrow keys for pages, Ctrl+F or Command+F to find a phrase, and Text for selectable text. Image-only scans may have no searchable text. Use **Open PDF** to read the original document in your browser.

You can keep a library tab open through updates to the rest of the app. If the reader itself changes and an older tab cannot start it, **Open PDF** takes you to the same page in a new tab. Save your notes before reloading the library. If the library fails to open at startup, **Reload this page** appears after four seconds.

Last page and bookmarks stay in this browser, separated by account and edition. When you open the same PDF in two tabs, each keeps its own page in view. Bookmarks appear in both tabs. Reopening the reader takes you to the last page visited in either tab. Clearing progress resets both tabs. If another tab changes a bookmark or the resume page while you are confirming, review the changes and choose **Clear progress** again. Reload older tabs to use these safeguards.

Clear progress in the reader before leaving a shared device. The server stores shelf status and notes separately. Pasted DOI, PMC, PubMed, arXiv and OpenAlex links are parsed as identifiers. The search service never visits a pasted URL directly.

Book identifiers work on the Bookshelf, too. As you type, suggestions show matching prefixes. Submit the full identifier for a specific edition. Free-text shelf searches include private notes and run entirely in your browser.

When the library verifies a matching edition, its other catalog numbers can help you find a saved work. For example, save `DOAB:39104` from the directory and search your Bookshelf for `W2897877587` or `9789811312144`. The entry keeps its original source, notes and reading status.

If two catalogs link to the same verified library PDF, the bookmark opens your existing notes. Try saving `OTL:803` and opening `DOAB:32274`. The source link and citation describe the listing you opened. Edits and removals apply to the saved entry identified above your notes. If you already saved several listings for the same PDF, each keeps its own notes. Opening a different listing lets you choose which entry to edit.

The **All** tab includes suggestions from the installed Directory of Open Access Books and the library’s verified copies. Select a suggestion for a partially typed DOAB, OpenAlex, Open Textbook Library or OpenStax number to search for that exact record. If a provider is unavailable, you can still find hosted copies by identifier or switch to **Hosted PDFs** to browse them.

If another tab or device changes a saved work while you edit it, the bookshelf keeps your draft open for comparison. **Use saved version** discards your edits after confirmation. **Keep editing my draft** lets you merge notes and save again. If someone removed the work, you can accept the removal or add it back. Changes to other titles stay intact.

If your session expires while editing notes or reading status, sign in with the same account in the same tab. The bookshelf reopens the draft for review. You decide whether to save it. The draft stays in memory only. Reloading or closing the tab, signing out or signing in with a different account discards it.

After upgrading from v1.09 or earlier, copy unsaved notes before reloading open tabs. Shelf writes now require the signed-in member’s email and the revision returned for an existing item. Omit the revision only when adding a new work.

An OpenAlex book can link to a reviewed library copy by its verified work ID. For an edition without that ID, the library requires a unique DOI, the same normalized title and compatible ISBN metadata. When the browser retrieves book metadata directly, it checks a page of identifiers and titles with the library for matching copies. Unconfirmed matches keep the original source links.

## Catalog coverage

Three of the December 2026 catalogs contain 106,512 individual DOAB monographs, 1,932 Open Textbook Library entries and 84 OpenStax editions. These 108,528 records include overlaps. DOAB lists 3,172 chapter-only records separately from its 103,340 monographs with full-text links. The first author or editor and title are searchable in the KBART export.

After updating either textbook catalog, run `node --import tsx scripts/textbook-links.ts --write` to rebuild the offline link index. Omit `--write` to verify the index against the checked-in metadata.

The installed directory can filter 105,783 records across 65 languages using DOAB’s CSV metadata. A multilingual book matches each listed language and appears once per query. The other 729 records remain searchable without a language filter. They have missing, unmappable or unresolved language data. Searches for an OpenAlex ID still use the linked repository index.

The OpenAlex feed searches the expanded book corpus and a separate paper corpus. A catalog record can lead to a paid source. Use the Open access filter for records marked open. arXiv is matched by repository location, including preprints that were later published with journal DOIs. PubMed Central uses NCBI E-utilities and, on failure, [Europe PMC](https://europepmc.org/) restricted to confirmed PMC records. When no server key is configured or a keyed request fails within the public paging window, signed-in browsers can request public OpenAlex metadata directly. The provider can see your IP address and query. No account credentials, cookies, reading history or notes go with those requests. Unfiltered PMC browsing features its open-access subset with PDFs. Enter a query to include other readable PMC articles. The first four mixed pages include a snapshot of remote metadata so they load promptly.

Provider counts change and can overlap. [OpenAlex basic paging](https://help.openalex.org/api/paging/) stops at 10,000 matches per query. To keep paging, set the private server secret `OPENALEX_API_KEY` and start the search again. Cursor tokens stay in memory for the active search. This app does not bulk-download documents or put secret keys in the client.

### OpenAlex book edition

For a private title search, open **Library → Browse by source → OpenAlex title index**. Enter the beginning of the title, including any initial article or number. Case, accents and punctuation are normalized. Suggestions sample the first two volumes. Submit the search and use **Next** and **Previous** to read through matches in all installed volumes, 16 records at a time. Different editions keep their own rows. Clear the search to browse by page number.

Enter a title prefix before applying **Language**, **Year from**, **Year to** or **Open access**. The year range includes both endpoints. An active language or date filter excludes records missing that field. Open access reflects the snapshot and does not guarantee a hosted PDF. The same filters apply to suggestions. Broad prefixes with selective filters can take longer. The library shows the number of volumes checked and lets you cancel the search. Clearing the search restores unfiltered browsing.

This mode sends the query and filters only to the library server. It uses the installed metadata and skips live lookups. Opening an external source link takes you to that provider. Switch to **OpenAlex** for live author and identifier searches, additional metadata and filters. Switching away clears the private query and filters.

Open **Library → Nonfiction → OpenAlex** or select the OpenAlex count on the Library page. With the default sort and no filters, page numbers address the installed book records directly. These records come from the **2026-10-14** public [OpenAlex Works snapshot](https://openalex.s3.amazonaws.com/data/parquet/works/manifest.json). Each import volume is sorted by title. The order across volumes follows the import sequence so adding a volume preserves existing page numbers. The book index includes all languages, untitled records, records without full text and works classified as books by OpenAlex. That classification alone does not establish genre.

One optional API request per visible page adds current authors, publication details and full-text links. If the live service is unavailable the installed page still displays, including its stable OpenAlex IDs. Choose **Browse the live catalog, newest first** for current records without entering a search. Searching or applying a filter also uses the live index, which can cover newer works. Its total changes independently. Do not add source counts to estimate the number of distinct titles.

To build a private edition from the same published snapshot, follow the setup notes in [the extractor](scripts/openalex/stream.py). This transfers selected Parquet columns in resumable parts. Validate the downloaded row counts, part digests and work IDs before packaging.

```sh
python3 scripts/openalex/report.py ../openalex-bulk --check
python3 scripts/pack-openalex.py --input ../openalex-bulk/parts --audit ../openalex-bulk/audit --scratch ../openalex-bulk/sort --output ../edition/0001
python3 scripts/openalex/registry.py ../edition
```

Run the local server with `OPENALEX_DIRECTORY` set to the absolute path of that edition. For the Sites adapter, place the registry and its numbered volume folders under `openalex/2026-10-14/` in the private BOOKS bucket. Publish the registry last, after verifying the objects. Never place the full data set in the source tree. The site reads a small compressed range from each relevant object.

### Hosted PDFs

The Sites worker serves individually reviewed, unchanged PDF files only to signed-in readers. **Hosted books** lists these editions. A library PDF link, file size, credit, page count, original source and license accompany each one. Ordinary catalog records and the OpenAlex open-access flag never trigger automatic redistribution. See [hosting](extras/site/README.md) for the manifest and storage format.

The local Node server also supports the signed-in PDF reader. Keep `OPENALEX_DIRECTORY` outside the project or inside its `.private` folder. Place the reviewed manifest at `fulltext/catalog.json` and each corresponding file at `fulltext/<sha256>.pdf` under that directory. Keep these files out of the static site. Each local request verifies the current manifest, the file size and the SHA-256 of the entire file before returning a page range or download. The same 24,000,000-byte limit applies to each edition.

For new editions, include a verified two-letter language code in the publication manifest. The [language importer](scripts/edition-languages.py) fills gaps in older DOAB records using exact handles and matching DOIs. It leaves unresolved or multilingual editions unclassified. Run it with the DOAB CSV and a directory of verified publication receipts to check the generated lookup. Keep receipts and the original data outside the public source tree.

### Refresh metadata

Use Python 3 and a recent Node.js release. The hosted database is separate from your local SQLite file. A self-hosted copy falls back to OpenAlex's DOAB subset and a small cached selection when no local DOAB index exists. To use a full local index, download the [official KBART books feed](https://memo.doabooks.org/file/oapen/DOAB_KBART_books.tsv) and run these commands from the project root with the TSV available there.

```sh
mkdir -p .private
python3 scripts/prepare-doab.py DOAB_KBART_books.tsv > .private/doab.jsonl
python3 scripts/index-doab.py .private/doab.jsonl .private/doab.sqlite
python3 scripts/refresh-otl.py --write
node scripts/refresh-openstax.mjs --write
node --import tsx scripts/refresh-browse.ts --write
npm test
npm run build
```

The local indexer refuses to overwrite an existing database. Use a new filename and set `LIBRARY_BOOKS_DB` to its path when replacing an older edition. The chapter-only list in `server/doab-chapters.ts` belongs to the shipped KBART release. Regenerate it before changing editions. Metadata rights do not determine rights to individual publications.

To check the directory language index, download the matching [DOAB metadata CSV](https://doabooks.org/en/librarians/doab-metadata) and run `python3 -B scripts/doab-languages.py DOAB.csv .private/doab.jsonl`. It verifies exact handles, titles and available DOIs. Review differences before using `--write` to update the server index and rebuilding. Run `python3 -B scripts/test-doab-languages.py` to check the importer offline.

The same CSV supplies 116,096 additional author and editor credits across 48,386 directory records. In the Directory of Open Access Books, search for `Irene Baug` or pair `Crown` with `Baug` in the **Author or editor** filter. The book details and BibTeX export list all three editors. The bookshelf loads the extra credits when you open it, including for previously saved directory records. This leaves notes and saved revisions intact. Search the title and contributor in separate fields when combining them.

Check the contributor index with `python3 -B scripts/doab-contributors.py DOAB.csv .private/doab.jsonl --kbart DOAB_KBART_books.tsv` and run `python3 -B scripts/test-doab-contributors.py` for the offline tests. The check rejects mismatched editions and primary credits. Review the source data before regenerating with `--write` and rebuilding both indexes. Credit quality depends on the directory export. A duplicate name and a standalone DOI were excluded from the supplemental records.

The directory supplies 2,972 distinct classification headings for 86,877 of 106,512 books. The subject filter still checks titles for books with no headings. Results and totals include a matching edition once, even if more than one heading matches. Opening an existing shelf restores headings for recognized directory entries without rewriting notes or changing access.

Check subject metadata with `python3 -B scripts/doab-subjects.py DOAB.csv .private/doab.jsonl` and `python3 -B scripts/test-doab-subjects.py`. After reviewing a replacement export, regenerate with `--write` and rebuild. The server joins on exact handles, preserves dotted suffixes and checks each heading against its classification code. Free-form keywords and abstracts are excluded.

The directory includes 7,099 additional ISBNs across 4,451 records. Try `9783030113735` or `3030113736` for *Constructing Roma Migrants*. An ISBN search ignores numbers tagged as OCLC control numbers. Use `OCLC:1103257203` to find the same edition by its control number. Opening a saved directory entry restores the extra ISBNs without changing your notes.

In the Directory of Open Access Books, search for *The empirical base of linguistics* using the digital ISBN `9783946234029`, its equivalent `394623402X` or the paperback ISBN `9783946234043`. All three lead to the same directory entry. The result shows the matching ISBN and retains the other format in its identifiers.

Check the supplemental ISBNs with `python3 -B scripts/doab-isbns.py DOAB.csv .private/doab.jsonl` and `python3 -B scripts/test-doab-isbns.py`. The index combines 7,084 ISBNs from directory metadata with 15 confirmed in publisher imprints. The generator excludes 425 ambiguous associations in this snapshot. When replacing the directory, check the imprints, regenerate with `--write` using matching exports and rebuild the app. These identifiers add search terms and do not authorize hosting a file.

After adding books, run `python3 -B scripts/doab-isbns.py DOAB.csv .private/doab.jsonl --deliveries /path/to/deliveries` to check published ISBNs against the directory. The check skips held copies and unverified batches. For each gap, compare the publisher imprint, directory handle and DOI before adding a verified number to `IMPRINTS`. Receipts stay private and never supply new search terms automatically.

Search for *The empirical base of linguistics* by its publisher DOI `10.17169/langsci.b89.100` or its repository DOI `10.26530/oapen_603356`. Both find the same edition in the directory, hosted collection and saved bookshelf. The details show both numbers. Citation exports use the publisher DOI when the book’s imprint confirms it.

The directory has 78 books with an empty DOI field and a unique DOI link in both download exports. For example, paste `https://doi.org/10.7551/mitpress/12366.001.0001` to find *Wikipedia @ 20*. Check these links with `python3 -B scripts/doab-dois.py DOAB.csv DOAB_KBART_books_with_download_url.tsv .private/doab.jsonl` and `python3 -B scripts/test-doab-dois.py`. Review any changes before regenerating with `--write`. Two additional publisher DOIs in `src/doab-dois.ts` come from reviewed imprints. Check the handle, primary DOI and file digest before updating those entries. Search keys never grant access to a PDF.

## Verify the hosted collection

Run `node scripts/audit-editions.mjs https://your-library.example` with a member's credentials supplied as one JSON object on standard input. Use a trusted secret manager to pipe the `email` and `password` fields. Keep credentials out of the command line, shell history and repository.

The check compares every results page with the collection totals, checks anonymous and signed-in file access and confirms that withheld editions cannot be fetched by direct link or byte range. Add `--full` to stream each visible file through a SHA-256 check. This downloads the entire hosted collection without retaining local files. Avoid simultaneous imports during verification. The audit prints counts and signs out.

To withhold a specific PDF, add its digest and the reason to [publication holds](server/publication-holds.ts), redeploy and rerun the audit. Catalog records and external source links remain searchable. Keep the digest in place until permissions are confirmed.

## Administration and privacy

The AI training data form is for custom quotes. The server validates company information, EIN, model, work type and token count. Submissions are encrypted and placed in the administrator’s Quote inbox. The inbox supports review status changes. No automatic email, invoicing or data delivery is configured. Confirm licensing and tokenizer requirements before offering any collection.

The server requires same-origin JSON requests with a custom header, hashes passwords and issues revocable 12-hour HttpOnly cookies. Production cookies require HTTPS. Reader data and quotes are encrypted with AES-256-GCM. The administrator manages requests and has no user interface for reading other users’ notes. Email and phone entries are self-reported. There is no automated email verification or password recovery. Rate limits apply. Each shelf is limited to 3 MB of JSON including notes. Before expanding usage, establish a retention and recovery process, monitoring, backups and abuse controls.

For hosted builds see [the Worker instructions](extras/site/README.md). The optional Node API uses a private Vercel Blob store when deployed on Vercel. It expects a private store token, a high-entropy `LIBRARY_KEY` and a server-only `LIBRARY_ADMIN` profile with a scrypt hash. Do not share storage or password hashes across the two deployment modes. The Node preview command is for local use only.

## License and credits

The source code is available under the [MIT License](LICENSE). American Business Capital Group, Inc. retains its name, badge and brand rights. Replace branding when distributing an independent service. Fonts, model weights, linked publications and datasets retain their own licenses. The app includes no full-text archive, production records, administrator credentials or model weights.

The Library of Alexandria v1.28 · Artificial Intelligence Designed Exclusively by the American Business Capital Group, Inc. © 2026 All Rights Reserved
